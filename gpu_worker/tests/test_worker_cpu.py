import json
import signal
from hashlib import sha256
from pathlib import Path
from time import monotonic, sleep
from types import SimpleNamespace
from uuid import uuid4

import pytest
import torch
from fakeredis import FakeRedis
from PIL import Image
from rq import Queue
from rq.job import Job
from rq.serializers import JSONSerializer
from rq.timeouts import JobTimeoutException

from gpu_worker import jobs, status, worker
from gpu_worker.contracts import validator
from pocketverse_ai import GenerationError
from pocketverse_ai.metadata import write_metadata
from pocketverse_ai.ply import PlyInfo
from pocketverse_ai.validation import validate_image


class FakeRunner:
    def __init__(self, advance, *, error=None, invalid_metadata=False):
        self.advance = advance
        self.error = error
        self.invalid_metadata = invalid_metadata

    def generate(self, image, mode, quality, seed, *, on_progress, on_sampling_step, out_dir):
        on_progress("preprocessing", 0.0)
        validate_image(image)
        ply = out_dir / "fixture.ply"
        ply.write_bytes(b"test-only fake PLY")
        assert not (out_dir.parents[1] / out_dir.name).exists()
        if self.error:
            raise self.error
        for stage, fraction in (("encoding", 0.2), ("sampling", 0.4), ("decoding", 0.6), ("saving", 0.8)):
            self.advance(1)
            on_progress(stage, fraction)
            if stage == "sampling":
                for step in range(1, 5):
                    self.advance(0.5)
                    on_sampling_step(step, 4)
        preview = out_dir / "fixture_input.png"
        Image.new("RGBA", (512, 256), (255, 0, 0, 255)).save(preview)
        camera = out_dir / "fixture_camera.json"
        camera_data = {"yaw": 0.5, "pitch": 0.25}
        camera.write_text(json.dumps(camera_data), encoding="utf-8")
        path = out_dir / "meta.json"
        info = PlyInfo(32768, (), 0, (-1, -1, -1), (1, 1, 1), ply.stat().st_size,
                       sha256(ply.read_bytes()).hexdigest())
        metadata = write_metadata(path, name="fixture", mode=mode, quality=quality, seed=seed, steps=4,
                                  files={"ply": ply.name}, ply=info, metrics={}, camera=camera_data)
        if self.invalid_metadata:
            del metadata["normalization"]
        on_progress("saving", 1.0)
        return SimpleNamespace(ply_path=ply, preview_path=preview, camera_path=camera, metadata_path=path,
                               metadata=metadata)


@pytest.fixture
def fixture_job(monkeypatch, tmp_path):
    redis = FakeRedis()
    queue = Queue(worker.QUEUE_NAME, connection=redis, serializer=JSONSerializer)
    lease = status.WorkerStatus(redis, 0.78, True, False)
    updates = []
    now = 0.0
    request = {
        "schemaVersion": 1, "jobId": str(uuid4()), "ownerId": "local", "inputPath": str(tmp_path / "original.png"),
        "mode": "synthetic", "quality": "medium", "seed": 17, "name": "테스트",
    }
    Image.new("RGB", (256, 256)).save(request["inputPath"])

    def advance(seconds):
        nonlocal now
        now += seconds

    def observe_meta(job):
        save_meta(job)
        saved = Job.fetch(job.id, connection=redis, serializer=JSONSerializer).meta["pocketverse"]
        validator(jobs.SCHEMA, "progress").validate(saved)
        active = json.loads(redis.get(status.STATUS_KEY))
        assert active["state"] == "busy" and active["currentJobId"] == job.id
        updates.append((now, saved))

    def enqueue(request_override=None):
        queued = queue.enqueue("gpu_worker.jobs.generate", kwargs={**request, **(request_override or {})},
                               job_id=request["jobId"], job_timeout=900, result_ttl=604800, failure_ttl=604800)
        sigint = signal.getsignal(signal.SIGINT)
        sigterm = signal.getsignal(signal.SIGTERM)
        assert lease.start()
        try:
            lease.update(state="ready", modelLoaded=True)
            worker.GPUWorker(queue, redis, lease).work(burst=True)
            ready = json.loads(redis.get(status.STATUS_KEY))
            assert ready["state"] == "ready" and ready["currentJobId"] is None
        finally:
            signal.signal(signal.SIGINT, sigint)
            signal.signal(signal.SIGTERM, sigterm)
            lease.close()
        queued.refresh()
        return queued

    save_meta = Job.save_meta
    monkeypatch.setattr(Job, "save_meta", observe_meta)
    monkeypatch.setattr(jobs, "perf_counter", lambda: now)
    monkeypatch.setattr(jobs, "sleep", advance)
    monkeypatch.setattr(jobs, "runtime", (FakeRunner(advance), tmp_path))
    return SimpleNamespace(enqueue=enqueue, updates=updates, request=request, advance=advance,
                           assets=tmp_path / "storage" / "assets" / "local")


