import json
import logging
from dataclasses import dataclass
from pathlib import Path
from shutil import rmtree
from time import perf_counter, sleep
from traceback import clear_frames
from uuid import uuid4

import torch
from jsonschema import ValidationError
from PIL import Image, ImageOps
from rq import get_current_job
from rq.timeouts import JobTimeoutException

from pocketverse_ai import GenerationError, IdolRunner

from .contracts import timestamp, validator
from .persistence import Assets, AssetWriteError, Storage, StorageError
from .status import LeaseLost, WorkerStatus

SCHEMA = "generation-job.schema.json"
ASSET_FILES = {"ply": "model.ply", "preview": "preview.png", "thumbnail": "thumb.webp", "camera": "camera.json"}
CONTENT_TYPES = {
    "model.ply": "application/octet-stream", "preview.png": "image/png", "thumb.webp": "image/webp",
    "camera.json": "application/json", "meta.json": "application/json",
}
STAGE_PROGRESS = {"preprocessing": 0.0, "encoding": 0.01, "sampling": 0.02, "decoding": 0.98, "saving": 0.99}
logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Runtime:
    runner: IdolRunner
    data: Path
    storage: Storage
    assets: Assets
    release_cuda_cache: bool
    status: WorkerStatus


runtime: Runtime | None = None


class Progress:
    def __init__(self, job):
        self.job = job
        self.stage = "preprocessing"
        self.fraction = 0.0
        self.next_write = float("-inf")

    def save(self, **terminal):
        self.job.meta["pocketverse"] = {
            "stage": self.stage, "progress": self.fraction, "updatedAt": timestamp(), **terminal,
        }
        try:
            self.job.save_meta()
        finally:
            self.next_write = perf_counter() + 1

    def wait_to_write(self):
        while (remaining := self.next_write - perf_counter()) > 0:
            sleep(remaining)

    def report(self, stage, fraction):
        self.stage, self.fraction = stage, fraction
        if perf_counter() >= self.next_write:
            self.save()

    def stage_started(self, stage, runner_progress):
        if runner_progress < 1:
            self.report(stage, STAGE_PROGRESS[stage])

    def sampling_step(self, step, steps):
        start, end = STAGE_PROGRESS["sampling"], STAGE_PROGRESS["decoding"]
        self.report("sampling", start + (end - start) * step / steps)


def validate_input(request, job_id) -> str:
    try:
        validator(SCHEMA, "request").validate(request)
    except ValidationError:
        raise GenerationError("INPUT_INVALID", "Invalid generation request v2.") from None
    if request["jobId"] != job_id:
        raise GenerationError("INPUT_INVALID", "The request job ID does not match the RQ job ID.")
    return f"{request['ownerId']}/{job_id}/original.{request['inputExt']}"


def error_code(exc: Exception) -> str:
    if isinstance(exc, LeaseLost):
        return "WORKER_LOST"
    if isinstance(exc, JobTimeoutException):
        return "JOB_TIMEOUT"
    if isinstance(exc, torch.cuda.OutOfMemoryError):
        return "GPU_OOM"
    if isinstance(exc, GenerationError):
        if exc.code in {"IMAGE_INVALID_FORMAT", "IMAGE_TOO_LARGE", "IMAGE_RESOLUTION", "INPUT_INVALID"}:
            return "INPUT_INVALID"
        if exc.code in {"GPU_OOM", "MODEL_UNAVAILABLE"}:
            return exc.code
    return "INTERNAL"


def release_cuda_cache():
    try:
        if torch.cuda.is_initialized():
            torch.cuda.synchronize()
            torch.cuda.empty_cache()
    except JobTimeoutException:
        raise
    except Exception:
        logger.warning("Could not release unused CUDA allocations.")


def rollback_publication(rt: Runtime, owner_id: str, asset_id: str, keys: list[str], row_may_exist: bool):
    for attempt in range(2):
        try:
            if row_may_exist:
                rt.assets.delete(owner_id, asset_id)
                row_may_exist = False
            rt.storage.remove("assets", keys)
            return
        except Exception:
            if attempt == 1:
                logger.error("Could not roll back asset %s for owner %s.", asset_id, owner_id)


