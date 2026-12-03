import asyncio
import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from rq.job import Job, JobStatus
from rq.results import Result
from rq.serializers import JSONSerializer

from backend.app import create_app
from backend.config import REPO_ROOT, Settings
from backend.contracts import ASSET_VALIDATOR, job_validator
from backend.jobs import GENERATOR, JOB_TTL, WORKER_KEY
from backend.uploads import MAX_IMAGE_BYTES

API = "/api/v1"
GENERATIONS = f"{API}/generations"
ASSETS = f"{API}/assets"
ISO_TIME = "2026-12-03T00:00:00Z"


def assert_error(response, status, code):
    assert response.status_code == status, response.text
    assert set(response.json()) == {"error"}
    error = response.json()["error"]
    assert set(error) == {"code", "message", "details"}
    assert error["code"] == code
    assert isinstance(error["message"], str) and error["message"]
    assert isinstance(error["details"], dict)


def upload(client, data, filename="fixture.png", **fields):
    return client.post(GENERATIONS, files={"image": (filename, data, "application/octet-stream")}, data=fields)


@pytest.mark.parametrize(("kind", "status", "code"), [
    ("invalid", 400, "IMAGE_INVALID_FORMAT"),
    ("corrupt", 400, "IMAGE_INVALID_FORMAT"),
    ("oversize", 413, "IMAGE_TOO_LARGE"),
    ("narrow", 400, "IMAGE_RESOLUTION"),
    ("long", 400, "IMAGE_RESOLUTION"),
])
def test_invalid_image(client, image_bytes, tmp_path, fake_queue, kind, status, code):
    if kind == "oversize":
        data = image_bytes().ljust(MAX_IMAGE_BYTES + 1, b"\0")
    elif kind == "narrow":
        data = image_bytes((255, 256))
    elif kind == "long":
        data = image_bytes((8193, 256))
    elif kind == "corrupt":
        data = b"\x89PNG\r\n\x1a\n"
    else:
        data = image_bytes(format="GIF")
    assert_error(upload(client, data), status, code)
    assert fake_queue.count == 0
    assert not (tmp_path / "storage" / "uploads").exists()


@pytest.mark.parametrize("fields", [
    {"mode": "fixture"}, {"quality": "fast"}, {"seed": "-1"}, {"seed": "2147483648"},
    {"seed": "not-a-number"}, {"name": ""}, {"name": "a" * 81}, {"unexpected": "fixture"},
])
def test_invalid_form_fields(client, image_bytes, fields):
    assert_error(upload(client, image_bytes(), **fields), 422, "VALIDATION_ERROR")


def test_oversize_does_not_read_the_rest_of_the_request(tmp_path, fake_redis):
    start = b'--fixture\r\nContent-Disposition: form-data; name="image"; filename="fixture.png"\r\n\r\n'

    async def chunks():
        yield start
        chunk = b"x" * 100_000
        for _ in range(201):
            yield chunk
        pytest.fail("Server received a chunk after the image exceeded the limit")

    async def request():
        transport = httpx.ASGITransport(app=create_app(Settings(data_dir=tmp_path), redis=fake_redis))
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            return await client.post(
                GENERATIONS, headers={"Content-Type": "multipart/form-data; boundary=fixture"}, content=chunks(),
            )

    assert_error(asyncio.run(request()), 413, "IMAGE_TOO_LARGE")


def test_enqueue_preserves_exact_image_and_request(client, fake_redis, image_bytes, tmp_path):
    data = image_bytes((256, 8192), "JPEG").ljust(MAX_IMAGE_BYTES, b"\0")
    response = upload(client, data, "fixture.png", mode="synthetic", quality="ultra", seed="0", name="테스트 자산")
    assert response.status_code == 202, response.text
    job_id = response.json()["jobId"]
    assert response.json() == {"jobId": job_id, "status": "queued", "position": 0}
    path = tmp_path / "storage" / "uploads" / "local" / job_id / "original.jpg"
    assert path.read_bytes() == data
    job = Job.fetch(job_id, connection=fake_redis, serializer=JSONSerializer)
    assert job.func_name == GENERATOR
    assert not job.args
    assert job.kwargs == {
        "schemaVersion": 1, "jobId": job_id, "ownerId": "local", "inputPath": str(path.resolve()),
        "mode": "synthetic", "quality": "ultra", "seed": 0, "name": "테스트 자산",
    }
    job_validator("request").validate(job.kwargs)
    assert (job.timeout, job.result_ttl, job.failure_ttl) == (900, JOB_TTL, JOB_TTL)


