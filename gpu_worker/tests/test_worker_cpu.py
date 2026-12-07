import json
import signal
from hashlib import sha256
from io import BytesIO
from time import monotonic, sleep
from types import SimpleNamespace
from uuid import uuid4

import pytest
import torch
from fakeredis import FakeRedis
from PIL import Image
from rq import Queue
from rq.executions import Execution
from rq.job import Job, JobStatus
from rq.serializers import JSONSerializer
from rq.timeouts import JobTimeoutException

from gpu_worker import jobs, status, worker
from gpu_worker.contracts import timestamp, validator
from gpu_worker.persistence import AssetWriteError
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


class FakePersistence:
    def __init__(self, upload_key, input_bytes):
        self.objects = {("uploads", upload_key): input_bytes}
        self.rows = {}
        self.events = []
        self.fail_upload = None
        self.fail_insert = None
        self.lose_commit_response = False

    def download(self, bucket, key):
        self.events.append(("download", bucket, key))
        try:
            return self.objects[bucket, key]
        except KeyError:
            raise GenerationError("INPUT_INVALID", "Fixture upload is missing.") from None

    def upload(self, bucket, key, path, content_type):
        self.events.append(("upload", bucket, key))
        self.objects[bucket, key] = path.read_bytes()
        if path.name == self.fail_upload:
            raise RuntimeError("fixture upload response lost")

    def remove(self, bucket, keys):
        self.events.append(("remove", bucket, *keys))
        for key in keys:
            self.objects.pop((bucket, key), None)

    def insert(self, metadata):
        self.events.append(("insert",))
        if self.fail_insert:
            raise self.fail_insert
        files = self.files(metadata["ownerId"], metadata["assetId"])
        assert set(files) == {*jobs.ASSET_FILES.values(), "meta.json"}
        assert json.loads(files["meta.json"]) == metadata
        self.rows[metadata["assetId"]] = metadata
        if self.lose_commit_response:
            raise AssetWriteError("fixture commit response lost", may_have_committed=True)

    def delete(self, owner_id, asset_id):
        self.events.append(("delete", owner_id, asset_id))
        self.rows.pop(asset_id, None)

    def files(self, owner_id, asset_id):
        prefix = f"{owner_id}/{asset_id}/"
        return {key.removeprefix(prefix): value for (bucket, key), value in self.objects.items()
                if bucket == "assets" and key.startswith(prefix)}


@pytest.fixture
def fixture_job(monkeypatch, tmp_path):
    redis = FakeRedis()
    queue = Queue(worker.QUEUE_NAME, connection=redis, serializer=JSONSerializer)
    lease = status.WorkerStatus(redis, 0.78, True, False)
    updates = []
    now = 0.0
    request = {
        "schemaVersion": 2, "jobId": str(uuid4()), "ownerId": str(uuid4()), "inputExt": "png",
        "mode": "synthetic", "quality": "medium", "seed": 17, "name": "테스트",
    }
    image = BytesIO()
    Image.new("RGB", (256, 256)).save(image, format="PNG")
    upload_key = f"{request['ownerId']}/{request['jobId']}/original.png"
    persistence = FakePersistence(upload_key, image.getvalue())

    def advance(seconds):
        nonlocal now
        now += seconds

    def observe_meta(job):
        save_meta(job)
        saved = Job.fetch(job.id, connection=redis, serializer=JSONSerializer).meta["pocketverse"]
        validator(jobs.SCHEMA, "progress").validate(saved)
        if not lease.lost.is_set():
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
            if not lease.lost.is_set():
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
    monkeypatch.setattr(jobs, "runtime", jobs.Runtime(FakeRunner(advance), tmp_path, persistence, persistence, False, lease))
    return SimpleNamespace(enqueue=enqueue, updates=updates, request=request, advance=advance,
                           persistence=persistence, staging=tmp_path / "gpu-staging", upload_key=upload_key,
                           redis=redis, lease=lease, queue=queue)


