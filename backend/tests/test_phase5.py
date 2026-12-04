import json
from dataclasses import replace
from datetime import timedelta
from urllib.parse import unquote, urlsplit
from uuid import uuid4

import httpx
import psycopg
import pytest
from fastapi.testclient import TestClient
from redis.exceptions import ConnectionError as RedisConnectionError
from rq.executions import Execution
from rq.job import Job, JobStatus
from rq.registry import StartedJobRegistry
from rq.serializers import JSONSerializer

from backend.app import create_app
from backend.cleanup import cleanup, main
from backend.database import user_transaction
from backend.jobs import QUEUE_NAME, WORKER_KEY
from backend.storage import Storage
from backend.tests.supabase_fixtures import as_role, headers
from backend.tests.test_api import API, ASSETS, GENERATIONS, assert_error, fixture_worker_status, upload
from backend.tests.test_redis import docker_redis


@pytest.mark.redis
@pytest.mark.supabase
def test_worker_lost_with_real_redis(docker_redis, fixture_cleanup, test_settings, auth_headers, image_bytes):
    with TestClient(create_app(test_settings, redis=docker_redis), headers=auth_headers[0]) as live:
        reply = upload(live, image_bytes())
        assert reply.status_code == 202
        job_id = reply.json()["jobId"]
        url = f"{GENERATIONS}/{job_id}"
        job = Job.fetch(job_id, connection=docker_redis, serializer=JSONSerializer)
        job.set_status(JobStatus.STARTED)
        for current in (None, str(uuid4()), job.id):
            if current is not None:
                docker_redis.set(WORKER_KEY, json.dumps(fixture_worker_status(current)), ex=30)
            detail = live.get(url).json()
            if current == job.id:
                assert detail["status"] == "preprocessing" and detail["error"] is None
            else:
                assert detail["status"] == "failed" and detail["error"]["code"] == "WORKER_LOST"
            assert job.get_status() == JobStatus.STARTED

        registry = StartedJobRegistry(QUEUE_NAME, connection=docker_redis, serializer=JSONSerializer)
        with docker_redis.pipeline() as pipe:
            Execution.create(job, ttl=1, pipeline=pipe)
            pipe.execute()
        registry.cleanup(timestamp=float("inf"))
        assert job.get_status() == JobStatus.FAILED
        assert live.get(url).json()["error"]["code"] == "WORKER_LOST"

        job.meta["pocketverse"] = {"error": {"code": "WORKER_LOST", "message": "fixture worker error"}}
        job.save_meta()
        assert live.get(url).json()["error"] == job.meta["pocketverse"]["error"]


@pytest.mark.supabase
def test_cancel_keeps_204_when_storage_fails(client, image_bytes, own_storage_objects, monkeypatch, caplog):
    job_id = upload(client, image_bytes()).json()["jobId"]

    def fail(*_args):
        raise httpx.ConnectError("fixture signed URL and secret")

    monkeypatch.setattr(Storage, "delete_objects", fail)
    assert client.delete(f"{GENERATIONS}/{job_id}").status_code == 204
    assert client.get(f"{GENERATIONS}/{job_id}").json()["status"] == "canceled"
    assert len(own_storage_objects("uploads")) == 1
    assert f"job={job_id} bucket=uploads" in caplog.text
    assert "fixture signed URL" not in caplog.text


@pytest.mark.parametrize("service", ["queue", "database", "storage", "unexpected"])
@pytest.mark.supabase
def test_downstream_failure_is_sanitized(service, client, fake_redis, monkeypatch, caplog, capsys, test_settings, image_bytes):
    db_url = test_settings.supabase_db_url
    password = unquote(urlsplit(db_url).password)
    secrets = (db_url, password, test_settings.supabase_service_role_key)

    def fail_with(error):
        def fail(*_args, **_kwargs):
            raise error("fixture intercepted connection " + " ".join(secrets))
        return fail

    if service == "queue":
        monkeypatch.setattr(fake_redis, "get", fail_with(RedisConnectionError))
        reply = client.get(f"{API}/system/gpu")
    elif service == "storage":
        monkeypatch.setattr(Storage, "upload", fail_with(httpx.ConnectError))
        reply = upload(client, image_bytes())
    else:
        error = psycopg.OperationalError if service == "database" else psycopg.ProgrammingError
        # Undo before the real database fixture teardown.
        with monkeypatch.context() as patch:
            patch.setattr(psycopg, "connect", fail_with(error))
            reply = client.get(ASSETS)

    if service == "unexpected":
        assert_error(reply, 500, "INTERNAL")
    else:
        assert_error(reply, 503, "SERVICE_UNAVAILABLE")
        assert reply.json()["error"]["details"] == {"service": service}
    captured = capsys.readouterr()
    observed = captured.out + captured.err + caplog.text + reply.text
    if any(value in observed for value in secrets):
        pytest.fail("A local credential was exposed in output.", pytrace=False)


