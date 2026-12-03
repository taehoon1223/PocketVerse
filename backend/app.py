import logging
from functools import partial
from typing import Annotated, BinaryIO

from fastapi import Depends, FastAPI, Query, Request, Response, UploadFile
from fastapi.exceptions import RequestValidationError
from redis import Redis
from redis.exceptions import RedisError
from starlette.exceptions import HTTPException
from starlette.responses import StreamingResponse

from .config import Settings
from .contracts import (
    AssetDetails, AssetItem, AssetList, AssetUrls, ErrorResponse, GenerationFields,
    GenerationParams, GpuStatus, Health, JobAccepted, JobDetails, RenameAsset,
)
from .errors import ApiError, not_found, validation_error
from .jobs import GenerationQueue
from .storage import AssetKind, AssetStore, LocalAssetStore
from .uploads import generation_form

PREFIX = "/api/v1"
LOG = logging.getLogger(__name__)
ERROR_MODEL = {"model": ErrorResponse}
MULTIPART_SCHEMA = GenerationFields.model_json_schema()
for field in ("seed", "name"):
    prop = MULTIPART_SCHEMA["properties"][field]
    MULTIPART_SCHEMA["properties"][field] = {"title": prop["title"], **prop["anyOf"][0]}
MULTIPART_SCHEMA["properties"]["image"] = {"type": "string", "format": "binary"}
MULTIPART_SCHEMA["required"] = ["image"]


