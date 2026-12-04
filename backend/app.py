import logging
import re
from contextlib import asynccontextmanager
from datetime import timezone
from typing import Annotated, Any

import httpx
import psycopg
from fastapi import APIRouter, Depends, FastAPI, Query, Request, Response, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import RedirectResponse, StreamingResponse
from fastapi.security import HTTPBearer
from redis import Redis
from redis.exceptions import ConnectionError as RedisConnectionError, RedisError, TimeoutError as RedisTimeoutError
from starlette.exceptions import HTTPException

from .auth import access_claims
from .config import Settings
from .contracts import (
    WORLD_DOCUMENT_SCHEMA, WORLD_VALIDATOR, AssetDetails, AssetItem, AssetList, AssetUrls,
    CreateWorld, ErrorResponse, GenerationFields, GenerationParams, GpuStatus, Health,
    JobAccepted, JobDetails, RenameAsset, RenameWorld, SharedAsset, SharedWorld, ShareLink,
    WorldList, WorldRecord,
)
from .database import shared_snapshot, user_transaction
from .errors import ApiError, not_found, uuid_id, validation_error
from .jobs import GenerationQueue
from .storage import ASSET_FILES, AssetKind, AssetStore, Storage, asset_metadata, read_json
from .uploads import generation_form
from .worlds import WorldStore, has_utf8_names, load_environments, world_path_id

PREFIX = "/api/v1"
LOG = logging.getLogger(__name__)
ERROR_MODEL = {"model": ErrorResponse}
ETAG = {"headers": {"ETag": {"schema": {"type": "string"}, "description": "Quoted World revision."}}}
REDIRECT = {302: {"headers": {"Location": {"schema": {"type": "string", "format": "uri"}}}}}
PLY_REDIRECT = {302: {"headers": {
    **REDIRECT[302]["headers"], "ETag": {"schema": {"type": "string"}},
    "X-Content-SHA256": {"schema": {"type": "string"}},
}}}
MAX_WORLD_BYTES = 1_000_000
SHARE_TOKEN = re.compile(r"[A-Za-z0-9_-]{43}")
WorldPath = Annotated[str, Depends(world_path_id)]
MULTIPART_SCHEMA = GenerationFields.model_json_schema()
for field in ("seed", "name"):
    prop = MULTIPART_SCHEMA["properties"][field]
    MULTIPART_SCHEMA["properties"][field] = {"title": prop["title"], **prop["anyOf"][0]}
MULTIPART_SCHEMA["properties"]["image"] = {"type": "string", "format": "binary"}
MULTIPART_SCHEMA["required"] = ["image"]


class StorageStream(StreamingResponse):
    def __init__(self, upstream: httpx.Response, **kwargs):
        self.upstream = upstream
        super().__init__(upstream.iter_raw(), **kwargs)

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        except httpx.HTTPError:
            raise RuntimeError("Storage download interrupted.") from None
        finally:
            self.upstream.close()


def service_error(exc: Exception) -> ApiError:
    service = None
    if isinstance(exc, (RedisConnectionError, RedisTimeoutError)):
        service = "queue"
    elif isinstance(exc, psycopg.OperationalError) and (
        exc.sqlstate is None or exc.sqlstate.startswith("08") or exc.sqlstate in {"57P01", "57P02", "57P03"}
    ):
        service = "database"
    elif isinstance(exc, (httpx.NetworkError, httpx.TimeoutException, httpx.RemoteProtocolError)) or (
        isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code in {502, 503, 504}
    ):
        service = "storage"
    if service:
        return ApiError(503, "SERVICE_UNAVAILABLE", "잠시 서버 구성 요소에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.",
                        {"service": service})
    return ApiError(500, "INTERNAL", "An internal error occurred.")


def errors(*statuses: int) -> dict:
    return {status: ERROR_MODEL.copy() for status in statuses}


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


def world_response(record: WorldRecord, response: Response) -> WorldRecord:
    response.headers["ETag"] = f'"{record.revision}"'
    return record