def test_defaults_and_queue_full_cleanup(client, image_bytes, tmp_path, fake_queue):
    first = upload(client, image_bytes(), "가" * 90 + ".png")
    assert first.status_code == 202, first.text
    job_id = first.json()["jobId"]
    detail = client.get(f"{GENERATIONS}/{job_id}").json()
    params = detail["params"]
    assert params == {"mode": "real", "quality": "medium", "seed": params["seed"], "name": "가" * 80}
    assert 0 <= params["seed"] <= 2147483647
    assert_error(upload(client, image_bytes()), 503, "QUEUE_FULL")
    assert fake_queue.job_ids == [job_id]
    stored = tmp_path / "storage" / "uploads" / "local"
    assert [folder.name for folder in stored.iterdir()] == [job_id]


def test_simultaneous_submissions_respect_limit(client, image_bytes, fake_queue):
    data = image_bytes()
    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = sorted(pool.map(lambda _: upload(client, data).status_code, range(2)))
    assert statuses == [202, 503]
    assert fake_queue.count == 1


@pytest.fixture
def queued_job(client, image_bytes, fake_redis):
    response = upload(client, image_bytes(), seed="42")
    assert response.status_code == 202, response.text
    return Job.fetch(response.json()["jobId"], connection=fake_redis, serializer=JSONSerializer)


@pytest.mark.parametrize(("rq_status", "meta", "exc", "api_status", "error_code"), [
    (JobStatus.QUEUED, {}, None, "queued", None),
    (JobStatus.DEFERRED, {}, None, "queued", None),
    (JobStatus.SCHEDULED, {}, None, "queued", None),
    (JobStatus.STARTED, {"stage": "encoding", "progress": 0.25, "updatedAt": ISO_TIME}, None, "encoding", None),
    (JobStatus.STARTED, {}, None, "preprocessing", None),
    (JobStatus.FINISHED, {}, None, "succeeded", None),
    (JobStatus.FAILED, {"error": {"code": "GPU_OOM", "message": "fixture error"}}, "JobTimeoutException", "failed", "GPU_OOM"),
    (JobStatus.FAILED, {}, "rq.timeouts.JobTimeoutException", "failed", "JOB_TIMEOUT"),
    (JobStatus.FAILED, {}, "RuntimeError", "failed", "INTERNAL"),
    (JobStatus.STOPPED, {"error": {"code": "GPU_OOM", "message": "fixture error"}}, None, "failed", "INTERNAL"),
    (JobStatus.CANCELED, {}, None, "canceled", None),
])
def test_status_mapping(client, fake_queue, queued_job, rq_status, meta, exc, api_status, error_code):
    job = queued_job
    if rq_status != JobStatus.QUEUED:
        fake_queue.remove(job)
    job.set_status(rq_status)
    job.meta["pocketverse"] = meta
    job.save_meta()
    if exc:
        Result.create_failure(job, ttl=60, exc_string=exc)
    asset_id = str(uuid4())
    if rq_status == JobStatus.FINISHED:
        Result.create(job, Result.Type.SUCCESSFUL, ttl=60, return_value={"assetId": asset_id})
    response = client.get(f"{GENERATIONS}/{job.id}")
    assert response.status_code == 200, response.text
    body = response.json()
    assert set(body) == {
        "jobId", "status", "stage", "progress", "position", "params", "assetId", "error",
        "queuedAt", "startedAt", "finishedAt",
    }
    assert body["jobId"] == job.id
    assert body["params"] == {"mode": "real", "quality": "medium", "seed": 42, "name": "fixture"}
    assert body["status"] == api_status
    assert body["position"] == (0 if rq_status == JobStatus.QUEUED else None)
    assert body["assetId"] == (asset_id if rq_status == JobStatus.FINISHED else None)
    assert (body["error"]["code"] if body["error"] else None) == error_code
    if rq_status == JobStatus.STARTED:
        assert body["stage"] == api_status
        assert body["progress"] == meta.get("progress", 0)


def test_success_prefers_asset_id_from_meta(client, queued_job):
    asset_id = str(uuid4())
    queued_job.meta["pocketverse"] = {"stage": "saving", "progress": 1, "updatedAt": ISO_TIME, "assetId": asset_id}
    queued_job.save_meta()
    queued_job.set_status(JobStatus.FINISHED)
    assert client.get(f"{GENERATIONS}/{queued_job.id}").json()["assetId"] == asset_id


