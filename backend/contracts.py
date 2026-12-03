import json
from datetime import datetime
from typing import Annotated, Any, Literal

from jsonschema import Draft202012Validator
from pydantic import AfterValidator, AwareDatetime, BaseModel, ConfigDict, Field, WithJsonSchema

from .config import REPO_ROOT

SCHEMA_DIR = REPO_ROOT / "shared" / "schemas"
JOB_SCHEMA = json.loads((SCHEMA_DIR / "generation-job.schema.json").read_text(encoding="utf-8"))
ASSET_SCHEMA = json.loads((SCHEMA_DIR / "asset-metadata.schema.json").read_text(encoding="utf-8"))
WORLD_SCHEMA = json.loads((SCHEMA_DIR / "world.schema.json").read_text(encoding="utf-8"))
FORMAT_CHECKER = Draft202012Validator.FORMAT_CHECKER

ASSET_VALIDATOR = Draft202012Validator(ASSET_SCHEMA, format_checker=FORMAT_CHECKER)
WORLD_VALIDATOR = Draft202012Validator(WORLD_SCHEMA, format_checker=FORMAT_CHECKER)


def job_validator(definition: str) -> Draft202012Validator:
    schema = {"$defs": JOB_SCHEMA["$defs"], "$ref": f"#/$defs/{definition}"}
    return Draft202012Validator(schema, format_checker=FORMAT_CHECKER)


def inline_schema(node: Any, definitions: dict) -> Any:
    if isinstance(node, list):
        return [inline_schema(item, definitions) for item in node]
    if isinstance(node, dict):
        if "$ref" in node:
            return inline_schema(definitions[node["$ref"].removeprefix("#/$defs/")], definitions)
        return {key: inline_schema(value, definitions) for key, value in node.items() if key != "$defs"}
    return node


Mode = Literal["real", "synthetic"]
Quality = Literal["low", "medium", "high", "ultra"]
Stage = Literal["preprocessing", "encoding", "sampling", "decoding", "saving"]
Status = Literal["queued", "preprocessing", "encoding", "sampling", "decoding", "saving", "succeeded", "failed", "canceled"]
def valid_name(value: str) -> str:
    if "\0" in value:
        raise ValueError("Names cannot contain a null character.")
    return value


Name = Annotated[str, Field(min_length=1, max_length=80), AfterValidator(valid_name)]
EnvironmentId = Annotated[str, Field(pattern=WORLD_SCHEMA["properties"]["environmentId"]["pattern"])]
Seed = Annotated[int, Field(ge=0, le=2147483647)]
AssetMetadata = Annotated[dict[str, Any], WithJsonSchema(inline_schema(ASSET_SCHEMA, ASSET_SCHEMA["$defs"]))]
WORLD_DOCUMENT_SCHEMA = inline_schema(WORLD_SCHEMA, WORLD_SCHEMA["$defs"])
WorldDocument = Annotated[dict[str, Any], WithJsonSchema(WORLD_DOCUMENT_SCHEMA)]
WorkerStatus = Annotated[
    dict[str, Any], WithJsonSchema(inline_schema(JOB_SCHEMA["$defs"]["workerStatus"], JOB_SCHEMA["$defs"]))
]


class GenerationFields(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mode: Mode = "real"
    quality: Quality = "medium"
    seed: Seed | None = None
    name: Name | None = None


class GenerationParams(BaseModel):
    mode: Mode
    quality: Quality
    seed: Seed
    name: Name


class JobAccepted(BaseModel):
    jobId: str
    status: Literal["queued"] = "queued"
    position: int | None


class JobError(BaseModel):
    code: Literal["GPU_OOM", "MODEL_UNAVAILABLE", "JOB_TIMEOUT", "INPUT_INVALID", "INTERNAL"]
    message: str


class JobDetails(BaseModel):
    jobId: str
    status: Status
    stage: Stage | None
    progress: float
    position: int | None
    params: GenerationParams
    assetId: str | None
    error: JobError | None
    queuedAt: datetime | None
    startedAt: datetime | None
    finishedAt: datetime | None


class AssetItem(BaseModel):
    assetId: str
    name: str
    createdAt: str
    quality: Quality
    gaussianCount: int
    fileSizeBytes: int
    thumbnailUrl: str
    urlsExpireAt: AwareDatetime


class AssetList(BaseModel):
    items: list[AssetItem]


class AssetUrls(BaseModel):
    ply: str
    preview: str
    thumbnail: str


class AssetDetails(BaseModel):
    asset: AssetMetadata
    urls: AssetUrls
    urlsExpireAt: AwareDatetime


class RenameAsset(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Name


class ShareLink(BaseModel):
    token: str
    url: str


Normalization = Annotated[
    dict[str, Any], WithJsonSchema(inline_schema(ASSET_SCHEMA["properties"]["normalization"], ASSET_SCHEMA["$defs"]))
]


class SharedAsset(BaseModel):
    name: Name
    normalization: Normalization
    urls: AssetUrls
    urlsExpireAt: AwareDatetime


class SharedWorld(BaseModel):
    world: WorldDocument
    assets: dict[str, SharedAsset]


class WorldRecord(BaseModel):
    model_config = ConfigDict(extra="forbid")
    world: WorldDocument
    createdAt: AwareDatetime
    updatedAt: AwareDatetime
    revision: int
    share: ShareLink | None


class WorldItem(BaseModel):
    worldId: str
    name: Name
    environmentId: EnvironmentId
    objectCount: int
    createdAt: AwareDatetime
    updatedAt: AwareDatetime


class WorldList(BaseModel):
    items: list[WorldItem]


class RenameWorld(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Name


class CreateWorld(RenameWorld):
    environmentId: EnvironmentId


class OfflineWorker(BaseModel):
    state: Literal["offline"] = "offline"


class QueueStatus(BaseModel):
    queued: int
    max: int


class GpuStatus(BaseModel):
    worker: OfflineWorker | WorkerStatus
    queue: QueueStatus


class Health(BaseModel):
    status: Literal["ok", "degraded"]
    redis: Literal["ok", "unavailable"]
    storage: Literal["ok", "unavailable"]
    gpuWorker: Literal["offline", "loading", "ready", "busy", "error", "unknown"]


class ErrorDetails(BaseModel):
    code: str
    message: str
    details: dict[str, Any]


class ErrorResponse(BaseModel):
    error: ErrorDetails
