import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import dotenv_values

REPO_ROOT = Path(__file__).resolve().parents[1]


@dataclass(frozen=True)
class Settings:
    data_dir: Path = Path(r"D:\Side_project\PocketVerse\.data")
    redis_url: str = "redis://127.0.0.1:6379/0"
    queue_max: int = 5
    job_timeout: int = 900

    @classmethod
    def from_env(cls) -> "Settings":
        local = dotenv_values(REPO_ROOT / ".env")

        def value(name: str, default: str) -> str:
            return os.environ.get(f"POCKETVERSE_{name}", local.get(f"POCKETVERSE_{name}") or default)

        return cls(
            data_dir=Path(value("DATA_DIR", str(cls.data_dir))),
            redis_url=value("REDIS_URL", cls.redis_url),
            queue_max=int(value("QUEUE_MAX", str(cls.queue_max))),
            job_timeout=int(value("JOB_TIMEOUT_S", str(cls.job_timeout))),
        )
