import json
import os
import subprocess
from collections import defaultdict
from dataclasses import replace
from datetime import datetime
from hashlib import sha256
from http.client import HTTPConnection, HTTPSConnection
from io import BytesIO
from math import cos, pi, sin
from time import perf_counter
from urllib.parse import urlsplit
from uuid import uuid4

import psycopg
import pytest
import torch
from dotenv import load_dotenv
from PIL import Image
from redis import Redis
from rq import Queue
from rq.job import Job
from rq.serializers import JSONSerializer

from ai.scripts import gpu_lock
from gpu_worker import jobs, worker
from gpu_worker.contracts import validator
from gpu_worker.persistence import PostgresAssets, SupabaseStorage
from gpu_worker.status import STATUS_KEY
from pocketverse_ai.config import phase_data_dir

pytestmark = pytest.mark.gpu


def auth_admin(settings, method, suffix="", body=None):
    endpoint = urlsplit(settings.supabase_url)
    connection_type = HTTPSConnection if endpoint.scheme == "https" else HTTPConnection
    connection = connection_type(endpoint.hostname, endpoint.port, timeout=15)
    try:
        key = settings.service_role_key
        connection.request(method, f"/auth/v1/admin/users{suffix}", body=None if body is None else json.dumps(body),
                           headers={"apikey": key, "Authorization": f"Bearer {key}",
                                    "Content-Type": "application/json"})
        with connection.getresponse() as response:
            assert 200 <= response.status < 300, f"GoTrue admin {method} returned HTTP {response.status}"
            return json.loads(response.read() or b"null")
    finally:
        connection.close()


@pytest.fixture(scope="module")
def gpu_run():
    load_dotenv()
    settings = worker.Settings.from_env()
    assert os.name == "nt" and torch.cuda.is_available(), "Requires Windows CUDA"
    phase1 = phase_data_dir()
    directory = settings.data / "phase5" / "gpu" / f"run-{uuid4().hex[:8]}"
    directory.mkdir(parents=True)
    print(f"GPU evidence: {directory}", flush=True)
    url = os.getenv("POCKETVERSE_GPU_TEST_REDIS_URL", "redis://127.0.0.1:6379/15")
    settings = replace(settings, data=directory, redis_url=url)
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(gpu_lock, "phase_data_dir", lambda: directory)
        with gpu_lock.gpu_measurement("worker"):
            yield from exercise_stack(settings, phase1, patch)