def test_cancel_queued(client, queued_job, fake_queue):
    url = f"{GENERATIONS}/{queued_job.id}"
    response = client.delete(url)
    assert response.status_code == 204, response.text
    assert response.content == b""
    assert fake_queue.count == 0
    assert client.get(url).json()["status"] == "canceled"
    assert Path(queued_job.kwargs["inputPath"]).is_file()
    assert_error(client.delete(url), 409, "JOB_NOT_CANCELABLE")


@pytest.mark.parametrize("status", [JobStatus.STARTED, JobStatus.QUEUED, JobStatus.DEFERRED, JobStatus.SCHEDULED])
def test_cancel_rejects_started_and_jobs_outside_waiting_list(client, queued_job, fake_queue, status):
    fake_queue.remove(queued_job)
    queued_job.set_status(status)
    assert_error(client.delete(f"{GENERATIONS}/{queued_job.id}"), 409, "JOB_NOT_CANCELABLE")
    assert queued_job.get_status() == status


@pytest.fixture
def fixture_asset(tmp_path):
    storage = tmp_path / "storage" / "assets" / "local"
    ply = b"ply\nformat binary_little_endian 1.0\nend_header\n\x00\x01\xff"

    def publish(created_at=ISO_TIME):
        asset_id = str(uuid4())
        folder = storage / asset_id
        folder.mkdir(parents=True)
        meta = {
            "schemaVersion": 1, "assetId": asset_id, "ownerId": None, "name": "Asset fixture", "createdAt": created_at,
            "source": {"mode": "synthetic", "quality": "medium", "seed": 42, "steps": 4,
                       "cfgStrength": 3, "model": "idol@52e558a", "flux2Vae": "fixture"},
            "files": {"ply": "model.ply", "preview": "preview.png", "thumbnail": "thumb.webp", "camera": "camera.json"},
            "ply": {"gaussianCount": 1, "fileSizeBytes": len(ply), "sha256": hashlib.sha256(ply).hexdigest(),
                    "shDegree": 0, "format": "3dgs-ply"},
            "bounds": {"min": [0, 0, 0], "max": [1, 1, 1]},
            "normalization": {"position": [0, 0, 0], "rotation": [1, 0, 0, 0], "scale": [1, 1, 1]},
        }
        ASSET_VALIDATOR.validate(meta)
        (folder / "meta.json").write_text(json.dumps(meta), encoding="utf-8")
        (folder / "model.ply").write_bytes(ply)
        (folder / "preview.png").write_bytes(b"preview fixture")
        (folder / "thumb.webp").write_bytes(b"thumbnail fixture")
        return folder, meta, ply

    return publish


def test_asset_list_filters_and_sorts(client, fixture_asset):
    old, _, _ = fixture_asset()
    new, meta, _ = fixture_asset("2026-12-02T20:00:00-05:00")
    bad, _, _ = fixture_asset()
    (bad / "meta.json").write_text("{", encoding="utf-8")
    invalid, _, _ = fixture_asset()
    (invalid / "meta.json").write_text("{}", encoding="utf-8")
    malformed_date, malformed_meta, _ = fixture_asset()
    malformed_meta["createdAt"] = "2026-02-30T00:00:00Z"
    (malformed_date / "meta.json").write_text(json.dumps(malformed_meta), encoding="utf-8")
    missing, _, _ = fixture_asset()
    (missing / "meta.json").unlink()
    staging, _, _ = fixture_asset()
    staging.rename(staging.with_name(".staging"))
    assert [item["assetId"] for item in client.get(ASSETS).json()["items"]] == [new.name, old.name]
    assert client.get(f"{ASSETS}?limit=1").json()["items"] == [{
        "assetId": new.name, "name": meta["name"], "createdAt": meta["createdAt"], "quality": "medium",
        "gaussianCount": 1, "fileSizeBytes": meta["ply"]["fileSizeBytes"], "thumbnailUrl": f"{ASSETS}/{new.name}/thumbnail",
    }]
    for folder in (bad, invalid, malformed_date, missing):
        assert_error(client.get(f"{ASSETS}/{folder.name}"), 404, "NOT_FOUND")


