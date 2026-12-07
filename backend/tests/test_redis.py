import json
import os
import sys
from dataclasses import replace
from datetime import datetime, timezone
from types import ModuleType
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from redis import Redis
from rq import Queue, SimpleWorker, get_current_job
from rq.job import Job, JobStatus
from rq.serializers import JSONSerializer
from rq.timeouts import get_default_death_penalty_class

from backend.app import create_app
from backend.contracts import job_validator
from backend.jobs import GENERATOR, QUEUE_NAME, WORKER_KEY
from backend.tests.test_api import fixture_worker_status
from backend.tests.supabase_fixtures import headers


@pytest.fixture
def docker_redis():
    url = os.environ.get("POCKETVERSE_TEST_REDIS_URL", "redis://127.0.0.1:6379/14")
    with Redis.from_url(url, socket_connect_timeout=2, socket_timeout=2) as redis:
        assert redis.connection_pool.connection_kwargs["db"] != 0, "Use a dedicated nonzero Redis test DB."
        assert redis.info("server")["redis_version"].startswith("7.")
        assert redis.dbsize() == 0, "The dedicated Redis test DB must be empty."
        try:
            yield redis
        finally:
            redis.delete(WORKER_KEY)
            keys = list(redis.scan_iter("rq:*"))
            if keys:
                redis.delete(*keys)


@pytest.mark.redis
@pytest.mark.supabase
def test_docker_redis_consumes_contract_job(
    docker_redis, monkeypatch, image_bytes, test_settings, auth_headers, fixture_cleanup, supabase, supabase_http,
):
    client = TestClient(create_app(replace(test_settings, queue_max=5), redis=docker_redis), headers=auth_headers[0])
    generation_url = "/api/v1/generations"
    image = image_bytes()
    asset_id = str(uuid4())
    started = []

    def fake_generate(**request):
        job_validator("request").validate(request)
        path = f"/storage/v1/object/uploads/{request['ownerId']}/{request['jobId']}/original.{request['inputExt']}"
        stored = supabase_http.get(path, headers=headers(supabase["service"]))
        assert stored.status_code == 200 and stored.content == image
        job = get_current_job()
        assert job.get_status() == JobStatus.STARTED
        detail = client.get(f"{generation_url}/{job.id}").json()
        assert detail["status"] == "preprocessing" and detail["startedAt"]
        started.append(detail["status"])
        job.meta["pocketverse"] = {"stage": "saving", "progress": 1, "updatedAt": datetime.now(timezone.utc).isoformat()}
        job.save_meta()
        assert client.get(f"{generation_url}/{job.id}").json()["status"] == "saving"
        return {"assetId": asset_id}

    # Resolve the production RQ function path to the fake only in this test process.
    fake_jobs_module = ModuleType("gpu_worker.jobs")
    fake_jobs_module.generate = fake_generate
    monkeypatch.setitem(sys.modules, "gpu_worker.jobs", fake_jobs_module)
    files = {"image": ("fixture.png", image, "image/png")}
    response = client.post(generation_url, files=files)
    assert response.status_code == 202, response.text
    job_id = response.json()["jobId"]
    job = Job.fetch(job_id, connection=docker_redis, serializer=JSONSerializer)
    assert job.func_name == GENERATOR
    assert job.get_status() == JobStatus.QUEUED
    assert client.get(f"{generation_url}/{job_id}").json()["status"] == "queued"

    to_cancel = client.post(generation_url, files=files)
    assert to_cancel.status_code == 202, to_cancel.text
    canceled_url = f"{generation_url}/{to_cancel.json()['jobId']}"
    assert client.delete(canceled_url).status_code == 204
    assert client.get(canceled_url).json()["status"] == "canceled"

    queue = Queue(QUEUE_NAME, connection=docker_redis, serializer=JSONSerializer)
    worker = SimpleWorker([queue], connection=docker_redis, serializer=JSONSerializer, name=f"pocketverse-fake-{uuid4()}")
    assert worker.death_penalty_class is get_default_death_penalty_class()
    docker_redis.set(WORKER_KEY, json.dumps(fixture_worker_status(job.id)), ex=30)
    assert worker.work(burst=True)
    assert started == ["preprocessing"]
    assert job.get_status() == JobStatus.FINISHED
    assert job.return_value() == {"assetId": asset_id}
    finished = client.get(f"{generation_url}/{job_id}").json()
    assert finished["status"] == "succeeded"
    assert finished["assetId"] == asset_id and finished["progress"] == 1
    assert finished["queuedAt"] and finished["startedAt"] and finished["finishedAt"]
    print("Docker Redis 7 / JSONSerializer: queued -> started (preprocessing, saving) -> finished (succeeded)")
