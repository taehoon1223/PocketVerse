import json
from contextlib import contextmanager
from datetime import datetime
from http.client import HTTPConnection, HTTPException, HTTPSConnection
from pathlib import Path
from typing import Protocol
from urllib.parse import urlsplit

import psycopg
from psycopg.types.json import Jsonb

from pocketverse_ai import GenerationError
from pocketverse_ai.validation import MAX_IMAGE_BYTES


class Storage(Protocol):
    def download(self, bucket: str, key: str) -> bytes: ...
    def upload(self, bucket: str, key: str, path: Path, content_type: str) -> None: ...
    def remove(self, bucket: str, keys: list[str]) -> None: ...


class Assets(Protocol):
    def insert(self, metadata: dict) -> None: ...
    def delete(self, owner_id: str, asset_id: str) -> None: ...


class StorageError(RuntimeError):
    pass


class AssetWriteError(RuntimeError):
    def __init__(self, message: str, *, may_have_committed: bool = False):
        super().__init__(message)
        self.may_have_committed = may_have_committed


class SupabaseStorage:
    def __init__(self, url: str, service_role_key: str):
        try:
            endpoint = urlsplit(url)
            self.port = endpoint.port
        except ValueError:
            raise ValueError("POCKETVERSE_SUPABASE_URL must be a local HTTP origin.") from None
        if (endpoint.scheme not in {"http", "https"} or endpoint.hostname not in {"127.0.0.1", "localhost", "::1"}
                or endpoint.username is not None or endpoint.path not in {"", "/"}
                or endpoint.query or endpoint.fragment):
            raise ValueError("POCKETVERSE_SUPABASE_URL must be a local HTTP origin.")
        self.host = endpoint.hostname
        self.connection = HTTPSConnection if endpoint.scheme == "https" else HTTPConnection
        self.headers = {"apikey": service_role_key, "Authorization": f"Bearer {service_role_key}"}

    @contextmanager
    def _request(self, method, route, body=None, headers=None):
        connection = self.connection(self.host, self.port, timeout=15)
        try:
            connection.request(method, f"/storage/v1/object/{route}", body=body,
                               headers={**self.headers, **(headers or {})})
            with connection.getresponse() as response:
                yield response
        except (OSError, HTTPException, ValueError):
            raise StorageError(f"Storage {method} request failed.") from None
        finally:
            connection.close()

    @staticmethod
    def _check(response, operation):
        if not 200 <= response.status < 300:
            raise StorageError(f"Storage {operation} failed (HTTP {response.status}).")

    def download(self, bucket: str, key: str) -> bytes:
        with self._request("GET", f"authenticated/{bucket}/{key}") as response:
            if response.status == 404:
                raise GenerationError("INPUT_INVALID", "The uploaded image is missing.")
            if response.status == 400:
                # Older Storage versions return HTTP 400 with a body statusCode of 404.
                try:
                    error = json.loads(response.read(4096))
                except ValueError:
                    error = None
                if isinstance(error, dict) and str(error.get("statusCode")) == "404":
                    raise GenerationError("INPUT_INVALID", "The uploaded image is missing.")
            self._check(response, "download")
            if bucket != "uploads":
                return response.read()
            data = response.read(MAX_IMAGE_BYTES + 1)
            if len(data) > MAX_IMAGE_BYTES:
                raise GenerationError("INPUT_INVALID", "The uploaded image exceeds 20 MB.")
            return data

    def upload(self, bucket: str, key: str, path: Path, content_type: str) -> None:
        with path.open("rb") as source, self._request(
            "POST", f"{bucket}/{key}", source,
            {"Content-Type": content_type, "Content-Length": str(path.stat().st_size), "x-upsert": "false"},
        ) as response:
            self._check(response, "upload")

    def remove(self, bucket: str, keys: list[str]) -> None:
        payload = json.dumps({"prefixes": keys}).encode("utf-8")
        with self._request("DELETE", bucket, payload, {"Content-Type": "application/json"}) as response:
            self._check(response, "delete")


class PostgresAssets:
    def __init__(self, dsn: str):
        self._dsn = dsn

    def _connect(self):
        return psycopg.connect(
            self._dsn, connect_timeout=5, options="-c statement_timeout=10000 -c lock_timeout=5000",
        )

    @staticmethod
    def _prepare_write(connection, asset_id):
        connection.execute("SET LOCAL ROLE service_role")
        # Serialize compensation with an INSERT whose commit response was lost.
        connection.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (asset_id,))

    def insert(self, metadata: dict) -> None:
        committing = False
        try:
            with self._connect() as connection:
                asset_id = metadata["assetId"]
                self._prepare_write(connection, asset_id)
                connection.execute(
                    """INSERT INTO app.assets
                    (id, owner_id, name, metadata, quality, gaussian_count, file_size_bytes, created_at)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
                    (asset_id, metadata["ownerId"], metadata["name"], Jsonb(metadata),
                     metadata["source"]["quality"], metadata["ply"]["gaussianCount"],
                     metadata["ply"]["fileSizeBytes"], datetime.fromisoformat(metadata["createdAt"])),
                )
                committing = True
        except (psycopg.Error, ValueError) as exc:
            detail = f" (SQLSTATE {exc.sqlstate})" if isinstance(exc, psycopg.Error) and exc.sqlstate else ""
            raise AssetWriteError(f"Postgres asset insert failed{detail}.", may_have_committed=committing) from None

    def delete(self, owner_id: str, asset_id: str) -> None:
        try:
            with self._connect() as connection:
                self._prepare_write(connection, asset_id)
                connection.execute("DELETE FROM app.assets WHERE owner_id = %s AND id = %s", (owner_id, asset_id))
        except (psycopg.Error, ValueError):
            raise AssetWriteError("Postgres asset delete failed.") from None