def test_atomic_publish_and_progress(fixture_job):
    fixture = fixture_job
    job = fixture.enqueue()
    assert job.is_finished, job.exc_info
    asset_id = job.return_value()["assetId"]
    owner_id = fixture.request["ownerId"]
    files = fixture.persistence.files(owner_id, asset_id)
    assert set(files) == {*jobs.ASSET_FILES.values(), "meta.json"}
    assert not list(fixture.staging.iterdir())
    metadata = json.loads(files["meta.json"])
    validator("asset-metadata.schema.json").validate(metadata)
    assert metadata["assetId"] == asset_id and metadata["ownerId"] == owner_id
    assert fixture.persistence.rows == {asset_id: metadata}
    assert fixture.persistence.events == [
        ("download", "uploads", fixture.upload_key),
        *(("upload", "assets", f"{owner_id}/{asset_id}/{filename}") for filename in jobs.CONTENT_TYPES),
        ("insert",),
        ("remove", "uploads", fixture.upload_key),
    ]
    assert metadata["files"] == jobs.ASSET_FILES
    assert metadata["name"] == fixture.request["name"] and metadata["source"]["seed"] == fixture.request["seed"]
    assert files["model.ply"] == b"test-only fake PLY"
    with Image.open(BytesIO(files["thumb.webp"])) as thumb:
        assert thumb.size == (256, 256) and thumb.format == "WEBP"
    times, progress = zip(*fixture.updates, strict=True)
    assert list(dict.fromkeys(item["stage"] for item in progress)) == list(jobs.STAGE_PROGRESS)
    assert all(right - left >= 1 for left, right in zip(times, times[1:]))
    fractions = [item["progress"] for item in progress]
    assert fractions == sorted(fractions) and fractions.count(1.0) == 1
    assert [item["progress"] for item in progress if item["stage"] == "sampling"] == pytest.approx([0.02, 0.5, 0.98])
    assert progress[-1]["assetId"] == asset_id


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
    {"inputPath": "relative.png"}, {"jobId": "invalid"}, {"jobId": str(uuid4())}, {"schemaVersion": 1},
    {"seed": -1}, {"quality": "invalid"}, {"ownerId": "other"}, {"inputExt": "../original.png"},
    {"inputExt": "jpeg"}, {"unknownField": 1},
])
def test_invalid_request(fixture_job, override):
    job = fixture_job.enqueue(override)
    assert job.is_failed and job.meta["pocketverse"]["error"]["code"] == "INPUT_INVALID"
    assert not fixture_job.staging.exists()
    assert not fixture_job.persistence.events


@pytest.mark.parametrize("extension", ["png", "jpg"])
def test_upload_key(fixture_job, extension):
    request = {**fixture_job.request, "inputExt": extension}
    assert jobs.validate_input(request, request["jobId"]) == (
        f"{request['ownerId']}/{request['jobId']}/original.{extension}"
    )


def test_unreadable_input(fixture_job):
    del fixture_job.persistence.objects["uploads", fixture_job.upload_key]
    job = fixture_job.enqueue()
    assert job.is_failed and job.meta["pocketverse"]["error"]["code"] == "INPUT_INVALID"
    assert not list(fixture_job.staging.iterdir())
    assert fixture_job.persistence.events[-1] == ("remove", "uploads", fixture_job.upload_key)


@pytest.mark.parametrize(("error", "code"), [
    (GenerationError("MODEL_UNAVAILABLE", "fixture model error"), "MODEL_UNAVAILABLE"),
    (torch.cuda.OutOfMemoryError("fixture CUDA error"), "GPU_OOM"),
    (JobTimeoutException("fixture timeout"), "JOB_TIMEOUT"),
    (RuntimeError("fixture failure"), "INTERNAL"),
    (None, "INTERNAL"),
])
def test_failed_job_removes_staging(monkeypatch, tmp_path, fixture_job, error, code):
    runner = FakeRunner(fixture_job.advance, error=error, invalid_metadata=error is None)
    fake = fixture_job.persistence
    monkeypatch.setattr(jobs, "runtime", jobs.Runtime(runner, tmp_path, fake, fake, False, fixture_job.lease))
    job = fixture_job.enqueue()
    assert job.is_failed and job.meta["pocketverse"]["error"]["code"] == code
    assert not list(fixture_job.staging.iterdir())
    assert not fake.objects and not fake.rows
    assert fake.events[-1] == ("remove", "uploads", fixture_job.upload_key)


@pytest.mark.parametrize("failure", ["upload", "insert", "commit"])
def test_failed_publication_removes_objects_and_row(fixture_job, failure):
    fake = fixture_job.persistence
    if failure == "upload":
        fake.fail_upload = "thumb.webp"
    elif failure == "insert":
        fake.fail_insert = AssetWriteError("fixture insertion rejected")
    else:
        fake.lose_commit_response = True
    job = fixture_job.enqueue()
    assert job.is_failed and job.meta["pocketverse"]["error"]["code"] == "INTERNAL"
    assert not list(fixture_job.staging.iterdir())
    assert not fake.objects and not fake.rows
    assert sum(event[0] == "upload" for event in fake.events) == (3 if failure == "upload" else 5)
    assert [event[0] for event in fake.events if event[0] in {"insert", "delete", "remove"}] == {
        "upload": ["remove", "remove"], "insert": ["insert", "remove", "remove"],
        "commit": ["insert", "delete", "remove", "remove"],
    }[failure]