def test_asset_files_rename_and_delete(client, fixture_asset):
    folder, meta, ply = fixture_asset()
    url = f"{ASSETS}/{folder.name}"
    response = client.get(url)
    assert response.json() == {"asset": meta, "urls": {key: f"{url}/{key}" for key in ("ply", "preview", "thumbnail")}}
    response = client.get(f"{url}/ply")
    assert response.content == ply
    assert response.headers["content-type"] == "application/octet-stream"
    assert response.headers["etag"] == f'"{meta["ply"]["sha256"]}"'
    assert response.headers["x-content-sha256"] == meta["ply"]["sha256"]
    for file, media in (("preview", "image/png"), ("thumbnail", "image/webp")):
        response = client.get(f"{url}/{file}")
        assert response.content == f"{file} fixture".encode()
        assert response.headers["content-type"] == media
    renamed = {**meta, "name": "새 이름"}
    assert client.patch(url, json={"name": "새 이름"}).json()["asset"] == renamed
    assert json.loads((folder / "meta.json").read_text(encoding="utf-8")) == renamed
    assert (folder / "model.ply").read_bytes() == ply
    assert {p.name for p in folder.iterdir()} == {"meta.json", "model.ply", "preview.png", "thumb.webp"}
    assert client.delete(url).status_code == 204
    assert not folder.exists()
    assert not any(folder.parent.iterdir())
    assert_error(client.get(url), 404, "NOT_FOUND")


def test_invalid_ids_and_error_envelopes(client, fixture_asset):
    folder, _, _ = fixture_asset()
    for path in ("not-a-uuid", str(uuid4()), "%2e%2e%2f" + folder.name, str(uuid4()).replace("-", "")):
        for prefix in (ASSETS, GENERATIONS):
            assert_error(client.get(f"{prefix}/{path}"), 404, "NOT_FOUND")
            assert_error(client.delete(f"{prefix}/{path}"), 404, "NOT_FOUND")
    assert folder.exists()
    assert_error(client.get(f"{ASSETS}?limit=201"), 422, "VALIDATION_ERROR")
    assert_error(client.patch(f"{ASSETS}/{folder.name}", json={"name": ""}), 422, "VALIDATION_ERROR")
    assert_error(client.post(GENERATIONS, files={"not-image": ("fixture.png", b"fixture")}), 422, "VALIDATION_ERROR")
    assert_error(client.get(f"{API}/not-a-route"), 404, "NOT_FOUND")
    assert_error(client.put(GENERATIONS), 405, "VALIDATION_ERROR")


def test_metadata_file_key_cannot_escape_asset_folder(client, fixture_asset, tmp_path):
    folder, meta, _ = fixture_asset()
    (tmp_path / "fixture.txt").write_bytes(b"out-of-storage fixture")
    meta["files"]["ply"] = "../../../../fixture.txt"
    (folder / "meta.json").write_text(json.dumps(meta), encoding="utf-8")
    assert_error(client.get(f"{ASSETS}/{folder.name}/ply"), 404, "NOT_FOUND")


def test_worker_and_health_states(client, fake_redis):
    assert client.get(f"{API}/system/gpu").json() == {"worker": {"state": "offline"}, "queue": {"queued": 0, "max": 1}}
    assert client.get(f"{API}/health").json() == {"status": "ok", "redis": "ok", "storage": "ok", "gpuWorker": "offline"}
    status = {"pid": 42, "startedAt": ISO_TIME, "updatedAt": ISO_TIME, "modelLoaded": True,
              "memoryFraction": 0.78, "optimize": True, "lowVram": False, "currentJobId": None, "device": "fixture"}
    for state in ("ready", "busy"):
        status["state"] = state
        if state == "busy":
            status["currentJobId"] = str(uuid4())
        fake_redis.set(WORKER_KEY, json.dumps(status), ex=30)
        assert client.get(f"{API}/system/gpu").json()["worker"] == status
        assert client.get(f"{API}/health").json()["gpuWorker"] == state
    fake_redis.set(WORKER_KEY, b'{"state":"ready"}', ex=30)
    assert_error(client.get(f"{API}/system/gpu"), 500, "INTERNAL")
    status["updatedAt"] = "not-a-date"
    fake_redis.set(WORKER_KEY, json.dumps(status), ex=30)
    assert_error(client.get(f"{API}/system/gpu"), 500, "INTERNAL")


def test_health_reports_storage_and_redis_unavailable(client, fake_redis_server, tmp_path):
    (tmp_path / "storage").write_bytes(b"file instead of a directory fixture")
    fake_redis_server.connected = False
    assert client.get(f"{API}/health").json() == {
        "status": "degraded", "redis": "unavailable", "storage": "unavailable", "gpuWorker": "unknown",
    }
    assert_error(client.get(f"{API}/system/gpu"), 500, "INTERNAL")


def test_openapi_snapshot(client):
    live = client.get(f"{API}/openapi.json")
    assert live.status_code == 200
    assert live.json() == json.loads((REPO_ROOT / "backend" / "openapi.json").read_text(encoding="utf-8"))
