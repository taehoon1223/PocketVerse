import json
import logging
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

SCHEMA = "generation-job.schema.json"
ASSET_FILES = {"ply": "model.ply", "preview": "preview.png", "thumbnail": "thumb.webp", "camera": "camera.json"}
STAGE_PROGRESS = {"preprocessing": 0.0, "encoding": 0.01, "sampling": 0.02, "decoding": 0.98, "saving": 0.99}
logger = logging.getLogger(__name__)
runtime: tuple[IdolRunner, Path] | None = None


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


def validate_input(request, job_id) -> Path:
    try:
        validator(SCHEMA, "request").validate(request)
    except ValidationError as exc:
        field = "/".join(map(str, exc.absolute_path)) or "request"
        raise GenerationError("INPUT_INVALID", f"Invalid generation request at {field}: {exc.message[:500]}") from exc
    path = Path(request["inputPath"])
    if request["jobId"] != job_id or not path.is_absolute() or "\0" in request["inputPath"]:
        raise GenerationError("INPUT_INVALID", "Expected the RQ job ID and an absolute input file path.")
    return path


def error_code(exc: Exception) -> str:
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


def generate(**request):
    job = get_current_job()
    progress = Progress(job)
    staging = published = None
    try:
        image = validate_input(request, job.id)
        if runtime is None:
            raise GenerationError("MODEL_UNAVAILABLE", "The worker has no loaded Idol model.")
        runner, data = runtime
        asset_id = str(uuid4())
        assets = data / "storage" / "assets" / "local"
        staging = assets / ".staging" / asset_id
        staging.mkdir(parents=True)
        result = runner.generate(
            image, request["mode"], request["quality"], request["seed"],
            on_progress=progress.stage_started, on_sampling_step=progress.sampling_step, out_dir=staging,
        )
        result.ply_path.rename(staging / ASSET_FILES["ply"])
        result.preview_path.rename(staging / ASSET_FILES["preview"])
        result.camera_path.rename(staging / ASSET_FILES["camera"])
        with Image.open(staging / ASSET_FILES["preview"]) as preview:
            thumb = ImageOps.pad(preview.convert("RGBA"), (256, 256), Image.Resampling.LANCZOS)
            thumb.save(staging / ASSET_FILES["thumbnail"], format="WEBP")
        metadata = {**result.metadata, "assetId": asset_id, "ownerId": None,
                    "name": request["name"], "files": ASSET_FILES}
        validator("asset-metadata.schema.json").validate(metadata)
        result.metadata_path.write_text(json.dumps(metadata, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
                                        encoding="utf-8")
        progress.wait_to_write()
        published = assets / asset_id
        staging.rename(published)
        progress.fraction = 1.0
        progress.save(assetId=asset_id)
        return {"assetId": asset_id}
    except Exception as exc:
        code = error_code(exc)
        if code in {"GPU_OOM", "JOB_TIMEOUT"}:
            clear_frames(exc.__traceback__)
            try:
                if torch.cuda.is_initialized():
                    torch.cuda.synchronize()
                    torch.cuda.empty_cache()
            except Exception:
                logger.exception("Could not clear CUDA allocations after %s", code)
        try:
            if staging is not None:
                if published is not None and not staging.exists():
                    rmtree(published)
                elif staging.exists():
                    rmtree(staging)
        except OSError:
            logger.exception("Could not remove incomplete asset %s", staging)
        progress.fraction = min(progress.fraction, STAGE_PROGRESS["saving"])
        progress.wait_to_write()
        progress.save(error={"code": code, "message": (str(exc) or type(exc).__name__)[:2000]})
        raise
