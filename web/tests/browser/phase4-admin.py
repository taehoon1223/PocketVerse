"""Local test-only DB checks and deletion of the P4 integration test data."""
import hashlib
import json
import os
import sys
import time
from pathlib import Path
from uuid import UUID

import httpx
import jwt
import psycopg
from dotenv import dotenv_values
from psycopg.rows import dict_row
from rq.exceptions import NoSuchJobError
from rq.job import Job, JobStatus
from rq.serializers import JSONSerializer


root = Path(os.environ["POCKETVERSE_INT_REPO"]) if "POCKETVERSE_INT_REPO" in os.environ else Path(__file__).resolve().parents[3]
config = dotenv_values(root / ".env")
url = config["POCKETVERSE_SUPABASE_URL"]
service = config["POCKETVERSE_SUPABASE_SERVICE_ROLE_KEY"]


def storage_rows(conn, owner, job):
    conn.execute("set local role service_role")
    return conn.execute(
        """select name from storage.objects where bucket_id = 'uploads' and name like %s order by name""",
        (f"{owner}/{job}/%",),
    ).fetchall()


def delete_uploads(http, conn, owner, job):
    names = [row["name"] for row in storage_rows(conn, owner, job)]
    if names:
        response = http.request("DELETE", "/storage/v1/object/uploads", json={"prefixes": names})
        if response.status_code != 200:
            raise RuntimeError("Could not clean test uploads")
    return len(names)


def main(action, *args):
    if action == "expired":
        owner = str(UUID(args[0]))
        return jwt.encode({
            "sub": owner, "iss": f"{url}/auth/v1", "aud": "authenticated",
            "role": "authenticated", "exp": int(time.time()) - 60,
        }, config["POCKETVERSE_SUPABASE_JWT_SECRET"], algorithm="HS256")

    if action in {"job-state", "remove-test-job"}:
        sys.path.insert(0, str(root))
        from backend.config import Settings
        from backend.jobs import QUEUE_NAME

        owner, job_id = map(lambda value: str(UUID(value)), args)
        with Settings.from_env().redis_connection() as redis:
            try:
                job = Job.fetch(job_id, connection=redis, serializer=JSONSerializer)
            except NoSuchJobError:
                if action == "job-state":
                    raise
                return {"removed": 0}
            if job.origin != QUEUE_NAME or job.kwargs.get("ownerId") != owner:
                raise ValueError("Expected a job owned by the test account")
            status = job.get_status()
            if action == "job-state":
                return {"status": status.value, "errorCode": job.meta.get("pocketverse", {}).get("error", {}).get("code")}
            if status not in {JobStatus.FAILED, JobStatus.FINISHED, JobStatus.CANCELED, JobStatus.STOPPED}:
                raise ValueError("Test job is still active")
            job.delete()
            return {"removed": int(not redis.exists(Job.key_for(job_id)))}

    with psycopg.connect(config["POCKETVERSE_SUPABASE_DB_URL"], row_factory=dict_row) as conn:
        if action == "world":
            conn.execute("set local role service_role")
            world_id = UUID(args[0])
            world = conn.execute(
                "select id, owner_id, name, environment_id, camera, settings, revision from app.worlds where id = %s",
                (world_id,),
            ).fetchone()
            objects = conn.execute("""
                select asset_id, instance_id, name, position, rotation, scale, visible, locked, sort_order
                from app.world_objects where world_id = %s order by sort_order
                """, (world_id,)).fetchall()
            return {"world": world, "objects": objects}

        owner = UUID(args[0])
        if action == "uploads":
            return [row["name"] for row in storage_rows(conn, owner, UUID(args[1]))]
        if action == "age-upload":
            names = [row["name"] for row in storage_rows(conn, owner, UUID(args[1]))]
            conn.execute("""UPDATE storage.objects SET created_at = now() - interval '1 hour'
                WHERE bucket_id = 'uploads' AND name = any(%s)""", (names,))
            return len(names)
        if action == "asset":
            conn.execute("set local role service_role")
            asset = UUID(args[1])
            return {
                "assetRows": conn.execute("select count(*) as n from app.assets where id = %s", (asset,)).fetchone()["n"],
                "objects": conn.execute(
                    "select name from storage.objects where bucket_id = 'assets' and name like %s order by name",
                    (f"{owner}/{asset}/%",),
                ).fetchall(),
                "uploads": storage_rows(conn, owner, UUID(args[2])),
            }

        with httpx.Client(base_url=url, headers={"apikey": service, "Authorization": f"Bearer {service}"},
                          trust_env=False, timeout=10) as http:
            if action == "storage-sha":
                asset = UUID(args[1])
                response = http.get(f"/storage/v1/object/authenticated/assets/{owner}/{asset}/model.ply")
                if response.status_code != 200:
                    raise RuntimeError("Could not read original asset")
                return hashlib.sha256(response.content).hexdigest()
            if action == "seed-orphan":
                asset = UUID(args[1])
                name = f"{owner}/{asset}/p5-int-test.bin"
                response = http.post(f"/storage/v1/object/assets/{name}", content=b"p5-int cleanup fixture",
                                     headers={"Content-Type": "application/octet-stream"})
                if response.status_code != 200:
                    raise RuntimeError("Could not create the cleanup fixture")
                conn.execute("""UPDATE storage.objects SET created_at = now() - interval '1 hour'
                    WHERE bucket_id = 'assets' AND name = %s""", (name,))
                return {"assetId": asset}
            if action == "remove-upload":
                return {"uploadsDeleted": delete_uploads(http, conn, owner, UUID(args[1]))}
            if action == "remove-b":
                row = conn.execute("select email from auth.users where id = %s", (owner,)).fetchone()
                if not row or not row["email"].startswith(("p4-int-b-", "p5-int-b-")) or not row["email"].endswith("@example.test"):
                    raise ValueError("Expected a test-owned B account")
                uploads_deleted = delete_uploads(http, conn, owner, UUID(args[1]))
                response = http.delete(f"/auth/v1/admin/users/{owner}")
                if response.status_code != 200:
                    raise RuntimeError("Could not clean test account B")
                conn.execute("reset role")
                return {
                    "uploadsDeleted": uploads_deleted,
                    "accountRows": conn.execute("select count(*) as n from auth.users where id = %s", (owner,)).fetchone()["n"],
                    "assetRows": conn.execute("select count(*) as n from app.assets where owner_id = %s", (owner,)).fetchone()["n"],
                    "worldRows": conn.execute("select count(*) as n from app.worlds where owner_id = %s", (owner,)).fetchone()["n"],
                }
        raise ValueError("Unknown integration helper action")


if __name__ == "__main__":
    try:
        print(json.dumps(main(*sys.argv[1:]), default=str, ensure_ascii=True))
    except Exception as exc:
        print(f"Integration admin operation failed ({type(exc).__name__}).", file=sys.stderr)
        raise SystemExit(1) from None
