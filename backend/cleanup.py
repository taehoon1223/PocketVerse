"""List or remove orphaned generation files in the local stack."""
import argparse
import json
import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from uuid import UUID

from redis import Redis
from rq.job import JobStatus

from .config import Settings
from .database import shared_snapshot
from .errors import ApiError
from .jobs import GenerationQueue
from .storage import PUBLISHED_FILES, Storage

TERMINAL = {JobStatus.FINISHED, JobStatus.FAILED, JobStatus.CANCELED, JobStatus.STOPPED}


def created(obj: dict) -> datetime:
    return datetime.fromisoformat(obj["created_at"])


def object_parts(name: str) -> tuple[str, str, str] | None:
    pieces = name.split("/")
    if len(pieces) < 3:
        return None
    owner, entity, filename = name.split("/", 2)
    try:
        if str(UUID(owner)) == owner and str(UUID(entity)) == entity:
            return owner, entity, filename
    except ValueError:
        pass
    return None


def cleanup(settings: Settings, redis: Redis, storage: Storage, *, apply: bool, grace: timedelta) -> dict:
    # Determine every upload's eligibility before making any destructive request.
    redis.ping()
    jobs = GenerationQueue(settings, redis, storage)
    now = datetime.now(timezone.utc)
    originals = []
    for obj in storage.objects("uploads"):
        parts = object_parts(obj["name"])
        if parts is None or parts[2] not in {"original.jpg", "original.png"} or created(obj) >= now - grace:
            continue
        owner, job_id, _ = parts
        try:
            job = jobs._fetch(owner, job_id)
        except ApiError as exc:
            if exc.status != 404:
                raise
        else:
            if job.get_status(refresh=False) not in TERMINAL and not jobs.worker_lost(job):
                continue
        originals.append((job_id, obj["name"]))

    folders = defaultdict(list)
    for obj in storage.objects("assets"):
        parts = object_parts(obj["name"])
        if parts is not None:
            folders[parts[:2]].append(obj)

    with shared_snapshot(settings.supabase_db_url) as conn:
        rows = {(str(row["owner_id"]), str(row["id"])) for row in
                conn.execute("select id, owner_id from app.assets")}
    orphans = {}
    cutoff = now - grace - timedelta(seconds=settings.job_timeout)
    for key, files in folders.items():
        if key not in rows and max(map(created, files)) < cutoff:
            orphans[key] = [obj["name"] for obj in files]
    missing = []
    for owner, asset_id in rows:
        present = {obj["name"].split("/", 2)[2] for obj in folders.get((owner, asset_id), [])}
        if not set(PUBLISHED_FILES) <= present:
            missing.append(asset_id)

    if apply:
        redis.ping()
        for _, path in originals:
            storage.delete_objects("uploads", [path])
        for paths in orphans.values():
            storage.delete_objects("assets", paths)
    return {
        "mode": "apply" if apply else "dry-run",
        "uploads": {"count": len(originals), "ids": sorted(job_id for job_id, _ in originals)},
        "orphan_assets": {"count": len(orphans), "ids": sorted(asset_id for _, asset_id in orphans)},
        "missing_asset_files": {"count": len(missing), "ids": sorted(missing)},
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    try:
        settings = Settings.from_env()
        storage = Storage(settings.supabase_url, settings.supabase_service_role_key)
        with storage.client, settings.redis_connection() as redis:
            report = cleanup(settings, redis, storage, apply=args.apply, grace=timedelta(minutes=10))
        print(json.dumps(report))
        return 0
    except Exception as exc:
        print(f"Cleanup failed ({type(exc).__name__}).", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