def exercise_stack(settings, phase1, patch):
    directory = settings.data
    storage = SupabaseStorage(settings.supabase_url, settings.service_role_key)
    assets = PostgresAssets(settings.db_url)
    redis = Redis.from_url(settings.redis_url)
    queue = Queue(worker.QUEUE_NAME, connection=redis, serializer=JSONSerializer)
    assert not redis.exists(STATUS_KEY) and queue.count == 0, "Requires an idle test Redis database"

    cases = [
        ("cold", "fig-explorer", "synthetic", "low", 42, 900),
        ("warm1", "fig-explorer", "synthetic", "medium", 42, 900),
        ("warm2", "food-donut", "synthetic", "medium", 42, 900),
        ("warm3", "obj-stand-mixer", "real", "medium", 42, 900),
        ("oom", "fig-explorer", "synthetic", "medium", 43, 900),
        ("after_oom", "fig-explorer", "synthetic", "medium", 42, 900),
        ("timeout", "fig-explorer", "synthetic", "medium", 42, 3),
        ("after_timeout", "fig-explorer", "synthetic", "medium", 42, 900),
    ]
    progress = defaultdict(list)
    write_times = defaultdict(list)
    loads = []
    queued = {}

    def load_model(**options):
        assert json.loads(redis.get(STATUS_KEY))["state"] == "loading"
        assert queue.count == len(cases)
        started = perf_counter()
        runner = real_runner(**options)
        loads.append(perf_counter() - started)
        return runner

    def induce_real_oom(self, image, mode, quality, seed, *args):
        if seed == 43:
            size = torch.cuda.get_device_properties(self.device).total_memory
            torch.empty(size, dtype=torch.uint8, device=self.device)
            pytest.fail("CUDA allocation above the configured memory cap succeeded")
        return real_generate(self, image, mode, quality, seed, *args)

    def observe_save_meta(job):
        started = perf_counter()
        save_meta(job)
        write_times[job.id].append((started, perf_counter()))
        progress[job.id].append(job.meta["pocketverse"].copy())

    def run_burst(instance):
        return work(instance, burst=True, logging_level="INFO")

    real_runner = worker.IdolRunner
    real_generate = real_runner._generate
    save_meta = Job.save_meta
    work = worker.GPUWorker.work
    owner_id = auth_admin(settings, "POST", body={
        "email": f"p4-gpu-{uuid4().hex}@example.test", "password": uuid4().hex, "email_confirm": True,
    })["id"]
    upload_keys = []
    try:
        patch.setattr(worker, "IdolRunner", load_model)
        patch.setattr(real_runner, "_generate", induce_real_oom)
        patch.setattr(Job, "save_meta", observe_save_meta)
        patch.setattr(worker.GPUWorker, "work", run_burst)
        patch.setenv("HF_HUB_CACHE", str(phase1 / "hub"))
        patch.setenv("TORCHINDUCTOR_CACHE_DIR", str(directory.parent / "i"))
        patch.setenv("TRITON_CACHE_DIR", str(directory.parent / "t"))
        for tag, image, mode, quality, seed, timeout in cases:
            job_id = str(uuid4())
            key = f"{owner_id}/{job_id}/original.png"
            upload_keys.append(key)
            storage.upload("uploads", key, phase1 / "inputs" / f"{image}.png", "image/png")
            request = {
                "schemaVersion": 2, "jobId": job_id, "ownerId": owner_id, "inputExt": "png",
                "mode": mode, "quality": quality, "seed": seed, "name": image,
            }
            queued[tag] = queue.enqueue(
                "gpu_worker.jobs.generate", kwargs=request, job_id=job_id, job_timeout=timeout,
                result_ttl=604800, failure_ttl=604800,
            )
        code = worker.run(settings)
        yield collect_results(directory, settings, redis, queued, owner_id, storage, loads, write_times, progress, code)
    finally:
        # Find everything under the unique test owner, including unpublished objects.
        with psycopg.connect(settings.db_url) as connection:
            asset_ids = connection.execute("SELECT id FROM app.assets WHERE owner_id = %s", (owner_id,)).fetchall()
            object_keys = connection.execute(
                "SELECT name FROM storage.objects WHERE bucket_id = 'assets' AND name LIKE %s", (f"{owner_id}/%",),
            ).fetchall()
        for (asset_id,) in asset_ids:
            assets.delete(owner_id, str(asset_id))
        if object_keys:
            storage.remove("assets", [key for (key,) in object_keys])
        if upload_keys:
            storage.remove("uploads", upload_keys)
        auth_admin(settings, "DELETE", f"/{owner_id}")
        for job in queued.values():
            job.delete()
        redis.close()


def collect_results(directory, settings, redis, queued, owner_id, storage, loads, write_times, progress, code):
    raw = {
        "device": subprocess.check_output(["nvidia-smi", "--query-gpu=name,driver_version,memory.total",
                                           "--format=csv,noheader"], text=True).strip(),
        "redisVersion": redis.info("server")["redis_version"],
        "modelLoadSeconds": loads,
        "settings": {"optimize": settings.optimize, "lowVram": settings.low_vram,
                     "memoryFraction": settings.memory_fraction, "releaseCudaCache": settings.release_cuda_cache},
        "workerExitCode": code,
        "runs": {},
    }
    with psycopg.connect(settings.db_url) as connection:
        rows = connection.execute(
            """SELECT id, owner_id, name, quality, gaussian_count, file_size_bytes, created_at, metadata
            FROM app.assets WHERE owner_id = %s""", (owner_id,),
        ).fetchall()
        object_keys = connection.execute(
            "SELECT name FROM storage.objects WHERE bucket_id = 'assets' AND name LIKE %s ORDER BY name",
            (f"{owner_id}/%",),
        ).fetchall()
        raw["uploadsAfterJobs"] = [name for (name,) in connection.execute(
            "SELECT name FROM storage.objects WHERE bucket_id = 'uploads' AND name LIKE %s ORDER BY name",
            (f"{owner_id}/%",),
        )]
    raw["rows"] = {
        str(asset_id): {"ownerId": str(owner), "name": name, "quality": quality,
                        "gaussianCount": count, "fileSizeBytes": size, "createdAt": created.isoformat(),
                        "metadata": metadata}
        for asset_id, owner, name, quality, count, size, created, metadata in rows
    }
    raw["objectKeys"] = [key for (key,) in object_keys]
    raw["staging"] = [path.name for path in (directory / "gpu-staging").iterdir()]
    for tag, queued_job in queued.items():
        job = Job.fetch(queued_job.id, connection=redis, serializer=JSONSerializer)
        result = job.return_value() if job.is_finished else None
        latest = job.latest_result() if job.is_failed else None
        writes = write_times[job.id]
        files = directory / "downloaded" / result["assetId"] if result else None
        if files is not None:
            files.mkdir(parents=True)
            for name in jobs.CONTENT_TYPES:
                (files / name).write_bytes(storage.download("assets", f"{owner_id}/{result['assetId']}/{name}"))
        metadata = json.loads((files / "meta.json").read_text(encoding="utf-8")) if files else None
        raw["runs"][tag] = {
            "jobId": job.id, "workerName": job.worker_name, "request": job.kwargs,
            "status": job.get_status().value, "result": result, "metadata": metadata,
            "jobSeconds": (job.ended_at - job.started_at).total_seconds() if job.ended_at and job.started_at else None,
            "progress": progress[job.id],
            "secondsFromPreviousWriteEnd": [right[0] - left[1] for left, right in zip(writes, writes[1:])],
            "excInfo": latest.exc_string if latest else None,
        }
    (directory / "measurements.json").write_text(json.dumps(raw, indent=2) + "\n", encoding="utf-8")
    assert code == 0 and not redis.exists(STATUS_KEY)
    return raw, directory / "downloaded"


