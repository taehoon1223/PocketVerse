from __future__ import annotations

from datetime import timezone
from secrets import token_urlsafe
from uuid import uuid4

from jsonschema import Draft202012Validator
from psycopg.types.json import Jsonb

from .config import REPO_ROOT
from .contracts import FORMAT_CHECKER, WORLD_DOCUMENT_SCHEMA, ShareLink, WorldItem, WorldRecord
from .errors import ApiError, not_found, uuid_id
from .storage import read_json

ENVIRONMENT_CATALOG = REPO_ROOT / "shared" / "environments.json"
ENVIRONMENT_FIELDS = {
    "id": WORLD_DOCUMENT_SCHEMA["properties"]["environmentId"],
    "name": {"type": "string", "minLength": 1},
    "description": {"type": "string", "minLength": 1},
    "camera": WORLD_DOCUMENT_SCHEMA["properties"]["camera"],
    "background": WORLD_DOCUMENT_SCHEMA["properties"]["settings"]["properties"]["background"],
}
CATALOG_VALIDATOR = Draft202012Validator({
    "type": "object",
    "additionalProperties": False,
    "required": ["schemaVersion", "environments"],
    "properties": {
        "description": {"type": "string"},
        "schemaVersion": {"const": 1},
        "environments": {
            "type": "array", "minItems": 1,
            "items": {
                "type": "object", "additionalProperties": False,
                "required": list(ENVIRONMENT_FIELDS), "properties": ENVIRONMENT_FIELDS,
            },
        },
    },
})


def load_environments() -> dict[str, dict]:
    catalog = read_json(ENVIRONMENT_CATALOG.read_bytes())
    CATALOG_VALIDATOR.validate(catalog)
    environments = {entry["id"]: entry for entry in catalog["environments"]}
    if len(environments) != len(catalog["environments"]):
        raise ValueError("Environment catalog contains duplicate IDs.")
    return environments


def world_path_id(worldId: str) -> str:
    if uuid_id(worldId) != worldId:
        raise not_found()
    return worldId


def has_utf8_names(world: dict) -> bool:
    # JSON escapes can produce lone surrogates that cannot be returned over UTF-8 HTTP.
    try:
        world["name"].encode("utf-8")
        for obj in world["objects"]:
            obj["name"].encode("utf-8")
    except UnicodeEncodeError:
        return False
    return "\0" not in world["name"] and all("\0" not in obj["name"] for obj in world["objects"])


def share_link(token: str) -> ShareLink:
    return ShareLink(token=token, url=f"/s/{token}")


