import json
from concurrent.futures import ThreadPoolExecutor, TimeoutError
from datetime import datetime, timedelta
from threading import Event
from uuid import UUID, uuid4

import pytest
from jsonschema import ValidationError

from backend import worlds
from backend.app import MAX_WORLD_BYTES, create_app
from backend.config import Settings
from backend.contracts import WORLD_VALIDATOR
from backend.storage import AssetStore
from backend.tests.supabase_fixtures import as_role

WORLDS = "/api/v1/worlds"
ASSETS = "/api/v1/assets"

pytestmark = pytest.mark.supabase


def assert_error(response, status=422, code="VALIDATION_ERROR"):
    assert response.status_code == status, response.text
    error = response.json()["error"]
    assert error["code"] == code
    return error["details"]


def create_world(client, name="World fixture", environment_id="env.desk"):
    response = client.post(WORLDS, json={"name": name, "environmentId": environment_id})
    assert response.status_code == 201, response.text
    assert response.headers["ETag"] == '"1"'
    return response.json()


def instance(asset_id):
    return {
        "instanceId": str(uuid4()), "assetId": asset_id, "name": "Instance fixture",
        "position": [0, 0, 0], "rotation": [0, 0, 0, 1], "scale": [1, 1, 1],
        "visible": True, "locked": False,
    }


def test_world_crud_and_defaults(client, fixture_asset):
    assert client.get(WORLDS).json() == {"items": []}
    created = create_world(client)
    document = created["world"]
    world_id = document["worldId"]
    url = f"{WORLDS}/{world_id}"
    assert str(UUID(world_id)) == world_id
    assert set(created) == {"world", "createdAt", "updatedAt", "revision", "share"}
    assert created["revision"] == 1 and created["share"] is None
    assert created["createdAt"] == created["updatedAt"]
    assert datetime.fromisoformat(created["createdAt"]).utcoffset() == timedelta(0)
    environment = worlds.load_environments()["env.desk"]
    assert document == {
        "schemaVersion": 1, "worldId": world_id, "name": "World fixture",
        "environmentId": "env.desk", "camera": environment["camera"],
        "settings": {
            "background": environment["background"], "grid": {"visible": True, "size": 0.1},
            "snap": {"enabled": False, "translate": 0.1, "rotateDeg": 15, "scale": 0.1},
        },
        "objects": [],
    }
    WORLD_VALIDATOR.validate(document)
    assert client.get(url).json() == created

    asset_id, _, _ = fixture_asset()
    document["objects"] = [instance(asset_id), instance(asset_id)]
    document["camera"]["position"] = [2, 3, 4]
    saved = client.put(url, json=document, headers={"If-Match": '"1"'})
    assert saved.status_code == 200, saved.text
    assert saved.headers["etag"] == '"2"' and saved.json()["revision"] == 2
    assert saved.json()["world"] == document
    assert saved.json()["createdAt"] == created["createdAt"]
    assert datetime.fromisoformat(saved.json()["updatedAt"]) >= datetime.fromisoformat(created["updatedAt"])

    renamed = client.patch(url, json={"name": "월드 fixture"})
    assert renamed.status_code == 200, renamed.text
    renamed = renamed.json()
    assert renamed["world"] == {**document, "name": "월드 fixture"}
    assert renamed["createdAt"] == created["createdAt"]
    assert datetime.fromisoformat(renamed["updatedAt"]) >= datetime.fromisoformat(saved.json()["updatedAt"])
    assert renamed["revision"] == 3
    assert renamed == client.get(url).json()
    assert client.get(WORLDS).json() == {"items": [{
        "worldId": world_id, "name": "월드 fixture", "environmentId": "env.desk", "objectCount": 2,
        "createdAt": renamed["createdAt"], "updatedAt": renamed["updatedAt"],
    }]}
    deleted = client.delete(url)
    assert deleted.status_code == 204 and not deleted.content
    assert client.get(WORLDS).json() == {"items": []}
    assert_error(client.get(url), 404, "NOT_FOUND")
    assert client.get(f"{ASSETS}/{asset_id}").status_code == 200


def test_world_saves_mixed_transform_numbers(client, fixture_asset):
    record = create_world(client)
    document = record["world"]
    asset_id, _, _ = fixture_asset()
    obj = {**instance(asset_id), "position": [0, 0, 0.4], "scale": [1, 1, 1], "rotation": [0, 0, 0, 1]}
    document["objects"] = [obj]
    url = f"{WORLDS}/{document['worldId']}"

    saved = client.put(url, json=document, headers={"If-Match": f'"{record["revision"]}"'})
    assert saved.status_code == 200, saved.text
    assert saved.json()["revision"] == record["revision"] + 1

    retrieved = client.get(url)
    assert retrieved.status_code == 200, retrieved.text
    assert retrieved.json() == saved.json()
    assert retrieved.json()["world"]["objects"] == [obj]


@pytest.mark.parametrize("body", [
    {"name": "", "environmentId": "env.desk"},
    {"name": "World fixture", "environmentId": "env.unknown"},
    {"name": "World fixture"},
    {"name": "World fixture", "environmentId": "env.desk", "camera": {}},
])
def test_create_world_rejects_invalid_fields(client, body):
    assert_error(client.post(WORLDS, json=body))
    assert client.get(WORLDS).json() == {"items": []}


