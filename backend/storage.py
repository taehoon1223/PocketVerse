import json
import math
from datetime import datetime, timezone
from typing import Any, Iterator, Literal
from urllib.parse import parse_qs, urlsplit

import httpx
import jwt
from psycopg.errors import ForeignKeyViolation

from .contracts import ASSET_VALIDATOR
from .errors import ApiError, not_found, uuid_id

AssetKind = Literal["ply", "preview", "thumbnail"]
ASSET_FILES = {"ply": "model.ply", "preview": "preview.png", "thumbnail": "thumb.webp"}
PUBLISHED_FILES = (*ASSET_FILES.values(), "camera.json", "meta.json")
URL_TTL = 600


def read_json(data: bytes | bytearray) -> Any:
    return json.loads(data, parse_constant=reject_non_json_number, parse_float=finite_float)


def reject_non_json_number(value: str) -> None:
    raise ValueError(f"Invalid JSON number: {value}")


def finite_float(value: str) -> float:
    number = float(value)
    if not math.isfinite(number):
        reject_non_json_number(value)
    return number


class Storage:
    def __init__(self, supabase_url: str, service_role_key: str):
        self.url = supabase_url.rstrip("/") + "/storage/v1"
        self.client = httpx.Client(
            base_url=self.url, headers={"apikey": service_role_key, "Authorization": f"Bearer {service_role_key}"},
            timeout=15, trust_env=False,
        )

    def check(self) -> None:
        self.client.get("/bucket/assets").raise_for_status()

    def upload(self, path: str, data: bytes, media_type: str) -> None:
        self.client.post(f"/object/uploads/{path}", content=data, headers={"Content-Type": media_type}).raise_for_status()

    def sign(self, asset: dict, *kinds: AssetKind, ttl: int = URL_TTL) -> tuple[dict[str, str], datetime]:
        prefix = f"{asset['owner_id']}/{asset['id']}"
        paths = {kind: f"{prefix}/{ASSET_FILES[kind]}" for kind in kinds}
        response = self.client.post("/object/sign/assets", json={"paths": list(paths.values()), "expiresIn": ttl})
        signed = {entry["path"]: entry["signedURL"] for entry in response.raise_for_status().json()}
        if any(not signed.get(path) for path in paths.values()):
            raise not_found()
        # Storage signs after the network round trip using its own clock. Only
        # read exp from this trusted signing response for presentation.
        expiry = min(jwt.decode(parse_qs(urlsplit(signed[path]).query)["token"][0],
                                options={"verify_signature": False})["exp"] for path in paths.values())
        expires = datetime.fromtimestamp(expiry, timezone.utc)
        return {kind: self.url + signed[path] for kind, path in paths.items()}, expires

    def open_asset(self, asset: dict, kind: AssetKind) -> httpx.Response:
        path = f"/object/assets/{asset['owner_id']}/{asset['id']}/{ASSET_FILES[kind]}"
        request = self.client.build_request("GET", path, headers={"Accept-Encoding": "identity"})
        response = self.client.send(request, stream=True)
        if response.is_success:
            return response
        response.close()
        if response.status_code == 404:
            raise not_found()
        response.raise_for_status()

    def objects(self, bucket: str, prefix: str = "") -> Iterator[dict]:
        query = {"prefix": prefix, "limit": 500, "with_delimiter": False}
        while True:
            response = self.client.post(f"/object/list-v2/{bucket}", json=query)
            page = response.raise_for_status().json()
            yield from page["objects"]
            if not page["hasNext"]:
                return
            query["cursor"] = page["nextCursor"]

    def delete_objects(self, bucket: str, paths: list[str]) -> None:
        self.client.request("DELETE", f"/object/{bucket}", json={"prefixes": paths}).raise_for_status()

    def delete_asset(self, asset: dict) -> None:
        prefix = f"{asset['owner_id']}/{asset['id']}"
        self.delete_objects("assets", [f"{prefix}/{name}" for name in PUBLISHED_FILES])


def asset_metadata(asset: dict) -> dict:
    metadata = {
        **asset["metadata"], "assetId": str(asset["id"]),
        "ownerId": str(asset["owner_id"]), "name": asset["name"],
    }
    if not ASSET_VALIDATOR.is_valid(metadata):
        raise not_found()
    return metadata


class AssetStore:
    def __init__(self, conn):
        self.conn = conn

    def list(self, limit: int) -> list[dict]:
        return self.conn.execute(
            """select id, owner_id, name, created_at, quality, gaussian_count, file_size_bytes
               from app.assets order by created_at desc, id limit %s""",
            (limit,),
        ).fetchall()

    def get(self, asset_id: str) -> dict:
        row = self.conn.execute("select * from app.assets where id = %s", (uuid_id(asset_id),)).fetchone()
        if row is None:
            raise not_found()
        return row

    def rename(self, asset_id: str, name: str) -> dict:
        row = self.conn.execute(
            "update app.assets set name = %s where id = %s returning *", (name, uuid_id(asset_id)),
        ).fetchone()
        if row is None:
            raise not_found()
        return row

    def delete(self, asset_id: str) -> dict:
        asset_id = uuid_id(asset_id)
        try:
            with self.conn.transaction():
                row = self.conn.execute(
                    "delete from app.assets where id = %s returning id, owner_id", (asset_id,),
                ).fetchone()
        except ForeignKeyViolation as exc:
            if exc.diag.constraint_name != "world_objects_asset_id_fkey":
                raise
            worlds = self.conn.execute(
                """select distinct w.id as "worldId", w.name
                   from app.worlds w join app.world_objects o on w.id = o.world_id
                   where o.asset_id = %s order by w.name, w.id""",
                (asset_id,),
            ).fetchall()
            for world in worlds:
                world["worldId"] = str(world["worldId"])
            raise ApiError(409, "ASSET_IN_USE", "Asset is used by saved Worlds.", {"worlds": worlds}) from None
        if row is None:
            raise not_found()
        return row
