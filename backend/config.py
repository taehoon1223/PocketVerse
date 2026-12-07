import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import dotenv_values
from redis import Redis
from redis.backoff import NoBackoff
from redis.retry import Retry

REPO_ROOT = Path(__file__).resolve().parents[1]


@dataclass(frozen=True, repr=False)
class Settings:
    redis_url: str = "redis://127.0.0.1:6379/0"
    queue_max: int = 5
    job_timeout: int = 900
    supabase_url: str = "http://127.0.0.1:54321"
    supabase_db_url: str = ""
    supabase_service_role_key: str = ""
    supabase_jwt_secret: str = ""

    def redis_connection(self) -> Redis:
        return Redis.from_url(
            self.redis_url, socket_connect_timeout=2, socket_timeout=2, retry=Retry(NoBackoff(), 0),
        )

    @classmethod
    def from_env(cls) -> "Settings":
        local = dotenv_values(REPO_ROOT / ".env")

        def value(name: str, default: str) -> str:
            return os.environ.get(f"POCKETVERSE_{name}", local.get(f"POCKETVERSE_{name}") or default)

        return cls(
            redis_url=value("REDIS_URL", cls.redis_url),
            queue_max=int(value("QUEUE_MAX", str(cls.queue_max))),
            job_timeout=int(value("JOB_TIMEOUT_S", str(cls.job_timeout))),
            supabase_url=value("SUPABASE_URL", cls.supabase_url).rstrip("/"),
            supabase_db_url=value("SUPABASE_DB_URL", cls.supabase_db_url),
            supabase_service_role_key=value("SUPABASE_SERVICE_ROLE_KEY", cls.supabase_service_role_key),
            supabase_jwt_secret=value("SUPABASE_JWT_SECRET", cls.supabase_jwt_secret),
        )