@pytest.mark.parametrize("limit", [0, 201, "invalid"])
def test_world_list_rejects_invalid_limit(client, limit):
    assert_error(client.get(WORLDS, params={"limit": limit}))


@pytest.mark.parametrize("method", ["GET", "PUT", "PATCH", "DELETE"])
def test_world_routes_reject_missing_and_invalid_ids(client, method):
    document = create_world(client)["world"]
    world_id = document["worldId"]
    body = {"PUT": {"json": document}, "PATCH": {"json": {"name": "World fixture"}}}.get(method, {})
    for invalid_id in (str(uuid4()), "invalid", world_id.replace("-", ""), world_id.upper(), f"{{{world_id}}}"):
        assert_error(client.request(method, f"{WORLDS}/{invalid_id}", **body), 404, "NOT_FOUND")


def test_rename_rejects_invalid_fields(client):
    created = create_world(client)
    url = f"{WORLDS}/{created['world']['worldId']}"
    for body in ({}, {"name": ""}, {"name": "a" * 81}, {"name": "World fixture", "isPublic": True}):
        assert_error(client.patch(url, json=body))
    assert client.get(url).json() == created


@pytest.mark.parametrize("invalid", ["schema", "worldId", "environmentId", "instanceId", "assetId"])
def test_replace_world_rejects_invalid_document(client, fixture_asset, invalid):
    original = create_world(client)
    document = {**original["world"]}
    url = f"{WORLDS}/{document['worldId']}"
    if invalid == "schema":
        document["objects"] = [{}]
    elif invalid == "worldId":
        document["worldId"] = str(uuid4())
    elif invalid == "environmentId":
        document["environmentId"] = "env.unknown"
    elif invalid == "instanceId":
        obj = instance(fixture_asset()[0])
        document["objects"] = [obj, {**obj, "instanceId": obj["instanceId"].upper()}]
    else:
        missing = [str(uuid4()), str(uuid4())]
        document["objects"] = [instance(asset_id) for asset_id in [*missing, missing[0], fixture_asset()[0]]]

    details = assert_error(client.put(url, json=document, headers={"If-Match": '"1"'}))
    if invalid == "assetId":
        assert details == {"missingAssetIds": sorted(missing)}
    assert client.get(url).json() == original


@pytest.mark.parametrize("number", ["NaN", "Infinity", "-Infinity", "1e309"])
def test_replace_world_rejects_nonfinite_numbers(client, number):
    created = create_world(client)
    document = created["world"]
    url = f"{WORLDS}/{document['worldId']}"
    document["camera"]["position"][0] = "number_fixture"
    content = json.dumps(document).replace('"number_fixture"', number)
    assert_error(client.put(url, content=content, headers={"Content-Type": "application/json", "If-Match": '"1"'}))


def test_replace_world_rejects_names_that_cannot_be_returned_as_utf8(client):
    created = create_world(client)
    document = {**created["world"], "name": "\ud800"}
    url = f"{WORLDS}/{document['worldId']}"
    assert_error(client.put(url, content=json.dumps(document), headers={"Content-Type": "application/json", "If-Match": '"1"'}))
    assert client.get(url).json() == created


def test_replace_world_accepts_size_limit_and_rejects_stream_over_limit(client):
    document = create_world(client)["world"]
    url = f"{WORLDS}/{document['worldId']}"
    content = json.dumps(document).encode().ljust(MAX_WORLD_BYTES)
    headers = {"Content-Type": "application/json", "If-Match": '"1"'}
    saved = client.put(url, content=content, headers=headers)
    assert saved.status_code == 200, saved.text

    def oversized():
        yield content
        yield b" "

    assert_error(client.put(url, content=oversized(), headers={**headers, "If-Match": '"2"'}))
    assert client.get(url).json() == saved.json()


def test_world_list_sorts_by_update(client, supabase):
    first = create_world(client, "First fixture")
    second = create_world(client, "Second fixture")
    first_id, second_id = (record["world"]["worldId"] for record in (first, second))
    with as_role(supabase, "service_role") as conn:
        for world_id, updated_at in (
            (first_id, "2026-12-02T20:00:00-05:00"), (second_id, "2026-12-03T00:00:00Z"),
        ):
            conn.execute("update app.worlds set updated_at = %s where id = %s", (updated_at, world_id))

    result = client.get(WORLDS).json()
    assert [item["worldId"] for item in result["items"]] == [first_id, second_id]
    assert result["items"][0]["updatedAt"] == "2026-12-03T01:00:00Z"
    assert [item["worldId"] for item in client.get(WORLDS, params={"limit": 1}).json()["items"]] == [first_id]