class AssetFileResponse(StreamingResponse):
    def __init__(self, stream: BinaryIO, media_type: str, headers: dict[str, str]):
        self.stream = stream
        super().__init__(iter(partial(stream.read, 1024 * 1024), b""), media_type=media_type, headers=headers)

    async def __call__(self, scope, receive, send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            self.stream.close()


def errors(*statuses: int) -> dict:
    return {status: ERROR_MODEL.copy() for status in statuses}


def file_responses(media_type: str, *, ply: bool = False) -> dict:
    response = {"content": {media_type: {"schema": {"type": "string", "format": "binary"}}}}
    if ply:
        response["headers"] = {
            "ETag": {"schema": {"type": "string"}},
            "X-Content-SHA256": {"schema": {"type": "string"}},
        }
    return {200: response, **errors(404)}


def create_app(settings: Settings | None = None, *, redis: Redis | None = None, assets: AssetStore | None = None) -> FastAPI:
    settings = settings if settings is not None else Settings.from_env()
    data_dir = settings.data_dir.expanduser().resolve()
    redis = redis if redis is not None else Redis.from_url(settings.redis_url, socket_connect_timeout=2, socket_timeout=2)
    assets = assets if assets is not None else LocalAssetStore(data_dir)
    jobs = GenerationQueue(settings, redis, data_dir)
    app = FastAPI(
        title="PocketVerse API", version="1.0.0", redirect_slashes=False,
        openapi_url=f"{PREFIX}/openapi.json", docs_url=f"{PREFIX}/docs", redoc_url=None,
        swagger_ui_oauth2_redirect_url=None, responses=errors(500),
    )

    @app.exception_handler(ApiError)
    async def api_error(_request: Request, exc: ApiError) -> Response:
        return exc.response()

    @app.exception_handler(RequestValidationError)
    async def invalid_request(_request: Request, exc: RequestValidationError) -> Response:
        return validation_error(exc.errors()).response()

    @app.exception_handler(HTTPException)
    async def http_error(_request: Request, exc: HTTPException) -> Response:
        error = not_found() if exc.status_code == 404 else ApiError(exc.status_code, "VALIDATION_ERROR", str(exc.detail))
        return error.response(exc.headers)

    @app.exception_handler(RedisError)
    async def redis_error(_request: Request, exc: RedisError) -> Response:
        LOG.error("Redis operation failed", exc_info=exc)
        return ApiError(500, "INTERNAL", "The job queue is unavailable.").response()

    @app.exception_handler(Exception)
    async def internal_error(_request: Request, _exc: Exception) -> Response:
        return ApiError(500, "INTERNAL", "An internal error occurred.").response()

    @app.post(
        f"{PREFIX}/generations", status_code=202, responses=errors(400, 413, 422, 503),
        openapi_extra={"requestBody": {"required": True, "content": {"multipart/form-data": {"schema": MULTIPART_SCHEMA}}}},
    )
    def create_generation(form: Annotated[tuple[UploadFile, GenerationParams], Depends(generation_form)]) -> JobAccepted:
        return jobs.submit(*form)

    @app.get(f"{PREFIX}/generations/{{jobId}}", responses=errors(404, 422))
    def get_generation(jobId: str) -> JobDetails:
        return jobs.get(jobId)

    @app.delete(f"{PREFIX}/generations/{{jobId}}", status_code=204, responses=errors(404, 409, 422))
    def cancel_generation(jobId: str) -> Response:
        jobs.cancel(jobId)
        return Response(status_code=204)

    @app.get(f"{PREFIX}/assets", responses=errors(422))
    def list_assets(limit: Annotated[int, Query(ge=1, le=200)] = 50) -> AssetList:
        return AssetList(items=[
            AssetItem(
                assetId=asset["assetId"], name=asset["name"], createdAt=asset["createdAt"],
                quality=asset["source"]["quality"], gaussianCount=asset["ply"]["gaussianCount"],
                fileSizeBytes=asset["ply"]["fileSizeBytes"],
                thumbnailUrl=f"{PREFIX}/assets/{asset['assetId']}/thumbnail",
            )
            for asset in assets.list(limit)
        ])

    def asset_details(asset: dict) -> AssetDetails:
        base = f"{PREFIX}/assets/{asset['assetId']}"
        return AssetDetails(asset=asset, urls=AssetUrls(ply=f"{base}/ply", preview=f"{base}/preview", thumbnail=f"{base}/thumbnail"))

    @app.get(f"{PREFIX}/assets/{{assetId}}", responses=errors(404, 422))
    def get_asset(assetId: str) -> AssetDetails:
        return asset_details(assets.get(assetId))

    @app.patch(f"{PREFIX}/assets/{{assetId}}", responses=errors(404, 422))
    def rename_asset(assetId: str, body: RenameAsset) -> AssetDetails:
        return asset_details(assets.rename(assetId, body.name))

    @app.delete(f"{PREFIX}/assets/{{assetId}}", status_code=204, responses=errors(404, 422))
    def delete_asset(assetId: str) -> Response:
        assets.delete(assetId)
        return Response(status_code=204)

    def serve_asset(asset_id: str, kind: AssetKind, media_type: str) -> Response:
        metadata, stream = assets.open_file(asset_id, kind)
        headers = {}
        if kind == "ply":
            sha256 = metadata["ply"]["sha256"]
            headers = {"ETag": f'"{sha256}"', "X-Content-SHA256": sha256}
        return AssetFileResponse(stream, media_type, headers)

    @app.get(f"{PREFIX}/assets/{{assetId}}/ply", response_class=Response, responses=file_responses("application/octet-stream", ply=True))
    def asset_ply(assetId: str) -> Response:
        return serve_asset(assetId, "ply", "application/octet-stream")

    @app.get(f"{PREFIX}/assets/{{assetId}}/preview", response_class=Response, responses=file_responses("image/png"))
    def asset_preview(assetId: str) -> Response:
        return serve_asset(assetId, "preview", "image/png")

    @app.get(f"{PREFIX}/assets/{{assetId}}/thumbnail", response_class=Response, responses=file_responses("image/webp"))
    def asset_thumbnail(assetId: str) -> Response:
        return serve_asset(assetId, "thumbnail", "image/webp")

    @app.get(f"{PREFIX}/system/gpu")
    def gpu_status() -> GpuStatus:
        return GpuStatus(worker=jobs.worker_status(), queue={"queued": jobs.queue.count, "max": settings.queue_max})

    @app.get(f"{PREFIX}/health")
    def health() -> Health:
        redis_status = storage_status = "ok"
        try:
            redis.ping()
            worker_state = jobs.worker_status()["state"]
        except RedisError:
            redis_status, worker_state = "unavailable", "unknown"
        except ApiError:
            worker_state = "error"
        try:
            assets.check()
        except OSError:
            storage_status = "unavailable"
        status = "ok" if redis_status == storage_status == "ok" else "degraded"
        return Health(status=status, redis=redis_status, storage=storage_status, gpuWorker=worker_state)

    return app


app = create_app()
