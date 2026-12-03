import json
import os
import subprocess
from collections import defaultdict
from dataclasses import replace
from hashlib import sha256
from math import cos, pi, sin
from shutil import copyfile
from time import perf_counter
from uuid import uuid4

import pytest
import torch
from PIL import Image
from redis import Redis
from rq import Queue
from rq.job import Job
from rq.serializers import JSONSerializer

from ai.scripts import gpu_lock
from gpu_worker import worker
from gpu_worker.contracts import validator
from gpu_worker.status import STATUS_KEY
from pocketverse_ai.config import phase_data_dir

pytestmark = pytest.mark.gpu


@pytest.fixture(scope="module")
def gpu_run():
    assert os.name == "nt" and torch.cuda.is_available(), "Requires Windows CUDA"
    phase1 = phase_data_dir()
    directory = phase1.parents[1] / "phase2" / "gpu" / f"run-{uuid4().hex[:8]}"
    directory.mkdir(parents=True)
    print(f"GPU evidence: {directory}", flush=True)
    url = os.getenv("POCKETVERSE_GPU_TEST_REDIS_URL", "redis://127.0.0.1:6379/15")
    settings = replace(worker.Settings.from_env(), data=directory, redis_url=url)
    redis = Redis.from_url(url)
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

    with pytest.MonkeyPatch.context() as patch:
        real_runner = worker.IdolRunner
        real_generate = real_runner._generate
        save_meta = Job.save_meta
        work = worker.GPUWorker.work
        patch.setattr(worker, "IdolRunner", load_model)
        patch.setattr(real_runner, "_generate", induce_real_oom)
        patch.setattr(Job, "save_meta", observe_save_meta)
        patch.setattr(worker.GPUWorker, "work", run_burst)
        patch.setattr(gpu_lock, "phase_data_dir", lambda: directory)
        patch.setenv("HF_HUB_CACHE", str(phase1 / "hub"))
        patch.setenv("TORCHINDUCTOR_CACHE_DIR", str(directory / "i"))
        patch.setenv("TRITON_CACHE_DIR", str(directory / "t"))
        with gpu_lock.gpu_measurement("worker"):
            for tag, image, mode, quality, seed, timeout in cases:
                job_id = str(uuid4())
                upload = directory / "storage" / "uploads" / "local" / job_id / "original.png"
                upload.parent.mkdir(parents=True)
                copyfile(phase1 / "inputs" / f"{image}.png", upload)
                request = {
                    "schemaVersion": 1, "jobId": job_id, "ownerId": "local", "inputPath": str(upload),
                    "mode": mode, "quality": quality, "seed": seed, "name": image,
                }
                queued[tag] = queue.enqueue(
                    "gpu_worker.jobs.generate", kwargs=request, job_id=job_id, job_timeout=timeout,
                    result_ttl=604800, failure_ttl=604800,
                )
            code = worker.run(settings)

    assets = directory / "storage" / "assets" / "local"
    raw = {
        "device": subprocess.check_output(["nvidia-smi", "--query-gpu=name,driver_version,memory.total",
                                           "--format=csv,noheader"], text=True).strip(),
        "redisVersion": redis.info("server")["redis_version"],
        "modelLoadSeconds": loads,
        "settings": {"optimize": settings.optimize, "lowVram": settings.low_vram,
                     "memoryFraction": settings.memory_fraction},
        "workerExitCode": code,
        "runs": {},
    }
    for tag, queued_job in queued.items():
        job = Job.fetch(queued_job.id, connection=redis, serializer=JSONSerializer)
        result = job.return_value() if job.is_finished else None
        latest = job.latest_result() if job.is_failed else None
        writes = write_times[job.id]
        metadata = json.loads((assets / result["assetId"] / "meta.json").read_text(encoding="utf-8")) if result else None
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
    yield raw, assets
    redis.close()


def test_backend_enqueue_publishes_five_files(gpu_run):
    raw, assets = gpu_run
    for tag in ("cold", "warm1", "warm2", "warm3", "after_oom", "after_timeout"):
        run = raw["runs"][tag]
        assert run["status"] == "finished", run["excInfo"]
        asset = assets / run["result"]["assetId"]
        metadata = run["metadata"]
        assert set(p.name for p in asset.iterdir()) == {"model.ply", "preview.png", "thumb.webp", "camera.json", "meta.json"}
        assert metadata["assetId"] == asset.name and metadata["ownerId"] is None
        assert metadata["name"] == run["request"]["name"] and metadata["source"]["seed"] == run["request"]["seed"]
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
    raw, assets = gpu_run
    failed = raw["runs"][tag]
    assert failed["status"] == "failed"
    assert exception in failed["excInfo"]
    assert failed["progress"][-1]["error"]["code"] == code
    assert all(gap >= 1 for gap in failed["secondsFromPreviousWriteEnd"])
    assert raw["runs"][f"after_{tag}"]["status"] == "finished"
    assert not list((assets / ".staging").iterdir())
    assert len([path for path in assets.iterdir() if not path.name.startswith(".")]) == 6