def test_world_atomic_write_keeps_original_after_replace_error(client, fixture_asset, monkeypatch):
    record = create_world(client)
    world_id = record["world"]["worldId"]
    url = f"{WORLDS}/{world_id}"
    asset_id, _, _ = fixture_asset()
    document = {**record["world"], "objects": [instance(asset_id), instance(asset_id)]}
    original = client.put(url, json=document, headers={"If-Match": '"1"'}).json()

    replace = worlds.WorldStore.replace

    def duplicate_after_validation(store, value, document):
        # The app has validated the request. A DB constraint fails after the old rows are deleted.
        document["objects"][1]["instanceId"] = document["objects"][0]["instanceId"]
        return replace(store, value, document)

    updated = {**document, "name": "Updated fixture", "objects": [instance(asset_id), instance(asset_id)]}
    with monkeypatch.context() as patch:
        patch.setattr(worlds.WorldStore, "replace", duplicate_after_validation)
        response = client.put(url, json=updated, headers={"If-Match": '"2"'})
    assert_error(response, 500, "INTERNAL")
    assert client.get(url).json() == original


def test_referenced_asset_lists_worlds_by_name_and_can_be_deleted_after_release(client, fixture_asset, own_storage_objects):
    asset_id, _, _ = fixture_asset()
    asset_url = f"{ASSETS}/{asset_id}"
    references = []
    documents = []
    for name in ("Z fixture", "A fixture"):
        document = create_world(client, name)["world"]
        document["objects"] = [instance(asset_id), instance(asset_id)]
        assert client.put(f"{WORLDS}/{document['worldId']}", json=document, headers={"If-Match": '"1"'}).status_code == 200
        references.append({"worldId": document["worldId"], "name": name})
        documents.append(document)
    assert assert_error(client.delete(asset_url), 409, "ASSET_IN_USE") == {"worlds": references[::-1]}
    assert client.delete(f"{WORLDS}/{documents[0]['worldId']}").status_code == 204
    assert assert_error(client.delete(asset_url), 409, "ASSET_IN_USE") == {"worlds": references[1:]}
    documents[1]["objects"] = []
    assert client.put(f"{WORLDS}/{documents[1]['worldId']}", json=documents[1], headers={"If-Match": '"2"'}).status_code == 200
    assert client.delete(asset_url).status_code == 204
    assert own_storage_objects("assets") == []
    assert_error(client.get(asset_url), 404, "NOT_FOUND")


@pytest.mark.parametrize("first", ["save", "delete"])
def test_save_and_asset_delete_cannot_leave_dangling_reference(client, fixture_asset, monkeypatch, first):
    document = create_world(client)["world"]
    asset_id, _, _ = fixture_asset()
    document["objects"] = [instance(asset_id)]
    world_url, asset_url = f"{WORLDS}/{document['worldId']}", f"{ASSETS}/{asset_id}"
    entered, release = Event(), Event()
    store = worlds.WorldStore if first == "save" else AssetStore
    method = "replace" if first == "save" else "delete"
    operation = getattr(store, method)

    def pause_before_commit(store, *args):
        result = operation(store, *args)
        entered.set()
        assert release.wait(timeout=5), "timed out waiting to release fixture mutation"
        return result

    monkeypatch.setattr(store, method, pause_before_commit)
    actions = {"save": lambda: client.put(world_url, json=document, headers={"If-Match": '"1"'}), "delete": lambda: client.delete(asset_url)}
    second = "delete" if first == "save" else "save"
    with ThreadPoolExecutor(max_workers=2) as executor:
        winner = executor.submit(actions[first])
        try:
            assert entered.wait(timeout=5), "fixture mutation did not reach the commit point"
            contender = executor.submit(actions[second])
            with pytest.raises(TimeoutError):
                contender.result(timeout=0.25)
        finally:
            release.set()
        responses = {first: winner.result(timeout=5), second: contender.result(timeout=5)}

    stored = client.get(world_url).json()["world"]
    if first == "save":
        assert responses["save"].status_code == 200
        assert_error(responses["delete"], 409, "ASSET_IN_USE")
        assert stored == document and client.get(asset_url).status_code == 200
    else:
        assert responses["delete"].status_code == 204
        assert assert_error(responses["save"]) == {"missingAssetIds": [asset_id]}
        assert stored["objects"] == []
        assert_error(client.get(asset_url), 404, "NOT_FOUND")


@pytest.mark.parametrize("invalid", ["missing", "json", "camera", "duplicate"])
def test_environment_catalog_must_be_valid_on_startup(tmp_path, fake_redis, monkeypatch, invalid):
    path = tmp_path / "environments.json"
    catalog = json.loads(worlds.ENVIRONMENT_CATALOG.read_bytes())
    if invalid == "json":
        path.write_bytes(b"invalid JSON fixture")
    elif invalid == "camera":
        catalog["environments"][0]["camera"]["position"] = [1, 2]
        path.write_text(json.dumps(catalog), encoding="utf-8")
    elif invalid == "duplicate":
        catalog["environments"].append(catalog["environments"][0])
        path.write_text(json.dumps(catalog), encoding="utf-8")
    monkeypatch.setattr(worlds, "ENVIRONMENT_CATALOG", path)
    error = {"missing": FileNotFoundError, "json": ValueError, "camera": ValidationError, "duplicate": ValueError}[invalid]
    with pytest.raises(error):
        create_app(Settings(), redis=fake_redis)