def test_backend_enqueue_publishes_five_files(gpu_run):
    raw, assets = gpu_run
    assert raw["uploadsAfterJobs"] == []
    for tag in ("cold", "warm1", "warm2", "warm3", "after_oom", "after_timeout"):
        run = raw["runs"][tag]
        assert run["status"] == "finished", run["excInfo"]
        asset = assets / run["result"]["assetId"]
        metadata = run["metadata"]
        assert set(p.name for p in asset.iterdir()) == {"model.ply", "preview.png", "thumb.webp", "camera.json", "meta.json"}
        owner_id = run["request"]["ownerId"]
        assert metadata["assetId"] == asset.name and metadata["ownerId"] == owner_id
        assert metadata["name"] == run["request"]["name"] and metadata["source"]["seed"] == run["request"]["seed"]
        row = raw["rows"][asset.name]
        assert row["metadata"] == metadata and row["ownerId"] == owner_id
        assert (row["name"], row["quality"], row["gaussianCount"], row["fileSizeBytes"]) == (
            metadata["name"], metadata["source"]["quality"], metadata["ply"]["gaussianCount"],
            metadata["ply"]["fileSizeBytes"],
        )
        assert datetime.fromisoformat(row["createdAt"]) == datetime.fromisoformat(metadata["createdAt"])
        assert sha256((asset / "model.ply").read_bytes()).hexdigest() == metadata["ply"]["sha256"]
        with Image.open(asset / "thumb.webp") as thumb:
            assert thumb.size == (256, 256) and thumb.format == "WEBP"
        validator("asset-metadata.schema.json").validate(metadata)
        camera = json.loads((asset / "camera.json").read_text(encoding="utf-8"))
        half = (camera["yaw"] - pi) / 2 if cos(camera["pitch"]) >= 0.25 else 0
        assert metadata["normalization"]["rotation"] == pytest.approx([cos(half), 0, -sin(half), 0])
        assert metadata["normalization"]["position"][1] == metadata["bounds"]["max"][1]
        assert metadata["normalization"]["scale"] == [1, 1, 1]
        assert min(run["secondsFromPreviousWriteEnd"]) >= 1
        assert sum(0.02 < entry["progress"] < 0.98 for entry in run["progress"]) > 1


def test_model_loaded_once(gpu_run):
    raw, _ = gpu_run
    assert len(raw["modelLoadSeconds"]) == 1
    assert len({run["workerName"] for run in raw["runs"].values()}) == 1
    assert raw["runs"]["warm1"]["status"] == "finished"


@pytest.mark.parametrize(("tag", "code", "exception"), [
    ("oom", "GPU_OOM", "GenerationError"),
    ("timeout", "JOB_TIMEOUT", "JobTimeoutException"),
])
def test_gpu_worker_recovers(gpu_run, tag, code, exception):
    raw, _ = gpu_run
    failed = raw["runs"][tag]
    assert failed["status"] == "failed"
    assert exception in failed["excInfo"]
    assert failed["progress"][-1]["error"]["code"] == code
    assert all(gap >= 1 for gap in failed["secondsFromPreviousWriteEnd"])
    assert raw["runs"][f"after_{tag}"]["status"] == "finished"
    assert failed["workerName"] == raw["runs"][f"after_{tag}"]["workerName"]
    assert not raw["staging"]
    expected = {record["result"]["assetId"]: record["request"]["ownerId"]
                for record in raw["runs"].values() if record["result"]}
    assert set(raw["rows"]) == set(expected) and len(expected) == 6
    assert set(raw["objectKeys"]) == {
        f"{owner_id}/{asset_id}/{name}" for asset_id, owner_id in expected.items() for name in jobs.CONTENT_TYPES
    }