def remove_original(storage: Storage, job_id: str, upload_key: str):
    try:
        storage.remove("uploads", [upload_key])
    except Exception:
        logger.warning("Could not delete original for job %s in uploads.", job_id)


def generate(**request):
    job = get_current_job()
    progress = Progress(job)
    staging = None
    keys = []
    row_may_exist = False
    upload_key = None
    rt = runtime
    try:
        upload_key = validate_input(request, job.id)
        if rt is None:
            raise GenerationError("MODEL_UNAVAILABLE", "The worker has no loaded Idol model.")
        owner_id = request["ownerId"]
        asset_id = str(uuid4())
        staging = rt.data / "gpu-staging" / asset_id
        staging.mkdir(parents=True)
        image = staging / f"original.{request['inputExt']}"
        image.write_bytes(rt.storage.download("uploads", upload_key))
        result = rt.runner.generate(
            image, request["mode"], request["quality"], request["seed"],
            on_progress=progress.stage_started, on_sampling_step=progress.sampling_step, out_dir=staging,
        )
        result.ply_path.rename(staging / ASSET_FILES["ply"])
        result.preview_path.rename(staging / ASSET_FILES["preview"])
        result.camera_path.rename(staging / ASSET_FILES["camera"])
        with Image.open(staging / ASSET_FILES["preview"]) as preview:
            thumb = ImageOps.pad(preview.convert("RGBA"), (256, 256), Image.Resampling.LANCZOS)
            thumb.save(staging / ASSET_FILES["thumbnail"], format="WEBP")
        metadata = {**result.metadata, "assetId": asset_id, "ownerId": owner_id,
                    "name": request["name"], "files": ASSET_FILES}
        validator("asset-metadata.schema.json").validate(metadata)
        (staging / "meta.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
                                         encoding="utf-8")
        for filename, content_type in CONTENT_TYPES.items():
            rt.status.require_lease()
            key = f"{owner_id}/{asset_id}/{filename}"
            # A write can reach Storage even when its response fails.
            keys.append(key)
            rt.storage.upload("assets", key, staging / filename, content_type)
        rt.status.require_lease()
        row_may_exist = True
        try:
            rt.assets.insert(metadata)
        except AssetWriteError as exc:
            row_may_exist = exc.may_have_committed
            raise
        rmtree(staging)
        staging = None
        if rt.release_cuda_cache:
            release_cuda_cache()
        progress.wait_to_write()
        rt.status.require_lease()
        remove_original(rt.storage, job.id, upload_key)
        upload_key = None
        rt.status.require_lease()
        progress.fraction = 1.0
        progress.save(assetId=asset_id)
        return {"assetId": asset_id}
    except Exception as exc:
        code = error_code(exc)
        if rt is not None and rt.status.lost.is_set():
            code = "WORKER_LOST"
        clear_frames(exc.__traceback__)
        if keys:
            rollback_publication(rt, owner_id, asset_id, keys, row_may_exist)
        if staging is not None:
            try:
                rmtree(staging)
            except FileNotFoundError:
                pass
            except OSError:
                logger.error("Could not remove staging for asset %s.", asset_id)
        if code in {"GPU_OOM", "JOB_TIMEOUT"} or (rt is not None and rt.release_cuda_cache):
            release_cuda_cache()
        if rt is not None and upload_key is not None:
            remove_original(rt.storage, job.id, upload_key)
        if code == "WORKER_LOST":
            message = "GPU worker lost its status lease."
        elif isinstance(exc, (GenerationError, StorageError, AssetWriteError, JobTimeoutException)):
            message = str(exc)[:2000]
        else:
            message = f"Generation failed ({type(exc).__name__})."
        progress.fraction = min(progress.fraction, STAGE_PROGRESS["saving"])
        try:
            progress.wait_to_write()
            progress.save(error={"code": code, "message": message})
        except Exception:
            logger.error("Could not write generation failure status (%s).", code)
        if code == "JOB_TIMEOUT":
            raise JobTimeoutException(message) from None
        raise GenerationError(code, message) from None