class WorldStore:
    def __init__(self, conn):
        self.conn = conn

    def list(self, limit: int) -> list[WorldItem]:
        rows = self.conn.execute(
            """select w.id, w.name, w.environment_id, w.created_at, w.updated_at,
                      (select count(*) from app.world_objects o where o.world_id = w.id) as object_count
               from app.worlds w order by w.updated_at desc, w.id limit %s""",
            (limit,),
        ).fetchall()
        return [
            WorldItem(
                worldId=str(row["id"]), name=row["name"], environmentId=row["environment_id"],
                objectCount=row["object_count"], createdAt=row["created_at"].astimezone(timezone.utc),
                updatedAt=row["updated_at"].astimezone(timezone.utc),
            )
            for row in rows
        ]

    def record(self, row: dict) -> WorldRecord:
        objects = self.conn.execute(
            """select instance_id::text as "instanceId", asset_id::text as "assetId",
                      name, position, rotation, scale, visible, locked
               from app.world_objects where world_id = %s order by sort_order""",
            (row["id"],),
        ).fetchall()
        return WorldRecord(
            world={
                "schemaVersion": 1, "worldId": str(row["id"]), "name": row["name"],
                "environmentId": row["environment_id"], "camera": row["camera"],
                "settings": row["settings"], "objects": objects,
            },
            createdAt=row["created_at"].astimezone(timezone.utc), updatedAt=row["updated_at"].astimezone(timezone.utc),
            revision=row["revision"], share=share_link(row["share_token"]) if row["share_token"] else None,
        )

    def create(self, owner_id: str, name: str, environment: dict) -> WorldRecord:
        settings = {
            "background": environment["background"], "grid": {"visible": True, "size": 0.1},
            "snap": {"enabled": False, "translate": 0.1, "rotateDeg": 15, "scale": 0.1},
        }
        row = self.conn.execute(
            """insert into app.worlds (id, owner_id, name, environment_id, camera, settings)
               values (%s, %s, %s, %s, %s, %s) returning *""",
            (uuid4(), owner_id, name, environment["id"], Jsonb(environment["camera"]), Jsonb(settings)),
        ).fetchone()
        return self.record(row)

    def get(self, world_id: str) -> WorldRecord:
        # Hold the World row until its objects have also been read.
        row = self.conn.execute("select * from app.worlds where id = %s for share", (world_id,)).fetchone()
        if row is None:
            raise not_found()
        return self.record(row)

    def require_revision(self, world_id: str, if_match: str | None) -> None:
        row = self.conn.execute(
            "select revision from app.worlds where id = %s for update", (world_id,),
        ).fetchone()
        if row is None:
            raise not_found()
        if if_match is None:
            raise ApiError(422, "VALIDATION_ERROR", "If-Match is required.")
        if if_match != f'"{row["revision"]}"':
            raise ApiError(409, "WORLD_CONFLICT", "The World has changed.", {"revision": row["revision"]})

    def replace(self, world_id: str, world: dict) -> WorldRecord:
        objects = world["objects"]
        requested = sorted({obj["assetId"] for obj in objects})
        if requested:
            # Keep each validated Asset alive until the object's FK takes over.
            rows = self.conn.execute(
                "select id::text as id from app.assets where id = any(%s::uuid[]) order by id for key share",
                (requested,),
            ).fetchall()
            owned = {row["id"] for row in rows}
            missing = [asset_id for asset_id in requested if asset_id.lower() not in owned]
            if missing:
                raise ApiError(422, "VALIDATION_ERROR", "Referenced Assets do not exist.", {"missingAssetIds": missing})
        row = self.conn.execute(
            """update app.worlds set name = %s, environment_id = %s, camera = %s, settings = %s,
                      updated_at = statement_timestamp(), revision = revision + 1
               where id = %s returning *""",
            (world["name"], world["environmentId"], Jsonb(world["camera"]), Jsonb(world["settings"]), world_id),
        ).fetchone()
        self.conn.execute("delete from app.world_objects where world_id = %s", (world_id,))
        if objects:
            with self.conn.cursor() as cursor:
                cursor.executemany(
                    """insert into app.world_objects
                       (world_id, instance_id, asset_id, name, position, rotation, scale, visible, locked, sort_order)
                       values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                    [
                        (world_id, obj["instanceId"], obj["assetId"], obj["name"],
                         [float(value) for value in obj["position"]],
                         [float(value) for value in obj["rotation"]],
                         [float(value) for value in obj["scale"]],
                         obj["visible"], obj["locked"], index)
                        for index, obj in enumerate(objects)
                    ],
                )
        return self.record(row)

    def rename(self, world_id: str, name: str) -> WorldRecord:
        row = self.conn.execute(
            """update app.worlds set name = %s, revision = revision + 1, updated_at = statement_timestamp()
               where id = %s returning *""",
            (name, world_id),
        ).fetchone()
        if row is None:
            raise not_found()
        return self.record(row)

    def delete(self, world_id: str) -> None:
        if self.conn.execute("delete from app.worlds where id = %s", (world_id,)).rowcount == 0:
            raise not_found()

    def share(self, world_id: str) -> ShareLink:
        row = self.conn.execute(
            "update app.worlds set share_token = coalesce(share_token, %s) where id = %s returning share_token",
            (token_urlsafe(32), world_id),
        ).fetchone()
        if row is None:
            raise not_found()
        return share_link(row["share_token"])

    def revoke(self, world_id: str) -> None:
        if self.conn.execute("update app.worlds set share_token = null where id = %s", (world_id,)).rowcount == 0:
            raise not_found()

    def shared(self, token: str) -> tuple[WorldRecord, list[dict]]:
        row = self.conn.execute("select * from app.worlds where share_token = %s", (token,)).fetchone()
        if row is None:
            raise not_found()
        record = self.record(row)
        assets = self.conn.execute(
            """select a.* from app.assets a
               where a.owner_id = %s and exists (
                   select from app.world_objects o where o.world_id = %s and o.asset_id = a.id
               )""",
            (row["owner_id"], row["id"]),
        ).fetchall()
        return record, assets

    def shared_asset(self, token: str, asset_id: str) -> dict:
        row = self.conn.execute(
            """select a.* from app.worlds w
               join app.world_objects o on o.world_id = w.id
               join app.assets a on a.id = o.asset_id and a.owner_id = w.owner_id
               where w.share_token = %s and a.id = %s limit 1""", (token, asset_id),
        ).fetchone()
        if row is None:
            raise not_found()
        return row
