from pathlib import Path
from threading import Lock
from uuid import uuid4

from redis import Redis
from redis.exceptions import RedisError, WatchError
from rq import Queue
from rq.exceptions import InvalidJobOperation, NoSuchJobError
from rq.job import Job, JobStatus
from rq.serializers import JSONSerializer
from starlette.datastructures import UploadFile

from .config import Settings
from .contracts import FORMAT_CHECKER, GenerationParams, JobAccepted, JobDetails, job_validator
from .errors import ApiError, not_found, uuid_id
from .storage import discard_upload, local_directory, read_json, save_upload
from .uploads import image_extension

QUEUE_NAME = "pocketverse-gpu"
WORKER_KEY = "pocketverse:gpu-worker"
GENERATOR = "gpu_worker.jobs.generate"
JOB_TTL = 604800
STAGES = {"preprocessing", "encoding", "sampling", "decoding", "saving"}
WAITING = {JobStatus.QUEUED, JobStatus.DEFERRED, JobStatus.SCHEDULED}
REQUEST_VALIDATOR = job_validator("request")
WORKER_VALIDATOR = job_validator("workerStatus")
JOB_ERROR_VALIDATOR = job_validator("jobError")
INTERNAL_JOB_ERROR = {"code": "INTERNAL", "message": "Generation failed."}


class GenerationQueue:
    def __init__(self, settings: Settings, redis: Redis, data_dir: Path):
        self.redis = redis
        self.queue = Queue(QUEUE_NAME, connection=redis, serializer=JSONSerializer)
        self.settings = settings
        self.data_dir = data_dir
        self.enqueue_lock = Lock()

    def submit(self, upload: UploadFile, params: GenerationParams) -> JobAccepted:
        extension = image_extension(upload)
        job_id = str(uuid4())
        path = local_directory(self.data_dir, "uploads") / job_id / f"original.{extension}"
        request = {
            "schemaVersion": 1, "jobId": job_id, "ownerId": "local",
            "inputPath": str(path), **params.model_dump(),
        }
        REQUEST_VALIDATOR.validate(request)
        save_upload(path, upload.file)
        with self.enqueue_lock:
            try:
                full = self.queue.count >= self.settings.queue_max
            except RedisError:
                discard_upload(path)
                raise
            if full:
                discard_upload(path)
                raise ApiError(503, "QUEUE_FULL", "The generation queue is full.")
            # Retain the file if an enqueue acknowledgement is lost after Redis commits.
            job = self.queue.enqueue(
                GENERATOR, kwargs=request, job_id=job_id,
                job_timeout=self.settings.job_timeout, result_ttl=JOB_TTL, failure_ttl=JOB_TTL,
            )
        return JobAccepted(jobId=job_id, position=job.get_position())

    def _fetch(self, job_id: str) -> Job:
        try:
            job = Job.fetch(job_id, connection=self.redis, serializer=JSONSerializer)
        except NoSuchJobError:
            raise not_found() from None
        if job.origin != QUEUE_NAME:
            raise not_found()
        return job

    def get(self, job_id: str) -> JobDetails:
        job = self._fetch(uuid_id(job_id))
        status = job.get_status(refresh=False)
        meta = job.meta.get("pocketverse")
        meta = meta if isinstance(meta, dict) else {}
        stage = meta.get("stage")
        stage = stage if isinstance(stage, str) and stage in STAGES else None
        progress = meta.get("progress")
        progress = progress if type(progress) in (int, float) and 0 <= progress <= 1 else 0
        position = asset_id = error = None

        if status in WAITING:
            api_status = "queued"
            position = job.get_position()
        elif status == JobStatus.STARTED:
            stage = api_status = stage or "preprocessing"
        elif status == JobStatus.FINISHED:
            api_status = "succeeded"
            progress = 1
            asset_id = meta.get("assetId")
            if not isinstance(asset_id, str) or not FORMAT_CHECKER.conforms(asset_id, "uuid"):
                result = job.return_value()
                asset_id = result.get("assetId") if isinstance(result, dict) else None
        elif status in (JobStatus.FAILED, JobStatus.STOPPED):
            api_status = "failed"
            error = INTERNAL_JOB_ERROR
            if status == JobStatus.FAILED:
                if JOB_ERROR_VALIDATOR.is_valid(meta.get("error")):
                    error = meta["error"]
                else:
                    result = job.latest_result()
                    traceback = result.exc_string if result is not None else job.exc_info
                    if "JobTimeoutException" in (traceback or ""):
                        error = {"code": "JOB_TIMEOUT", "message": "Generation exceeded its time limit."}
        elif status == JobStatus.CANCELED:
            api_status = "canceled"
        else:
            raise ApiError(500, "INTERNAL", "Unexpected generation job state.")

        return JobDetails(
            jobId=job.id, status=api_status, stage=stage, progress=progress, position=position,
            params=GenerationParams.model_validate(job.kwargs), assetId=asset_id, error=error,
            queuedAt=job.enqueued_at, startedAt=job.started_at, finishedAt=job.ended_at,
        )

    def cancel(self, job_id: str) -> None:
        job_id = uuid_id(job_id)
        # RQ can pop a job before marking it started. Watch both keys and require
        # membership in the waiting list so cancellation cannot win after that pop.
        with self.redis.pipeline() as pipe:
            while True:
                try:
                    pipe.watch(Job.key_for(job_id), self.queue.key)
                    job = self._fetch(job_id)
                    if job.get_status(refresh=False) != JobStatus.QUEUED or pipe.lpos(self.queue.key, job_id) is None:
                        raise ApiError(409, "JOB_NOT_CANCELABLE", "Only a waiting job can be canceled.")
                    pipe.multi()
                    job.cancel(pipeline=pipe)
                    pipe.execute()
                    return
                except (WatchError, InvalidJobOperation):
                    pipe.reset()
                    continue

    def worker_status(self) -> dict:
        raw = self.redis.get(WORKER_KEY)
        if raw is None:
            return {"state": "offline"}
        try:
            worker = read_json(raw)
        except ValueError:
            worker = None
        if not WORKER_VALIDATOR.is_valid(worker):
            raise ApiError(500, "INTERNAL", "GPU worker status is invalid.")
        return worker
