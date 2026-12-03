from __future__ import annotations

import logging
from collections.abc import Iterator
from datetime import timezone
from pathlib import Path
from typing import Protocol

from jsonschema import Draft202012Validator

from .config import REPO_ROOT
from .contracts import FORMAT_CHECKER, WORLD_DOCUMENT_SCHEMA, WorldRecord
from .errors import ApiError, not_found, uuid_id
from .storage import local_child, local_directory, read_json, write_json

LOG = logging.getLogger(__name__)
ENVIRONMENT_CATALOG = REPO_ROOT / "shared" / "environments.json"
WORLD_RECORD_VALIDATOR = Draft202012Validator(WorldRecord.model_json_schema(), format_checker=FORMAT_CHECKER)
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
    return True


class WorldStore(Protocol):
    def list(self, limit: int) -> list[WorldRecord]: ...
    def get(self, world_id: str) -> WorldRecord: ...
    def save(self, record: WorldRecord) -> WorldRecord: ...
    def delete(self, world_id: str) -> None: ...
    def references(self, asset_id: str) -> list[dict[str, str]]: ...


class LocalWorldStore:
    def __init__(self, data_dir: Path):
        self.data_dir = data_dir

    @property
    def root(self) -> Path:
        return local_directory(self.data_dir, "worlds")

    def _path(self, world_id: str) -> Path:
        return local_child(self.root, f"{world_path_id(world_id)}.json")

    def get(self, world_id: str) -> WorldRecord:
        path = self._path(world_id)
        try:
            record = read_json(path.read_bytes())
        except (FileNotFoundError, IsADirectoryError, NotADirectoryError, ValueError, RecursionError):
            raise not_found() from None
        if not WORLD_RECORD_VALIDATOR.is_valid(record):
            raise not_found()
        if record["world"]["worldId"] != world_id or not has_utf8_names(record["world"]):
            raise not_found()
        result = WorldRecord.model_validate(record)
        result.createdAt = result.createdAt.astimezone(timezone.utc)
        result.updatedAt = result.updatedAt.astimezone(timezone.utc)
        return result

    def _records(self) -> Iterator[WorldRecord]:
        root = self.root
        if root.exists():
            for path in root.iterdir():
                if path.name.startswith(".") or path.suffix != ".json":
                    continue
                try:
                    yield self.get(path.stem)
                except (ApiError, OSError, ValueError):
                    LOG.warning("Ignoring unreadable or invalid World file: %s", path)

    def list(self, limit: int) -> list[WorldRecord]:
        return sorted(self._records(), key=lambda record: record.updatedAt, reverse=True)[:limit]

    def save(self, record: WorldRecord) -> WorldRecord:
        path = self._path(record.world["worldId"])
        path.parent.mkdir(parents=True, exist_ok=True)
        write_json(path, record.model_dump(mode="json"))
        return record

    def delete(self, world_id: str) -> None:
        self.get(world_id)
        self._path(world_id).unlink()

    def references(self, asset_id: str) -> list[dict[str, str]]:
        references = []
        for record in self._records():
            world = record.world
            if any(obj["assetId"].lower() == asset_id for obj in world["objects"]):
                references.append({"worldId": world["worldId"], "name": world["name"]})
        return sorted(references, key=lambda world: (world["name"], world["worldId"]))
