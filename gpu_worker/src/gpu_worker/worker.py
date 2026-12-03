import logging
import os
from dataclasses import dataclass, field
from pathlib import Path
from time import perf_counter

import torch
from dotenv import load_dotenv
from redis import Redis
from redis.backoff import NoBackoff
from redis.exceptions import RedisError
from redis.retry import Retry
from rq import Queue, SimpleWorker
from rq.serializers import JSONSerializer

from pocketverse_ai import IdolRunner
from pocketverse_ai.config import DEFAULT_DATA_DIR, phase_data_dir

from . import jobs
from .contracts import validator
from .persistence import PostgresAssets, SupabaseStorage
from .status import WorkerStatus

QUEUE_NAME = "pocketverse-gpu"
logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Settings:
    data: Path
    redis_url: str = field(repr=False)
    memory_fraction: float
    optimize: bool
    low_vram: bool
    supabase_url: str = field(repr=False)
    service_role_key: str = field(repr=False)
    db_url: str = field(repr=False)
    release_cuda_cache: bool = False

    @classmethod
    def from_env(cls):
        def flag(name: str, default: str) -> bool:
            value = os.getenv(name, default)
            if value not in {"0", "1"}:
                raise ValueError(f"{name} must be 0 or 1.")
            return value == "1"

        def required(name: str) -> str:
            value = os.getenv(name)
            if not value:
                raise ValueError(f"{name} must be set.")
            return value

        try:
            fraction = float(os.getenv("POCKETVERSE_GPU_MEMORY_FRACTION", "0.78"))
        except ValueError:
            raise ValueError("POCKETVERSE_GPU_MEMORY_FRACTION must be in (0, 1].") from None
        if not 0 < fraction <= 1:
            raise ValueError("POCKETVERSE_GPU_MEMORY_FRACTION must be in (0, 1].")
        return cls(
            data=Path(os.getenv("POCKETVERSE_DATA_DIR") or DEFAULT_DATA_DIR).resolve(),
            redis_url=os.getenv("POCKETVERSE_REDIS_URL", "redis://127.0.0.1:6379/0"),
            memory_fraction=fraction,
            optimize=flag("POCKETVERSE_GPU_OPTIMIZE", "1"),
            low_vram=flag("POCKETVERSE_GPU_LOW_VRAM", "0"),
            supabase_url=required("POCKETVERSE_SUPABASE_URL"),
            service_role_key=required("POCKETVERSE_SUPABASE_SERVICE_ROLE_KEY"),
            db_url=required("POCKETVERSE_SUPABASE_DB_URL"),
            release_cuda_cache=flag("POCKETVERSE_GPU_RELEASE_CUDA_CACHE", "0"),
        )


class GPUWorker(SimpleWorker):
    def __init__(self, queue, connection, status: WorkerStatus):
        # On Windows a pending Ctrl+C is delivered once the blocking Redis dequeue returns.
        super().__init__([queue], connection=connection, serializer=JSONSerializer,
                         name=f"pocketverse-gpu-{os.getpid()}", worker_ttl=20, log_job_description=False)
        self.status = status

    def execute_job(self, job, queue):
        checker = validator(jobs.SCHEMA, "workerStatus").format_checker
        if checker.conforms(job.id, "uuid"):
            self.status.update(state="busy", currentJobId=job.id)
        try:
            super().execute_job(job, queue)
        finally:
            self.status.update(state="ready", currentJobId=None)


def run(settings: Settings) -> int:
    storage = SupabaseStorage(settings.supabase_url, settings.service_role_key)
    assets = PostgresAssets(settings.db_url)
    with Redis.from_url(settings.redis_url) as queue_redis, Redis.from_url(
        settings.redis_url, socket_timeout=3, socket_connect_timeout=3, retry=Retry(NoBackoff(), 0),
    ) as status_redis:
        status = WorkerStatus(status_redis, settings.memory_fraction, settings.optimize, settings.low_vram)
        if not status.start():
            logger.error("Another GPU worker already owns the Redis status key.")
            return 1

        keep_status = False
        try:
            try:
                os.environ.setdefault("HF_HUB_CACHE", str(phase_data_dir().resolve() / "hub"))
                os.environ["HF_HUB_OFFLINE"] = "1"
                started = perf_counter()
                torch.cuda.set_per_process_memory_fraction(settings.memory_fraction)
                runner = IdolRunner(low_vram=settings.low_vram, optimize=settings.optimize)
                device = torch.cuda.get_device_name(runner.device)
                logger.info("Idol model loaded in %.3f s on %s", perf_counter() - started, device)
            except Exception as exc:
                logger.exception("Idol model could not be loaded")
                status.update(state="error", error={"code": "MODEL_UNAVAILABLE", "message": (str(exc) or type(exc).__name__)[:2000]})
                keep_status = True
                return 1

            jobs.runtime = jobs.Runtime(runner, settings.data, storage, assets, settings.release_cuda_cache)
            queue = Queue(QUEUE_NAME, connection=queue_redis, serializer=JSONSerializer)
            status.update(state="ready", modelLoaded=True, device=device)
            GPUWorker(queue, queue_redis, status).work()
        finally:
            jobs.runtime = None
            status.close(keep_status=keep_status)
    return 0


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    load_dotenv(Path.cwd() / ".env")
    try:
        return run(Settings.from_env())
    except (RedisError, RuntimeError, ValueError):
        logger.exception("GPU worker stopped")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
