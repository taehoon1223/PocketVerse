import json
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from uuid import uuid4

import psycopg
import pytest

from gpu_worker import persistence
from pocketverse_ai import GenerationError


def test_storage_http_paths_and_error_mapping(monkeypatch, tmp_path):
    requests = []
    secret = "fixture-service-role-key"
    responses = [
        (200, b"image"), (200, b"{}"), (200, b"[]"), (404, b"{}"),
        (400, b'{"statusCode":"404"}'), (503, secret.encode()), (200, b"oversized"),
    ]

    class FakeHandler(BaseHTTPRequestHandler):
        def handle_request(self):
            body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
            requests.append((self.command, self.path, self.headers, body))
            status, response = responses.pop(0)
            self.send_response(status)
            self.send_header("Content-Length", str(len(response)))
            self.end_headers()
            self.wfile.write(response)

        do_GET = do_POST = do_DELETE = handle_request

        def log_message(self, *_args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), FakeHandler)
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        storage = persistence.SupabaseStorage(f"http://127.0.0.1:{server.server_port}", secret)
        key = f"{uuid4()}/{uuid4()}/original.png"
        asset_key = f"{uuid4()}/{uuid4()}/model.ply"
        path = tmp_path / "fixture.ply"
        path.write_bytes(b"fixture")
        assert storage.download("uploads", key) == b"image"
        storage.upload("assets", asset_key, path, "application/octet-stream")
        storage.remove("assets", [asset_key])
        for _ in range(2):
            with pytest.raises(GenerationError) as missing:
                storage.download("uploads", key)
            assert missing.value.code == "INPUT_INVALID"
        with pytest.raises(persistence.StorageError, match=r"^Storage download failed \(HTTP 503\)\.$"):
            storage.download("uploads", key)
        monkeypatch.setattr(persistence, "MAX_IMAGE_BYTES", 4)
        with pytest.raises(GenerationError, match="exceeds") as oversized:
            storage.download("uploads", key)
        assert oversized.value.code == "INPUT_INVALID"
        assert [entry[:2] for entry in requests[:3]] == [
            ("GET", f"/storage/v1/object/authenticated/uploads/{key}"),
            ("POST", f"/storage/v1/object/assets/{asset_key}"),
            ("DELETE", "/storage/v1/object/assets"),
        ]
        assert requests[1][2]["Content-Type"] == "application/octet-stream"
        assert requests[1][2]["x-upsert"] == "false" and requests[1][3] == b"fixture"
        assert json.loads(requests[2][3]) == {"prefixes": [asset_key]}
        assert all(headers["apikey"] == secret and headers["Authorization"] == f"Bearer {secret}"
                   for _, _, headers, _ in requests)
    finally:
        server.shutdown()
        thread.join()
        server.server_close()


@pytest.mark.parametrize("failure", ["connect", "insert", "commit", None])
def test_postgres_parameters_and_safe_failure(monkeypatch, failure):
    dsn = "postgresql://fixture:fixture-secret@127.0.0.1/fixture"
    calls = []
    metadata = {
        "assetId": str(uuid4()), "ownerId": str(uuid4()), "name": "fixture",
        "source": {"quality": "medium"}, "ply": {"gaussianCount": 42, "fileSizeBytes": 9000},
        "createdAt": "2026-12-03T05:00:00+00:00",
    }

    class FakeConnection:
        def __enter__(self):
            return self

        def __exit__(self, exc_type, *_args):
            if failure == "commit" and exc_type is None:
                raise psycopg.OperationalError(dsn)

        def execute(self, sql, params=None):
            calls.append((sql, params))
            if failure == "insert" and "INSERT" in sql:
                raise psycopg.errors.ForeignKeyViolation(dsn)

    def connect(candidate, **_options):
        assert candidate == dsn
        if failure == "connect":
            raise psycopg.OperationalError(dsn)
        return FakeConnection()

    monkeypatch.setattr(psycopg, "connect", connect)
    assets = persistence.PostgresAssets(dsn)
    if failure:
        with pytest.raises(persistence.AssetWriteError) as raised:
            assets.insert(metadata)
        assert raised.value.may_have_committed == (failure == "commit")
        assert dsn not in str(raised.value) and raised.value.__suppress_context__
    else:
        assets.insert(metadata)
        assets.delete(metadata["ownerId"], metadata["assetId"])
        (role, lock, (insert_sql, insert), delete_role, delete_lock, (delete_sql, delete)) = calls
        assert role == delete_role == ("SET LOCAL ROLE service_role", None)
        assert lock == delete_lock and lock[1] == (metadata["assetId"],)
        assert insert_sql.count("%s") == 8 and "INSERT INTO app.assets" in insert_sql
        assert insert[:3] == (metadata["assetId"], metadata["ownerId"], metadata["name"])
        assert insert[3].obj == metadata
        assert insert[4:] == ("medium", 42, 9000, datetime.fromisoformat(metadata["createdAt"]))
        assert "DELETE FROM app.assets" in delete_sql and delete == (metadata["ownerId"], metadata["assetId"])
