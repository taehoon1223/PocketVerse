import logging
from datetime import datetime, timezone
from functools import partial
from threading import Lock
from typing import Annotated, Any, BinaryIO
from uuid import uuid4

from fastapi import Depends, FastAPI, Query, Request, Response, UploadFile
from fastapi.exceptions import RequestValidationError
from redis import Redis
from redis.exceptions import RedisError
from starlette.exceptions import HTTPException
from starlette.responses import StreamingResponse

from .config import Settings
from .contracts import (
    WORLD_DOCUMENT_SCHEMA, WORLD_VALIDATOR, AssetDetails, AssetItem, AssetList,
    AssetUrls, CreateWorld, ErrorResponse, GenerationFields, GenerationParams,
    GpuStatus, Health, JobAccepted, JobDetails, RenameAsset, RenameWorld, WorldItem,
    WorldList, WorldRecord,
)
from .errors import ApiError, not_found, validation_error
from .jobs import GenerationQueue
from .storage import AssetKind, AssetStore, LocalAssetStore, read_json
from .uploads import generation_form
from .worlds import LocalWorldStore, WorldStore, has_utf8_names, load_environments, world_path_id

PREFIX = "/api/v1"
LOG = logging.getLogger(__name__)
ERROR_MODEL = {"model": ErrorResponse}
MAX_WORLD_BYTES = 1_000_000
# Keep reference validation and file updates in the same critical section.
WORLD_ASSET_LOCK = Lock()
WorldPath = Annotated[str, Depends(world_path_id)]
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


async def read_world_body(request: Request) -> Any:
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_WORLD_BYTES:
            raise ApiError(422, "VALIDATION_ERROR", "World document exceeds 1,000,000 bytes.")
        body.extend(chunk)
    try:
        return read_json(body)
    except (ValueError, RecursionError):
        raise ApiError(422, "VALIDATION_ERROR", "Expected a valid JSON World document.") from None


def create_app(
    settings: Settings | None = None, *, redis: Redis | None = None,
    assets: AssetStore | None = None, worlds: WorldStore | None = None,
) -> FastAPI:
    settings = settings if settings is not None else Settings.from_env()
    data_dir = settings.data_dir.expanduser().resolve()
    environments = load_environments()
    redis = redis if redis is not None else Redis.from_url(settings.redis_url, socket_connect_timeout=2, socket_timeout=2)
    assets = assets if assets is not None else LocalAssetStore(data_dir)
    worlds = worlds if worlds is not None else LocalWorldStore(data_dir)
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

    @app.delete(f"{PREFIX}/assets/{{assetId}}", status_code=204, responses=errors(404, 409, 422))
    def delete_asset(assetId: str) -> Response:
        with WORLD_ASSET_LOCK:
            assets.get(assetId)
            references = worlds.references(assetId.lower())
            if references:
                raise ApiError(409, "ASSET_IN_USE", "Asset is used by saved Worlds.", {"worlds": references})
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

    @app.get(f"{PREFIX}/worlds", responses=errors(422))
    def list_worlds(limit: Annotated[int, Query(ge=1, le=200)] = 50) -> WorldList:
        with WORLD_ASSET_LOCK:
            records = worlds.list(limit)
        return WorldList(items=[
            WorldItem(
                worldId=record.world["worldId"], name=record.world["name"],
                environmentId=record.world["environmentId"], objectCount=len(record.world["objects"]),
                createdAt=record.createdAt, updatedAt=record.updatedAt,
            )
            for record in records
        ])

    @app.post(f"{PREFIX}/worlds", status_code=201, responses=errors(422))
    def create_world(body: CreateWorld) -> WorldRecord:
        environment = environments.get(body.environmentId)
        if environment is None:
            raise ApiError(422, "VALIDATION_ERROR", "Unknown environmentId.")
        with WORLD_ASSET_LOCK:
            now = datetime.now(timezone.utc)
            return worlds.save(WorldRecord(
                world={
                    "schemaVersion": 1, "worldId": str(uuid4()), "name": body.name,
                    "environmentId": body.environmentId, "camera": environment["camera"],
                    "settings": {
                        "background": environment["background"], "grid": {"visible": True, "size": 0.1},
                        "snap": {"enabled": False, "translate": 0.1, "rotateDeg": 15, "scale": 0.1},
                    },
                    "objects": [],
                },
                createdAt=now, updatedAt=now,
            ))

    @app.get(f"{PREFIX}/worlds/{{worldId}}", responses=errors(404, 422))
    def get_world(worldId: WorldPath) -> WorldRecord:
        with WORLD_ASSET_LOCK:
            return worlds.get(worldId)

    @app.put(
        f"{PREFIX}/worlds/{{worldId}}", responses=errors(404, 422),
        openapi_extra={"requestBody": {"required": True, "content": {"application/json": {"schema": WORLD_DOCUMENT_SCHEMA}}}},
    )
    def replace_world(worldId: WorldPath, body: Annotated[Any, Depends(read_world_body)]) -> WorldRecord:
        with WORLD_ASSET_LOCK:
            record = worlds.get(worldId)
            schema_error = next(WORLD_VALIDATOR.iter_errors(body), None)
            if schema_error is not None:
                raise validation_error([{
                    "loc": ["body", *schema_error.path], "msg": schema_error.message, "type": "json_schema",
                }])
            if body["worldId"] != worldId:
                raise ApiError(422, "VALIDATION_ERROR", "worldId must match the request path.")
            if body["environmentId"] not in environments:
                raise ApiError(422, "VALIDATION_ERROR", "Unknown environmentId.")
            if not has_utf8_names(body):
                raise ApiError(422, "VALIDATION_ERROR", "World and instance names must be valid UTF-8.")
            objects = body["objects"]
            if len({obj["instanceId"].lower() for obj in objects}) != len(objects):
                raise ApiError(422, "VALIDATION_ERROR", "instanceId values must be unique.")
            missing = []
            for asset_id in sorted({obj["assetId"] for obj in objects}):
                try:
                    assets.get(asset_id)
                except ApiError as exc:
                    if exc.code != "NOT_FOUND":
                        raise
                    missing.append(asset_id)
            if missing:
                raise ApiError(422, "VALIDATION_ERROR", "Referenced Assets do not exist.", {"missingAssetIds": missing})
            return worlds.save(WorldRecord(world=body, createdAt=record.createdAt, updatedAt=datetime.now(timezone.utc)))

    @app.patch(f"{PREFIX}/worlds/{{worldId}}", responses=errors(404, 422))
    def rename_world(worldId: WorldPath, body: RenameWorld) -> WorldRecord:
        with WORLD_ASSET_LOCK:
            record = worlds.get(worldId)
            record.world["name"] = body.name
            record.updatedAt = datetime.now(timezone.utc)
            return worlds.save(record)

    @app.delete(f"{PREFIX}/worlds/{{worldId}}", status_code=204, responses=errors(404, 422))
    def delete_world(worldId: WorldPath) -> Response:
        with WORLD_ASSET_LOCK:
            worlds.delete(worldId)
        return Response(status_code=204)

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
