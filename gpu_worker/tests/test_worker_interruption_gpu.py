import json
import os
import subprocess
import sys
from contextlib import contextmanager
from dataclasses import replace
from time import monotonic, sleep
from uuid import uuid4

import psycopg
import pytest
from dotenv import load_dotenv
from redis import Redis
from rq import Queue
from rq.job import JobStatus
from rq.serializers import JSONSerializer

from ai.scripts import gpu_lock
from gpu_worker import jobs, worker
from gpu_worker.contracts import timestamp
from gpu_worker.persistence import PostgresAssets, SupabaseStorage
from gpu_worker.status import STATUS_KEY
from pocketverse_ai.config import phase_data_dir
from test_worker_gpu import auth_admin

pytestmark = pytest.mark.gpu


def kill_worker(process):
    # A Windows venv python.exe can launch a separate Python process.
    subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"], stdout=subprocess.DEVNULL, check=True)
    process.wait(timeout=15)


@contextmanager
def burst_worker(directory, env, label):
    script = (
        "from gpu_worker import worker\n"
        "class BurstWorker(worker.GPUWorker):\n"
        "    def work(self): return super().work(burst=True)\n"
        "worker.GPUWorker = BurstWorker\n"
        "raise SystemExit(worker.main())"
    )
    with (directory / f"{label}.log").open("w", encoding="utf-8") as log:
        process = subprocess.Popen([sys.executable, "-u", "-c", script], env=env, stdout=log,
                                   stderr=subprocess.STDOUT, creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            yield process
        finally:
            if process.poll() is None:
                kill_worker(process)


def wait_until(condition, seconds, process=None):
    deadline = monotonic() + seconds
    while monotonic() < deadline:
        if result := condition():
            return result
        if process is not None and process.poll() is not None:
            pytest.fail(f"Worker exited early with code {process.returncode}. See worker log.")
        sleep(0.2)
    pytest.fail("The expected worker state did not arrive before the deadline.")


def snapshot(settings, owner_id):
    with psycopg.connect(settings.db_url) as connection:
        keys = connection.execute(
            "SELECT bucket_id, name FROM storage.objects WHERE name LIKE %s ORDER BY bucket_id, name",
            (f"{owner_id}/%",),
        ).fetchall()
        rows = connection.execute("SELECT id FROM app.assets WHERE owner_id = %s", (owner_id,)).fetchall()
    return {
        "uploads": [name for bucket, name in keys if bucket == "uploads"],
        "assets": [name for bucket, name in keys if bucket == "assets"],
        "rows": [str(asset_id) for (asset_id,) in rows],
        "staging": sorted(path.name for path in (settings.data / "gpu-staging").glob("*")),
    }


def exercise_interruption(settings, phase1, redis):
    directory = settings.data
    env = dict(os.environ, POCKETVERSE_REDIS_URL=settings.redis_url, POCKETVERSE_DATA_DIR=str(directory),
               HF_HUB_CACHE=str(phase1 / "hub"), HF_HUB_OFFLINE="1",
               TORCHINDUCTOR_CACHE_DIR=str(directory.parent / "i"), TRITON_CACHE_DIR=str(directory.parent / "t"))
    queue = Queue(worker.QUEUE_NAME, connection=redis, serializer=JSONSerializer)
    assert not redis.exists(STATUS_KEY) and queue.count == 0, "Requires an idle test Redis database"
    owner = auth_admin(settings, "POST", body={
        "email": f"p5-interruption-{uuid4().hex}@example.test", "password": uuid4().hex, "email_confirm": True,
    })["id"]
    storage = SupabaseStorage(settings.supabase_url, settings.service_role_key)
    jobs_by_label = {}
    raw = {"events": [], "redisVersion": redis.info("server")["redis_version"]}

    def record(event, **details):
        record_data = {"event": event, "at": timestamp(), **details}
        raw["events"].append(record_data)
        print(json.dumps(record_data), flush=True)
        (directory / "interruption.json").write_text(json.dumps(raw, indent=2) + "\n", encoding="utf-8")

    try:
        for label, quality in (("interrupted", "medium"), ("waiting", "low")):
            job_id = str(uuid4())
            storage.upload("uploads", f"{owner}/{job_id}/original.png",
                           phase1 / "inputs" / "fig-explorer.png", "image/png")
            jobs_by_label[label] = queue.enqueue(
                "gpu_worker.jobs.generate",
                kwargs={"schemaVersion": 2, "jobId": job_id, "ownerId": owner, "inputExt": "png",
                        "mode": "synthetic", "quality": quality, "seed": 42, "name": f"p5-{label}"},
                job_id=job_id, job_timeout=900, result_ttl=604800, failure_ttl=604800,
            )
        interrupted, waiting = jobs_by_label.values()
        record("enqueued", interrupted=interrupted.id, waiting=waiting.id, **snapshot(settings, owner))

        def sampling():
            interrupted.refresh()
            progress = interrupted.meta.get("pocketverse")
            if interrupted.is_started and progress and progress["stage"] == "sampling":
                return progress

        with burst_worker(directory, env, "first-worker") as first:
            progress = wait_until(sampling, 300, first)
            active = json.loads(redis.get(STATUS_KEY))
            assert active["currentJobId"] == interrupted.id and active["state"] == "busy"
            assert waiting.is_queued
            record("sampling", pid=active["pid"], progress=progress, ttlMs=redis.pttl(STATUS_KEY),
                   **snapshot(settings, owner))
            kill_worker(first)
            killed_at = monotonic()
            record("killed", pid=active["pid"], ttlMs=redis.pttl(STATUS_KEY))
            wait_until(lambda: not redis.exists(STATUS_KEY), 60)
            elapsed = monotonic() - killed_at
            record("status-expired", secondsSinceKill=elapsed, status=interrupted.get_status().value)
            assert elapsed < 60 and interrupted.is_started and waiting.is_queued

        with burst_worker(directory, env, "restarted-worker") as restarted:
            def recovered():
                if interrupted.get_status() == JobStatus.FAILED:
                    state = snapshot(settings, owner)
                    if not state["staging"]:
                        return state

            state = wait_until(recovered, 60, restarted)
            interrupted.refresh()
            error = interrupted.meta["pocketverse"]["error"]
            record("recovered", status=interrupted.get_status().value, error=error, **state)
            assert error["code"] == "WORKER_LOST" and interrupted.id in queue.failed_job_registry
            assert f"{owner}/{interrupted.id}/original.png" not in state["uploads"]
            assert waiting.is_queued and not state["assets"] and not state["rows"]
            assert restarted.wait(timeout=420) == 0
        waiting.refresh()
        state = snapshot(settings, owner)
        record("finished", status=waiting.get_status().value, **state)
        assert waiting.is_finished, waiting.latest_result().exc_string
        asset_id = waiting.return_value()["assetId"]
        assert state["rows"] == [asset_id]
        assert set(state["assets"]) == {f"{owner}/{asset_id}/{name}" for name in jobs.CONTENT_TYPES}
        assert not state["uploads"] and not state["staging"]
    finally:
        state = snapshot(settings, owner)
        assets = PostgresAssets(settings.db_url)
        for asset_id in state["rows"]:
            assets.delete(owner, asset_id)
        for bucket in ("uploads", "assets"):
            if state[bucket]:
                storage.remove(bucket, state[bucket])
        auth_admin(settings, "DELETE", f"/{owner}")
        for job in jobs_by_label.values():
            job.delete()


def test_worker_interruption(monkeypatch):
    load_dotenv()
    settings = worker.Settings.from_env()
    directory = settings.data / "phase5" / "gpu" / f"interruption-{uuid4().hex[:8]}"
    directory.mkdir(parents=True)
    print(f"GPU evidence: {directory}", flush=True)
    url = os.getenv("POCKETVERSE_GPU_TEST_REDIS_URL", "redis://127.0.0.1:6379/15")
    settings = replace(settings, data=directory, redis_url=url)
    monkeypatch.setattr(gpu_lock, "phase_data_dir", lambda: directory)
    with gpu_lock.gpu_measurement("interruption"), Redis.from_url(url) as redis:
        exercise_interruption(settings, phase_data_dir(), redis)
