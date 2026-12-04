import hashlib
import json
import os
import re
from datetime import datetime
from io import BytesIO
from urllib.parse import unquote, urlsplit
from uuid import uuid4

import pytest
from dotenv import dotenv_values
from fakeredis import FakeRedis, FakeServer
from fastapi.testclient import TestClient
from PIL import Image
from psycopg.types.json import Jsonb
from rq import Queue
from rq.serializers import JSONSerializer

from backend.app import create_app
from backend.config import REPO_ROOT, Settings
from backend.contracts import ASSET_VALIDATOR
from backend.jobs import QUEUE_NAME
from backend.tests.supabase_fixtures import as_role, headers, supabase, supabase_http, users


@pytest.fixture
def fake_redis_server():
    return FakeServer()


@pytest.fixture
def fake_redis(fake_redis_server):
    with FakeRedis(server=fake_redis_server) as redis:
        yield redis


@pytest.fixture
def fake_queue(fake_redis):
    return Queue(QUEUE_NAME, connection=fake_redis, serializer=JSONSerializer)


@pytest.fixture
def test_settings(supabase):
    return Settings(
        queue_max=1, supabase_url=supabase["url"], supabase_db_url=supabase["db"],
        supabase_service_role_key=supabase["service"], supabase_jwt_secret=supabase["jwt"],
    )


@pytest.fixture
def auth_headers(users):
    return [{"Authorization": f"Bearer {user.token}"} for user in users]


@pytest.fixture
def own_storage_objects(supabase, users):
    def list_paths(bucket):
        with as_role(supabase, "service_role") as conn:
            return [row[0] for row in conn.execute(
                "select name from storage.objects where bucket_id = %s and split_part(name, '/', 1) = %s order by name",
                (bucket, users[0].id),
            )]
    return list_paths


@pytest.fixture
def fixture_cleanup(supabase, supabase_http, users):
    yield
    with as_role(supabase, "service_role") as conn:
        conn.execute("delete from app.worlds where owner_id = any(%s::uuid[])", ([user.id for user in users],))
        conn.execute("delete from app.assets where owner_id = any(%s::uuid[])", ([user.id for user in users],))
        stored = conn.execute(
            """select bucket_id, array_agg(name) from storage.objects
               where split_part(name, '/', 1) = any(%s) group by bucket_id""",
            ([user.id for user in users],),
        ).fetchall()
    for bucket, paths in stored:
        supabase_http.request(
            "DELETE", f"/storage/v1/object/{bucket}", headers=headers(supabase["service"]), json={"prefixes": paths},
        ).raise_for_status()


@pytest.fixture
def client(test_settings, fake_redis, auth_headers, fixture_cleanup):
    with TestClient(create_app(test_settings, redis=fake_redis), headers=auth_headers[0], raise_server_exceptions=False) as client:
        yield client


@pytest.fixture
def image_bytes():
    def make_image(size=(256, 256), format="PNG"):
        with BytesIO() as image_file:
            Image.new("RGB", size).save(image_file, format=format)
            return image_file.getvalue()

    return make_image


@pytest.fixture
def fixture_asset(supabase, supabase_http, users, fixture_cleanup):
    ply = b"ply\nformat binary_little_endian 1.0\nend_header\n\x00\x01\xff"

    def publish(created_at="2026-12-03T00:00:00Z", *, user_index=0):
        owner_id = users[user_index].id
        asset_id = str(uuid4())
        meta = {
            "schemaVersion": 1, "assetId": asset_id, "ownerId": owner_id, "name": "Asset fixture", "createdAt": created_at,
            "source": {"mode": "synthetic", "quality": "medium", "seed": 42, "steps": 4,
                       "cfgStrength": 3, "model": "idol@52e558a", "flux2Vae": "fixture"},
            "files": {"ply": "model.ply", "preview": "preview.png", "thumbnail": "thumb.webp", "camera": "camera.json"},
            "ply": {"gaussianCount": 1, "fileSizeBytes": len(ply), "sha256": hashlib.sha256(ply).hexdigest(),
                    "shDegree": 0, "format": "3dgs-ply"},
            "bounds": {"min": [0, 0, 0], "max": [1, 1, 1]},
            "normalization": {"position": [0, 0, 0], "rotation": [1, 0, 0, 0], "scale": [1, 1, 1]},
        }
        ASSET_VALIDATOR.validate(meta)
        for name, data, media_type in (
            ("model.ply", ply, "application/octet-stream"), ("preview.png", b"preview fixture", "image/png"),
            ("thumb.webp", b"thumbnail fixture", "image/webp"), ("camera.json", b"{}", "application/json"),
            ("meta.json", json.dumps(meta).encode(), "application/json"),
        ):
            url = f"/storage/v1/object/assets/{owner_id}/{asset_id}/{name}"
            supabase_http.post(
                url, headers={**headers(supabase["service"]), "Content-Type": media_type}, content=data,
            ).raise_for_status()
        with as_role(supabase, "service_role") as conn:
            conn.execute(
                """insert into app.assets (id, owner_id, name, metadata, quality, gaussian_count, file_size_bytes, created_at)
                   values (%s, %s, %s, %s, 'medium', 1, %s, %s)""",
                (asset_id, owner_id, meta["name"], Jsonb(meta), len(ply), datetime.fromisoformat(created_at)),
            )
        return asset_id, meta, ply

    return publish


@pytest.hookimpl(wrapper=True)
def pytest_runtest_makereport(item, call):
    report = yield
    local = dotenv_values(REPO_ROOT / ".env")
    secret_names = ("SUPABASE_DB_URL", "SUPABASE_DB_PASSWORD", "SUPABASE_SERVICE_ROLE_KEY",
                    "SUPABASE_JWT_SECRET", "SUPABASE_ANON_KEY", "REDIS_URL", "TEST_REDIS_URL")
    secrets = set()
    for name in secret_names:
        key = f"POCKETVERSE_{name}"
        for value in (local.get(key), os.environ.get(key)):
            if value:
                secrets.add(value)
                if name.endswith("_URL") and (password := urlsplit(value).password):
                    secrets.add(unquote(password))

    def redact(output):
        for value in sorted(secrets, key=len, reverse=True):
            output = output.replace(value, "[redacted]")
        return re.sub(r"eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+", "[redacted JWT]", output)

    if report.longrepr:
        rendered = str(report.longrepr)
        redacted = redact(rendered)
        if rendered != redacted:
            report.longrepr = redacted
    report.sections[:] = [(name, redact(output)) for name, output in report.sections]
    return report