def test_atomic_publish_and_progress(fixture_job):
    fixture = fixture_job
    job = fixture.enqueue()
    assert job.is_finished, job.exc_info
    asset = fixture.assets / job.return_value()["assetId"]
    assert set(path.name for path in asset.iterdir()) == {*jobs.ASSET_FILES.values(), "meta.json"}
    assert not list((fixture.assets / ".staging").iterdir())
    metadata = json.loads((asset / "meta.json").read_text(encoding="utf-8"))
    validator("asset-metadata.schema.json").validate(metadata)
    assert metadata["assetId"] == asset.name and metadata["ownerId"] is None
    assert metadata["files"] == jobs.ASSET_FILES
    assert metadata["name"] == fixture.request["name"] and metadata["source"]["seed"] == fixture.request["seed"]
    assert (asset / "model.ply").read_bytes() == b"test-only fake PLY"
    with Image.open(asset / "thumb.webp") as thumb:
        assert thumb.size == (256, 256) and thumb.format == "WEBP"
    times, progress = zip(*fixture.updates, strict=True)
    assert list(dict.fromkeys(item["stage"] for item in progress)) == list(jobs.STAGE_PROGRESS)
    assert all(right - left >= 1 for left, right in zip(times, times[1:]))
    fractions = [item["progress"] for item in progress]
    assert fractions == sorted(fractions) and fractions.count(1.0) == 1
    assert [item["progress"] for item in progress if item["stage"] == "sampling"] == pytest.approx([0.02, 0.5, 0.98])
    assert progress[-1]["assetId"] == asset.name


def test_progress_waits_one_second_after_redis_write(monkeypatch):
    now = 0.0

    def advance(seconds):
        nonlocal now
        now += seconds

    monkeypatch.setattr(jobs, "perf_counter", lambda: now)
    monkeypatch.setattr(jobs, "sleep", advance)
    job = SimpleNamespace(meta={}, save_meta=lambda: advance(0.25))
    progress = jobs.Progress(job)
    progress.report("preprocessing", 0.0)
    advance(0.75)
    progress.report("encoding", 0.01)
    assert job.meta["pocketverse"]["stage"] == "preprocessing"
    progress.wait_to_write()
    assert now == 1.25


@pytest.mark.parametrize("override", [
    {"inputPath": "relative.png"}, {"jobId": "invalid"}, {"seed": -1}, {"quality": "invalid"},
    {"ownerId": "other"}, {"unknownField": 1},
])
def test_invalid_request(fixture_job, override):
    job = fixture_job.enqueue(override)
    assert job.is_failed and job.meta["pocketverse"]["error"]["code"] == "INPUT_INVALID"
    assert not fixture_job.assets.exists()


def test_unreadable_input(fixture_job):
    Path(fixture_job.request["inputPath"]).unlink()
    job = fixture_job.enqueue()
    assert job.is_failed and job.meta["pocketverse"]["error"]["code"] == "INPUT_INVALID"
    assert list(fixture_job.assets.iterdir()) == [fixture_job.assets / ".staging"]
    assert not list((fixture_job.assets / ".staging").iterdir())


@pytest.mark.parametrize(("error", "code"), [
    (GenerationError("MODEL_UNAVAILABLE", "fixture model error"), "MODEL_UNAVAILABLE"),
    (torch.cuda.OutOfMemoryError("fixture CUDA error"), "GPU_OOM"),
    (JobTimeoutException("fixture timeout"), "JOB_TIMEOUT"),
    (RuntimeError("fixture failure"), "INTERNAL"),
    (None, "INTERNAL"),
])
def test_failed_job_removes_staging(monkeypatch, tmp_path, fixture_job, error, code):
    runner = FakeRunner(fixture_job.advance, error=error, invalid_metadata=error is None)
    monkeypatch.setattr(jobs, "runtime", (runner, tmp_path))
    job = fixture_job.enqueue()
    assert job.is_failed and job.meta["pocketverse"]["error"]["code"] == code
    assert list(fixture_job.assets.iterdir()) == [fixture_job.assets / ".staging"]
    assert not list((fixture_job.assets / ".staging").iterdir())


