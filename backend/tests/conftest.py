import hashlib
import json
from io import BytesIO
from uuid import uuid4

import pytest
from fakeredis import FakeRedis, FakeServer
from fastapi.testclient import TestClient
from PIL import Image
from rq import Queue
from rq.serializers import JSONSerializer

from backend.app import create_app
from backend.config import Settings
from backend.contracts import ASSET_VALIDATOR
from backend.jobs import QUEUE_NAME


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
def client(tmp_path, fake_redis):
    with TestClient(create_app(Settings(data_dir=tmp_path, queue_max=1), redis=fake_redis)) as client:
        yield client


@pytest.fixture
def image_bytes():
    def make_image(size=(256, 256), format="PNG"):
        with BytesIO() as image_file:
            Image.new("RGB", size).save(image_file, format=format)
            return image_file.getvalue()

    return make_image


@pytest.fixture
def fixture_asset(tmp_path):
    storage = tmp_path / "storage" / "assets" / "local"
    ply = b"ply\nformat binary_little_endian 1.0\nend_header\n\x00\x01\xff"

    def publish(created_at="2026-12-03T00:00:00Z"):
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