def test_rolls_back_asset_if_terminal_status_write_fails(monkeypatch, fixture_job):
    save_meta = Job.save_meta

    def fail_success_write(job):
        if "assetId" in job.meta["pocketverse"]:
            assert job.meta["pocketverse"]["assetId"] in fixture_job.persistence.rows
            assert not list(fixture_job.staging.iterdir())
            raise OSError("fixture status write failure")
        save_meta(job)

    monkeypatch.setattr(Job, "save_meta", fail_success_write)
    job = fixture_job.enqueue()
    assert job.is_failed and job.meta["pocketverse"]["error"]["code"] == "INTERNAL"
    assert not fixture_job.persistence.rows
    assert not fixture_job.persistence.objects
    assert [event[0] for event in fixture_job.persistence.events[-2:]] == ["delete", "remove"]


def test_worker_failure_logs_exclude_credentials(fixture_job, monkeypatch, caplog):
    key = "fixture-private-key"
    dsn = "postgresql://fixture:fixture-password@127.0.0.1/fixture"
    fake = fixture_job.persistence
    fake.fail_insert = RuntimeError(f"{key} {dsn}")

    def fail_rollback(owner_id, asset_id):
        raise RuntimeError(f"{key} {dsn}")

    monkeypatch.setattr(fake, "delete", fail_rollback)
    caplog.set_level("INFO")
    job = fixture_job.enqueue({"name": key})
    assert job.is_failed and job.meta["pocketverse"]["error"]["code"] == "INTERNAL"
    diagnostic = f"{caplog.text}\n{job.meta}\n{job.latest_result().exc_string}"
    assert "Could not roll back asset" in diagnostic
    assert key not in diagnostic and dsn not in diagnostic


@pytest.mark.parametrize(("value", "enabled"), [(None, True), ("0", False)])
def test_release_cuda_cache_default_and_opt_out(monkeypatch, value, enabled):
    name = "POCKETVERSE_GPU_RELEASE_CUDA_CACHE"
    if value is None:
        monkeypatch.delenv(name, raising=False)
    else:
        monkeypatch.setenv(name, value)
    monkeypatch.setenv("POCKETVERSE_SUPABASE_URL", "http://127.0.0.1:54321")
    monkeypatch.setenv("POCKETVERSE_SUPABASE_SERVICE_ROLE_KEY", "fixture-key")
    monkeypatch.setenv("POCKETVERSE_SUPABASE_DB_URL", "fixture-db-url")
    assert worker.Settings.from_env().release_cuda_cache is enabled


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


@pytest.mark.parametrize("invalid_image", [False, True])
@pytest.mark.parametrize("delete_error", [RuntimeError, JobTimeoutException])
def test_original_delete_failure_keeps_result(monkeypatch, fixture_job, caplog, invalid_image, delete_error):
    fixture = fixture_job
    if invalid_image:
        fixture.persistence.objects["uploads", fixture.upload_key] = b"fixture invalid image"

    def fail_remove(bucket, keys):
        assert (bucket, keys) == ("uploads", [fixture.upload_key])
        raise delete_error(f"fixture private detail: {fixture.upload_key}")

    monkeypatch.setattr(fixture.persistence, "remove", fail_remove)
    job = fixture.enqueue()
    if invalid_image:
        assert job.is_failed and job.meta["pocketverse"]["error"]["code"] == "INPUT_INVALID"
    else:
        assert job.is_finished and job.return_value()["assetId"] in fixture.persistence.rows
    assert ("uploads", fixture.upload_key) in fixture.persistence.objects
    assert f"job {job.id} in uploads" in caplog.text
    assert fixture.upload_key not in caplog.text and "fixture private detail" not in caplog.text


@pytest.mark.parametrize("invalid_image", [False, True])
def test_worker_status_orders_rq_transitions(monkeypatch, fixture_job, invalid_image):
    fixture = fixture_job
    prepared = Job.prepare_for_execution
    update = fixture.lease.update
    events = []
    if invalid_image:
        fixture.persistence.objects["uploads", fixture.upload_key] = b"fixture invalid image"

    def observe_prepare(job, worker_name, pipeline):
        events.append("started")
        state = json.loads(fixture.redis.get(status.STATUS_KEY))
        assert state["state"] == "busy" and state["currentJobId"] == job.id
        assert job.get_status() == JobStatus.QUEUED
        prepared(job, worker_name, pipeline)

    def observe_update(**fields):
        if fields.get("state") == "ready":
            state = json.loads(fixture.redis.get(status.STATUS_KEY))
            if state["state"] == "busy":
                events.append("ready")
                persisted = fixture.queue.fetch_job(fixture.request["jobId"])
                assert persisted.get_status() == (JobStatus.FAILED if invalid_image else JobStatus.FINISHED)
        update(**fields)

    monkeypatch.setattr(Job, "prepare_for_execution", observe_prepare)
    monkeypatch.setattr(fixture.lease, "update", observe_update)
    fixture.enqueue()
    assert events == ["started", "ready"]
    assert fixture.persistence.events[-1] == ("remove", "uploads", fixture.upload_key)


