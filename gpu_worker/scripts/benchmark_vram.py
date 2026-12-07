"""Compare idle VRAM with real Idol jobs and explicitly fake persistence."""

import json
import os
import subprocess
import sys
from pathlib import Path
from time import perf_counter, sleep
from uuid import uuid4

import torch
from fakeredis import FakeRedis
from rq import Queue
from rq.job import Job
from rq.serializers import JSONSerializer

from ai.scripts import gpu_lock
from gpu_worker import jobs, worker
from gpu_worker.status import WorkerStatus
from pocketverse_ai.config import phase_data_dir


class FakeBenchmarkPersistence:
    def __init__(self, image: bytes):
        self.image = image
        self.metadata = None

    def download(self, bucket, key):
        return self.image

    def upload(self, bucket, key, path, content_type):
        assert path.is_file()

    def remove(self, bucket, keys):
        pass

    def insert(self, metadata):
        self.metadata = metadata

    def delete(self, owner_id, asset_id):
        self.metadata = None


def dedicated_mib():
    return int(subprocess.check_output(
        ["nvidia-smi", "--id=0", "--query-gpu=memory.used", "--format=csv,noheader,nounits"], text=True,
    ).strip())


def measure(directory: Path, release: bool):
    memory_fraction = 0.78
    raw = {"pid": os.getpid(), "releaseCudaCache": release, "persistence": "fake",
           "baselineMiB": dedicated_mib(), "jobs": []}
    report = directory / f"release-{int(release)}.json"
    redis = FakeRedis()
    queue = Queue(worker.QUEUE_NAME, connection=redis, serializer=JSONSerializer)
    status = WorkerStatus(redis, memory_fraction, True, False)
    assert status.start()
    try:
        torch.cuda.set_per_process_memory_fraction(memory_fraction)
        started = perf_counter()
        runner = worker.IdolRunner(optimize=True, low_vram=False)
        raw["modelLoadSeconds"] = perf_counter() - started
        raw["loadedMiB"] = dedicated_mib()
        fake = FakeBenchmarkPersistence((phase_data_dir() / "inputs" / "fig-explorer.png").read_bytes())
        jobs.runtime = jobs.Runtime(runner, directory, fake, fake, release, status)
        status.update(state="ready", modelLoaded=True)
        owner_id = str(uuid4())

        def enqueue():
            job_id = str(uuid4())
            request = {"schemaVersion": 2, "jobId": job_id, "ownerId": owner_id, "inputExt": "png",
                       "mode": "synthetic", "quality": "medium", "seed": 42, "name": "fig-explorer"}
            queue.enqueue("gpu_worker.jobs.generate", kwargs=request, job_id=job_id, job_timeout=900)

        class MeasuringWorker(worker.GPUWorker):
            def execute_job(self, queued, active_queue):
                super().execute_job(queued, active_queue)
                job = Job.fetch(queued.id, connection=redis, serializer=JSONSerializer)
                index = len(raw["jobs"]) + 1
                if not job.is_finished:
                    raise RuntimeError(f"Medium job {index} failed: {job.latest_result().exc_string}")
                assert status.state["state"] == "ready" and active_queue.count == 0
                idle = []
                for _ in range(3):
                    sleep(1)
                    idle.append(dedicated_mib())
                raw["jobs"].append({
                    "index": index, "jobSeconds": (job.ended_at - job.started_at).total_seconds(),
                    "idleDedicatedMiB": idle, "allocatedMiB": torch.cuda.memory_allocated() / 2**20,
                    "reservedMiB": torch.cuda.memory_reserved() / 2**20, "metrics": fake.metadata["metrics"],
                })
                report.write_text(json.dumps(raw, indent=2) + "\n", encoding="utf-8")
                print(f"release={release} job={index} idle MiB={idle}", flush=True)
                if index < 4:
                    enqueue()

        enqueue()
        MeasuringWorker(queue, redis, status).work(burst=True)
        assert len(raw["jobs"]) == 4
    finally:
        jobs.runtime = None
        status.close()
        redis.close()


def main():
    if len(sys.argv) == 3:
        measure(Path(sys.argv[1]), sys.argv[2] == "1")
        return
    phase1 = phase_data_dir()
    root = phase1.parents[1] / "phase4" / "gpu"
    directory = root / f"vram-{uuid4().hex[:8]}"
    directory.mkdir(parents=True)
    print(f"VRAM evidence: {directory}", flush=True)
    gpu_lock.phase_data_dir = lambda: directory
    env = dict(os.environ, HF_HUB_CACHE=str(phase1 / "hub"), HF_HUB_OFFLINE="1",
               TORCHINDUCTOR_CACHE_DIR=str(root / "i"), TRITON_CACHE_DIR=str(root / "t"))
    with gpu_lock.gpu_measurement("vram"):
        for release in ("0", "1"):
            with (directory / f"release-{release}.log").open("w", encoding="utf-8") as log:
                subprocess.run([sys.executable, __file__, str(directory), release], env=env,
                               stdout=log, stderr=subprocess.STDOUT, check=True)


if __name__ == "__main__":
    main()