def create_app(settings: Settings | None = None, *, redis: Redis | None = None) -> FastAPI:
    settings = settings if settings is not None else Settings.from_env()
    environments = load_environments()
    redis = redis if redis is not None else settings.redis_connection()
    storage = Storage(settings.supabase_url, settings.supabase_service_role_key)
    jobs = GenerationQueue(settings, redis, storage)
    db_url = settings.supabase_db_url
    issuer = settings.supabase_url.rstrip("/") + "/auth/v1"

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        try:
            if not all((db_url, settings.supabase_service_role_key, settings.supabase_jwt_secret)):
                raise RuntimeError("Run scripts/start-supabase.ps1 and configure the backend .env.")
            yield
        finally:
            storage.client.close()

    app = FastAPI(
        title="PocketVerse API", version="1.0.0", redirect_slashes=False,
        openapi_url=f"{PREFIX}/openapi.json", docs_url=f"{PREFIX}/docs", redoc_url=None,
        swagger_ui_oauth2_redirect_url=None, responses=errors(500, 503), lifespan=lifespan,
    )
    protected = APIRouter(prefix=PREFIX, dependencies=[Depends(HTTPBearer(auto_error=False))], responses=errors(401))

    @app.middleware("http")
    async def authorize(request: Request, call_next):
        path = request.scope["path"]
        if path != f"{PREFIX}/health" and not path.startswith(f"{PREFIX}/shared/"):
            try:
                request.state.claims = access_claims(
                    request.headers.get("Authorization", ""), secret=settings.supabase_jwt_secret, issuer=issuer,
                )
            except ApiError as exc:
                return exc.response({"WWW-Authenticate": "Bearer"})
        try:
            return await call_next(request)
        except Exception as exc:
            error = service_error(exc)
            LOG.error("Request failed (%s, %s)", error.code, type(exc).__name__)
            return error.response()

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

    @protected.post(
        "/generations", status_code=202, responses=errors(400, 413, 422, 503),
        openapi_extra={"requestBody": {"required": True, "content": {"multipart/form-data": {"schema": MULTIPART_SCHEMA}}}},
    )
    def create_generation(
        request: Request, form: Annotated[tuple[UploadFile, GenerationParams], Depends(generation_form)],
    ) -> JobAccepted:
        return jobs.submit(request.state.claims["sub"], *form)

    @protected.get("/generations/{jobId}", responses=errors(404, 422))
    def get_generation(request: Request, jobId: str) -> JobDetails:
        return jobs.get(request.state.claims["sub"], jobId)

    @protected.delete("/generations/{jobId}", status_code=204, responses=errors(404, 409, 422))
    def cancel_generation(request: Request, jobId: str) -> Response:
        jobs.cancel(request.state.claims["sub"], jobId)
        return Response(status_code=204)

    @protected.get("/assets", responses=errors(422))
    def list_assets(request: Request, limit: Annotated[int, Query(ge=1, le=200)] = 50) -> AssetList:
        with user_transaction(db_url, request.state.claims) as conn:
            assets = AssetStore(conn).list(limit)
        items = []
        for asset in assets:
            urls, expires = storage.sign(asset, "thumbnail")
            items.append(AssetItem(
                assetId=str(asset["id"]), name=asset["name"],
                createdAt=asset["created_at"].astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
                quality=asset["quality"], gaussianCount=asset["gaussian_count"], fileSizeBytes=asset["file_size_bytes"],
                thumbnailUrl=urls["thumbnail"], urlsExpireAt=expires,
            ))
        return AssetList(items=items)

    def asset_details(asset: dict) -> AssetDetails:
        metadata = asset_metadata(asset)
        urls, expires = storage.sign(asset, *ASSET_FILES)
        return AssetDetails(asset=metadata, urls=AssetUrls(**urls), urlsExpireAt=expires)

    @protected.get("/assets/{assetId}", responses=errors(404, 422))
    def get_asset(request: Request, assetId: str) -> AssetDetails:
        with user_transaction(db_url, request.state.claims) as conn:
            asset = AssetStore(conn).get(assetId)
        return asset_details(asset)

    @protected.patch("/assets/{assetId}", responses=errors(404, 422))
    def rename_asset(request: Request, assetId: str, body: RenameAsset) -> AssetDetails:
        with user_transaction(db_url, request.state.claims) as conn:
            asset = AssetStore(conn).rename(assetId, body.name)
            return asset_details(asset)

    @protected.delete("/assets/{assetId}", status_code=204, responses=errors(404, 409, 422))
    def delete_asset(request: Request, assetId: str) -> Response:
        with user_transaction(db_url, request.state.claims) as conn:
            asset = AssetStore(conn).delete(assetId)
        try:
            storage.delete_asset(asset)
        except httpx.HTTPError as exc:
            LOG.error("Could not remove Storage files for deleted Asset %s (%s).", asset["id"], type(exc).__name__)
        return Response(status_code=204)

    def serve_asset(request: Request, asset_id: str, kind: AssetKind) -> Response:
        with user_transaction(db_url, request.state.claims) as conn:
            asset = AssetStore(conn).get(asset_id)
        urls, _ = storage.sign(asset, kind)
        headers = {"Cache-Control": "no-store"}
        if kind == "ply":
            sha256 = asset_metadata(asset)["ply"]["sha256"]
            headers.update({"ETag": f'"{sha256}"', "X-Content-SHA256": sha256})
        return RedirectResponse(urls[kind], status_code=302, headers=headers)

    @protected.get("/assets/{assetId}/ply", status_code=302, response_class=Response, responses={**PLY_REDIRECT, **errors(404)})
    def asset_ply(request: Request, assetId: str) -> Response:
        return serve_asset(request, assetId, "ply")

    @protected.get("/assets/{assetId}/preview", status_code=302, response_class=Response, responses={**REDIRECT, **errors(404)})
    def asset_preview(request: Request, assetId: str) -> Response:
        return serve_asset(request, assetId, "preview")

    @protected.get("/assets/{assetId}/thumbnail", status_code=302, response_class=Response, responses={**REDIRECT, **errors(404)})
    def asset_thumbnail(request: Request, assetId: str) -> Response:
        return serve_asset(request, assetId, "thumbnail")

    @protected.get("/worlds", responses=errors(422))
    def list_worlds(request: Request, limit: Annotated[int, Query(ge=1, le=200)] = 50) -> WorldList:
        with user_transaction(db_url, request.state.claims) as conn:
            return WorldList(items=WorldStore(conn).list(limit))

    @protected.post("/worlds", status_code=201, responses={201: ETAG, **errors(422)})
    def create_world(request: Request, response: Response, body: CreateWorld) -> WorldRecord:
        environment = environments.get(body.environmentId)
        if environment is None:
            raise ApiError(422, "VALIDATION_ERROR", "Unknown environmentId.")
        with user_transaction(db_url, request.state.claims) as conn:
            record = WorldStore(conn).create(request.state.claims["sub"], body.name, environment)
        return world_response(record, response)

    @protected.get("/worlds/{worldId}", responses={200: ETAG, **errors(404, 422)})
    def get_world(request: Request, response: Response, worldId: WorldPath) -> WorldRecord:
        with user_transaction(db_url, request.state.claims) as conn:
            return world_response(WorldStore(conn).get(worldId), response)

    @protected.put(
        "/worlds/{worldId}", responses={200: ETAG, **errors(404, 409, 422)},
        openapi_extra={
            "requestBody": {"required": True, "content": {"application/json": {"schema": WORLD_DOCUMENT_SCHEMA}}},
            "parameters": [{"name": "If-Match", "in": "header", "required": True, "schema": {"type": "string"}}],
        },
    )
    def replace_world(
        request: Request, response: Response, worldId: WorldPath, body: Annotated[Any, Depends(read_world_body)],
    ) -> WorldRecord:
        with user_transaction(db_url, request.state.claims) as conn:
            worlds = WorldStore(conn)
            worlds.require_revision(worldId, request.headers.get("If-Match"))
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
                raise ApiError(422, "VALIDATION_ERROR", "World and instance names must be valid UTF-8 without null characters.")
            objects = body["objects"]
            if len({obj["instanceId"].lower() for obj in objects}) != len(objects):
                raise ApiError(422, "VALIDATION_ERROR", "instanceId values must be unique.")
            record = worlds.replace(worldId, body)
        return world_response(record, response)

    @protected.patch("/worlds/{worldId}", responses={200: ETAG, **errors(404, 422)})
    def rename_world(request: Request, response: Response, worldId: WorldPath, body: RenameWorld) -> WorldRecord:
        with user_transaction(db_url, request.state.claims) as conn:
            record = WorldStore(conn).rename(worldId, body.name)
        return world_response(record, response)

    @protected.delete("/worlds/{worldId}", status_code=204, responses=errors(404, 422))
    def delete_world(request: Request, worldId: WorldPath) -> Response:
        with user_transaction(db_url, request.state.claims) as conn:
            WorldStore(conn).delete(worldId)
        return Response(status_code=204)

    @protected.post("/worlds/{worldId}/share", responses=errors(404, 422))
    def share_world(request: Request, worldId: WorldPath) -> ShareLink:
        with user_transaction(db_url, request.state.claims) as conn:
            return WorldStore(conn).share(worldId)

    @protected.delete("/worlds/{worldId}/share", status_code=204, responses=errors(404, 422))
    def revoke_share(request: Request, worldId: WorldPath) -> Response:
        with user_transaction(db_url, request.state.claims) as conn:
            WorldStore(conn).revoke(worldId)
        return Response(status_code=204)

    @app.get(f"{PREFIX}/shared/{{token}}", responses=errors(404))
    def get_shared_world(response: Response, token: str) -> SharedWorld:
        if SHARE_TOKEN.fullmatch(token) is None:
            raise not_found()
        with shared_snapshot(db_url) as conn:
            record, assets = WorldStore(conn).shared(token)
        entries = {}
        for asset in assets:
            metadata = asset_metadata(asset)
            urls = {kind: f"{PREFIX}/shared/{token}/assets/{asset['id']}/{kind}" for kind in ASSET_FILES}
            entries[str(asset["id"])] = SharedAsset(
                name=asset["name"], normalization=metadata["normalization"], urls=AssetUrls(**urls),
            )
        response.headers["Cache-Control"] = "no-store"
        return SharedWorld(world=record.world, assets=entries)

    media = {"ply": "application/octet-stream", "preview": "image/png", "thumbnail": "image/webp"}

    @app.get(
        f"{PREFIX}/shared/{{token}}/assets/{{assetId}}/{{kind}}", response_class=Response,
        responses={
            200: {
                "content": {mime: {"schema": {"type": "string", "format": "binary"}} for mime in media.values()},
                "headers": {
                    "Content-Length": {"schema": {"type": "integer"}},
                    "Cache-Control": {"schema": {"type": "string", "enum": ["no-store"]}},
                    "ETag": {"schema": {"type": "string"}, "description": "PLY only."},
                    "X-Content-SHA256": {"schema": {"type": "string"}, "description": "PLY only."},
                },
            },
            **errors(404, 422),
        },
    )
    def shared_file(token: str, assetId: str, kind: AssetKind) -> Response:
        if SHARE_TOKEN.fullmatch(token) is None:
            raise not_found()
        with shared_snapshot(db_url) as conn:
            asset = WorldStore(conn).shared_asset(token, uuid_id(assetId))
        headers = {"Cache-Control": "no-store"}
        if kind == "ply":
            sha = asset_metadata(asset)["ply"]["sha256"]
            headers.update({"ETag": f'"{sha}"', "X-Content-SHA256": sha})
        upstream = storage.open_asset(asset, kind)
        try:
            headers["Content-Length"] = str(int(upstream.headers["Content-Length"]))
            return StorageStream(upstream, media_type=media[kind], headers=headers)
        except Exception:
            upstream.close()
            raise

    @protected.get("/system/gpu")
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
            storage.check()
        except httpx.HTTPError:
            storage_status = "unavailable"
        status = "ok" if redis_status == storage_status == "ok" else "degraded"
        return Health(status=status, redis=redis_status, storage=storage_status, gpuWorker=worker_state)

    app.include_router(protected)
    return app


app = create_app()