@pytest.mark.redis
@pytest.mark.supabase
def test_cleanup_with_real_stack(
    docker_redis, test_settings, auth_headers, fixture_asset, fixture_cleanup, supabase,
    supabase_http, users, image_bytes, monkeypatch, capsys,
):
    owner = users[0].id
    service = headers(supabase["service"])
    storage = Storage(supabase["url"], supabase["service"])
    old_asset, fresh_asset, old_job, fresh_job = (str(uuid4()) for _ in range(4))
    broken, _, _ = fixture_asset()
    with storage.client, TestClient(create_app(test_settings, redis=docker_redis), headers=auth_headers[0]) as live:
        active = upload(live, image_bytes()).json()["jobId"]
        upload_path = lambda job: f"{owner}/{job}/original.png"
        asset_path = lambda asset: f"{owner}/{asset}/model.ply"
        for job in (old_job, fresh_job):
            storage.upload(upload_path(job), b"fixture", "image/png")
        for asset in (old_asset, fresh_asset):
            reply = supabase_http.post(f"/storage/v1/object/assets/{asset_path(asset)}", headers=service, content=b"fixture")
            assert reply.status_code == 200

        storage.delete_objects("assets", [f"{owner}/{broken}/camera.json"])
        with psycopg.connect(supabase["db"]) as conn:
            conn.execute(
                "update storage.objects set created_at = now() - interval '1 hour' where name = any(%s)",
                ([upload_path(old_job), upload_path(active), asset_path(old_asset)],),
            )

        # Restrict listing to test objects on the shared local stack.
        list_objects = storage.objects
        monkeypatch.setattr(storage, "objects", lambda bucket: list_objects(bucket, f"{owner}/"))
        monkeypatch.setattr("backend.cleanup.shared_snapshot", lambda url: user_transaction(url, {"sub": owner}))
        fixture_grace = timedelta(minutes=2)
        before = {bucket: {obj["name"] for obj in storage.objects(bucket)} for bucket in ("uploads", "assets")}
        def scoped_cleanup(settings, _redis, _storage, *, apply, grace):
            return cleanup(settings, docker_redis, storage, apply=apply, grace=fixture_grace)

        def run_command(*options):
            with monkeypatch.context() as patch:
                patch.setattr("backend.cleanup.Settings.from_env", lambda: test_settings)
                patch.setattr("backend.cleanup.cleanup", scoped_cleanup)
                patch.setattr("sys.argv", ["backend.cleanup", *options])
                assert main() == 0
            return json.loads(capsys.readouterr().out)

        dry = run_command()
        assert dry["mode"] == "dry-run"
        assert dry["uploads"]["ids"] == [old_job]
        assert dry["orphan_assets"]["ids"] == [old_asset]
        assert dry["missing_asset_files"]["ids"].count(broken) == 1
        assert all({obj["name"] for obj in storage.objects(bucket)} == paths for bucket, paths in before.items())

        with monkeypatch.context() as patch:
            patch.setattr("backend.cleanup.Settings.from_env", lambda: replace(test_settings, redis_url="redis://127.0.0.1:1/14"))
            patch.setattr("sys.argv", ["backend.cleanup", "--apply"])
            assert main() != 0
        assert capsys.readouterr().err.strip() in {"Cleanup failed (ConnectionError).", "Cleanup failed (TimeoutError)."}
        assert all({obj["name"] for obj in storage.objects(bucket)} == paths for bucket, paths in before.items())

        applied = run_command("--apply")
        assert applied == {**dry, "mode": "apply"}
        print(json.dumps(dry))
        print(json.dumps(applied))
        assert {obj["name"] for obj in storage.objects("uploads")} == before["uploads"] - {upload_path(old_job)}
        assert {obj["name"] for obj in storage.objects("assets")} == before["assets"] - {asset_path(old_asset)}
        with as_role(supabase, "service_role") as conn:
            assert conn.execute("select 1 from app.assets where id = %s", (broken,)).fetchone()