@pytest.mark.parametrize("execution_ttl", [900, 0])
def test_restart_recovers_started_job_and_staging(fixture_job, execution_ttl):
    fixture = fixture_job
    queue = fixture.queue
    request = fixture.request
    job = queue.enqueue("gpu_worker.jobs.generate", kwargs=request, job_id=request["jobId"])
    waiting = queue.enqueue("gpu_worker.jobs.generate", kwargs={**request, "jobId": str(uuid4())})
    queue.remove(job)
    job.meta = {"pocketverse": {"stage": "sampling", "progress": 0.25, "updatedAt": timestamp()}}
    job.save()
    with fixture.redis.pipeline() as pipeline:
        execution = Execution.create(job, execution_ttl, pipeline=pipeline)
        job.prepare_for_execution("fixture-lost", pipeline)
        pipeline.execute()
    (fixture.staging / "fixture-leftover").mkdir(parents=True)
    (fixture.staging / "fixture-leftover" / "fixture.txt").touch()
    assert fixture.lease.start()
    try:
        worker.recover_started(queue, fixture.persistence, fixture.staging.parent, fixture.lease)
        worker.recover_started(queue, fixture.persistence, fixture.staging.parent, fixture.lease)
    finally:
        fixture.lease.close()
    job.refresh()
    assert job.is_failed
    assert job.meta["pocketverse"]["error"]["code"] == "WORKER_LOST"
    assert job.meta["pocketverse"]["stage"] == "sampling" and job.meta["pocketverse"]["progress"] == 0.25
    assert "WORKER_LOST" in job.latest_result().exc_string
    assert job.id in queue.failed_job_registry
    assert not queue.started_job_registry.get_job_ids(cleanup=False) and not fixture.redis.exists(execution.key)
    assert fixture.persistence.events == [("remove", "uploads", fixture.upload_key)]
    assert not list(fixture.staging.iterdir())
    assert queue.job_ids == [waiting.id] and waiting.is_queued


def test_lost_lease_blocks_publication_and_stops_worker(monkeypatch, fixture_job):
    fixture = fixture_job
    generate = jobs.runtime.runner.generate
    waiting_id = str(uuid4())

    def lose_lease(*args, **kwargs):
        result = generate(*args, **kwargs)
        fixture.queue.enqueue("gpu_worker.jobs.generate", job_id=waiting_id,
                              kwargs={**fixture.request, "jobId": waiting_id})
        fixture.redis.delete(status.STATUS_KEY)
        return result

    monkeypatch.setattr(jobs.runtime.runner, "generate", lose_lease)
    job = fixture.enqueue()
    assert fixture.lease.lost.is_set()
    assert job.is_failed and job.meta["pocketverse"]["error"]["code"] == "WORKER_LOST"
    assert [event[0] for event in fixture.persistence.events] == ["download", "remove"]
    assert not fixture.persistence.objects and not fixture.persistence.rows
    assert not list(fixture.staging.iterdir())
    assert fixture.queue.job_ids == [waiting_id]


def test_load_failure_leaves_status_with_ttl(monkeypatch, tmp_path):
    redis = FakeRedis()
    monkeypatch.setattr(worker.Redis, "from_url", lambda *_args, **_options: redis)
    monkeypatch.setattr(torch.cuda, "set_per_process_memory_fraction", lambda _: None)
    monkeypatch.setenv("HF_HUB_OFFLINE", "1")
    monkeypatch.setenv("HF_HUB_CACHE", str(tmp_path))

    def fail(**_options):
        raise GenerationError("MODEL_UNAVAILABLE", "fixture missing model")

    monkeypatch.setattr(worker, "IdolRunner", fail)
    settings = worker.Settings(tmp_path, "redis://fake", 0.78, True, False,
                               "http://127.0.0.1:54321", "fake-key", "fake-db-url")
    assert worker.run(settings) == 1
    state = json.loads(redis.get(status.STATUS_KEY))
    validator(jobs.SCHEMA, "workerStatus").validate(state)
    assert state["state"] == "error" and not state["modelLoaded"]
    assert state["error"]["code"] == "MODEL_UNAVAILABLE"
    assert 25 < redis.ttl(status.STATUS_KEY) <= 30
