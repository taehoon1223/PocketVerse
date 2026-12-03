from io import BytesIO

import pytest
from fakeredis import FakeRedis, FakeServer
from fastapi.testclient import TestClient
from PIL import Image
from rq import Queue
from rq.serializers import JSONSerializer

from backend.app import create_app
from backend.config import Settings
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