def test_rolls_back_asset_if_terminal_status_write_fails(monkeypatch, fixture_job):
    save_meta = Job.save_meta

    def fail_success_write(job):
        if "assetId" in job.meta["pocketverse"]:
            assert (fixture_job.assets / job.meta["pocketverse"]["assetId"]).is_dir()
            raise OSError("fixture status write failure")
        save_meta(job)

    monkeypatch.setattr(Job, "save_meta", fail_success_write)
    job = fixture_job.enqueue()
    assert job.is_failed and job.meta["pocketverse"]["error"]["code"] == "INTERNAL"
    assert list(fixture_job.assets.iterdir()) == [fixture_job.assets / ".staging"]
    assert not list((fixture_job.assets / ".staging").iterdir())


def test_worker_status_and_single_instance(monkeypatch):
    redis = FakeRedis()
    monkeypatch.setattr(status, "HEARTBEAT_INTERVAL", 0.02)
    first = status.WorkerStatus(redis, 0.78, True, False)
    assert first.start()
    try:
        original = redis.get(status.STATUS_KEY)
        reading = json.loads(original)
        validator(jobs.SCHEMA, "workerStatus").validate(reading)
        assert reading["state"] == "loading"
        assert redis.ttl(status.STATUS_KEY) > 25
        monkeypatch.setattr(status, "getpid", lambda: reading["pid"] + 1)
        second = status.WorkerStatus(redis, 0.78, True, False)
        assert not second.start()
        first.update(state="ready", modelLoaded=True, device="fixture CUDA")
        job_id = str(uuid4())
        first.update(state="busy", currentJobId=job_id)
        before = json.loads(redis.get(status.STATUS_KEY))
        redis.expire(status.STATUS_KEY, 5)
        deadline = monotonic() + 1
        while redis.ttl(status.STATUS_KEY) < 25 and monotonic() < deadline:
            sleep(0.01)
        active = json.loads(redis.get(status.STATUS_KEY))
        validator(jobs.SCHEMA, "workerStatus").validate(active)
        assert redis.ttl(status.STATUS_KEY) > 25 and active["updatedAt"] > before["updatedAt"]
        assert active["state"] == "busy" and active["currentJobId"] == job_id and active["modelLoaded"]
    finally:
        first.close()
    assert not redis.exists(status.STATUS_KEY)


def test_worker_that_lost_its_lease_cannot_overwrite_new_owner():
    redis = FakeRedis()
    old = status.WorkerStatus(redis, 0.78, True, False)
    new = status.WorkerStatus(redis, 0.78, True, False)
    assert old.start()
    redis.delete(status.STATUS_KEY)
    assert new.start()
    try:
        new.update(state="ready", modelLoaded=True)
        with pytest.raises(RuntimeError, match="expired or changed owner"):
            old.update(state="busy")
        old.close()
        assert json.loads(redis.get(status.STATUS_KEY))["state"] == "ready"
    finally:
        new.close()


def test_load_failure_leaves_status_with_ttl(monkeypatch, tmp_path):
    redis = FakeRedis()
    monkeypatch.setattr(worker.Redis, "from_url", lambda *_args, **_options: redis)
    monkeypatch.setattr(torch.cuda, "set_per_process_memory_fraction", lambda _: None)
    monkeypatch.setenv("HF_HUB_OFFLINE", "1")
    monkeypatch.setenv("HF_HUB_CACHE", str(tmp_path))

    def fail(**_options):
        raise GenerationError("MODEL_UNAVAILABLE", "fixture missing model")

    monkeypatch.setattr(worker, "IdolRunner", fail)
    settings = worker.Settings(tmp_path, "redis://fake", 0.78, True, False)
    assert worker.run(settings) == 1
    state = json.loads(redis.get(status.STATUS_KEY))
    validator(jobs.SCHEMA, "workerStatus").validate(state)
    assert state["state"] == "error" and not state["modelLoaded"]
    assert state["error"]["code"] == "MODEL_UNAVAILABLE"
    assert 25 < redis.ttl(status.STATUS_KEY) <= 30
