from hashlib import sha256
from email.utils import parsedate_to_datetime
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from time import monotonic, sleep

import jwt
import pytest
from fastapi.testclient import TestClient

from backend.database import user_transaction
from backend.storage import AssetStore, Storage
from backend.tests.test_api import API, ASSETS, GENERATIONS, assert_error, upload
from backend.tests.test_worlds import WORLDS, create_world, instance

pytestmark = pytest.mark.supabase


@pytest.mark.parametrize("invalid", ["expired", "signature", "audience", "issuer", "malformed", "claims"])
def test_rejects_invalid_jwt(client, supabase, users, invalid):
    secret = supabase["jwt"]
    claims = {
        "exp": datetime.now(timezone.utc) + timedelta(minutes=1),
        "aud": "authenticated", "iss": supabase["url"] + "/auth/v1",
        "sub": users[0].id, "role": "authenticated",
    }
    if invalid == "expired":
        claims["exp"] = datetime.now(timezone.utc) - timedelta(minutes=1)
    elif invalid == "signature":
        secret = "fixture-forged-key-for-negative-test"
    elif invalid == "audience":
        claims["aud"] = "different-audience"
    elif invalid == "issuer":
        claims["iss"] = "http://127.0.0.1:54321/another-service"
    elif invalid == "claims":
        claims["exp"] = []
    token = "this.is.malformed" if invalid == "malformed" else jwt.encode(claims, secret, algorithm="HS256")
    response = client.get(ASSETS, headers={"Authorization": f"Bearer {token}"})
    assert_error(response, 401, "UNAUTHORIZED")
    assert response.json()["error"]["message"] == "\ub2e4\uc2dc \ub85c\uadf8\uc778\ud574 \uc8fc\uc138\uc694"
    assert response.headers["www-authenticate"] == "Bearer"


def test_user_isolation_and_missing_auth(client, auth_headers, image_bytes, fixture_asset):
    asset_id, _, _ = fixture_asset()
    record = create_world(client)
    world_id = record["world"]["worldId"]
    accepted = upload(client, image_bytes(), mode="synthetic")
    assert accepted.status_code == 202
    job_id = accepted.json()["jobId"]
    by_id = [
        ("GET", f"{GENERATIONS}/{job_id}", {}),
        ("DELETE", f"{GENERATIONS}/{job_id}", {}),
        ("GET", f"{ASSETS}/{asset_id}", {}),
        ("PATCH", f"{ASSETS}/{asset_id}", {"json": {"name": "forbidden"}}),
        ("DELETE", f"{ASSETS}/{asset_id}", {}),
        ("GET", f"{WORLDS}/{world_id}", {}),
        ("PUT", f"{WORLDS}/{world_id}", {"json": record["world"]}),
        ("PATCH", f"{WORLDS}/{world_id}", {"json": {"name": "forbidden"}}),
        ("DELETE", f"{WORLDS}/{world_id}", {}),
        ("POST", f"{WORLDS}/{world_id}/share", {}),
        ("DELETE", f"{WORLDS}/{world_id}/share", {}),
        *(("GET", f"{ASSETS}/{asset_id}/{kind}", {}) for kind in ("ply", "preview", "thumbnail")),
    ]
    anonymous = TestClient(client.app, follow_redirects=False)
    for method, route, kwargs in by_id:
        assert_error(anonymous.request(method, route, **kwargs), 401, "UNAUTHORIZED")
        assert_error(client.request(method, route, headers=auth_headers[1], **kwargs), 404, "NOT_FOUND")
    for method, route in (
        ("GET", ASSETS), ("GET", WORLDS), ("POST", WORLDS), ("POST", GENERATIONS),
        ("GET", f"{API}/system/gpu"), ("GET", f"{API}/docs"), ("GET", f"{API}/openapi.json"),
    ):
        assert_error(anonymous.request(method, route), 401, "UNAUTHORIZED")
    invalid_json = anonymous.post(WORLDS, content=b"{", headers={"Content-Type": "application/json"})
    assert_error(invalid_json, 401, "UNAUTHORIZED")
    assert anonymous.get(f"{API}/health").status_code == 200
    assert client.get(ASSETS, headers=auth_headers[1]).json() == {"items": []}
    assert client.get(WORLDS, headers=auth_headers[1]).json() == {"items": []}
    own = client.post(WORLDS, headers=auth_headers[1], json={"name": "B fixture", "environmentId": "env.desk"})
    assert own.status_code == 201
    document = {**own.json()["world"], "objects": [instance(asset_id)]}
    rejected = client.put(
        f"{WORLDS}/{document['worldId']}", headers={**auth_headers[1], "If-Match": '"1"'}, json=document,
    )
    assert_error(rejected, 422, "VALIDATION_ERROR")
    assert rejected.json()["error"]["details"] == {"missingAssetIds": [asset_id]}
    assert client.get(f"{GENERATIONS}/{job_id}").json()["status"] == "queued"
    assert client.get(f"{ASSETS}/{asset_id}").status_code == 200
    assert client.get(f"{WORLDS}/{world_id}").json() == record


def test_share_returns_only_referenced_assets_and_can_be_revoked(client, fixture_asset, auth_headers):
    asset_id, meta, ply = fixture_asset()
    unreferenced, _, _ = fixture_asset()
    world = create_world(client)["world"]
    world["objects"] = [instance(asset_id), instance(asset_id)]
    route = f"{WORLDS}/{world['worldId']}"
    assert client.put(route, json=world, headers={"If-Match": '"1"'}).status_code == 200
    share = client.post(f"{route}/share")
    assert share.status_code == 200
    link = share.json()
    assert link["url"] == f"/s/{link['token']}"
    assert len(link["token"]) == 43
    assert client.post(f"{route}/share").json() == link
    assert client.get(route).json()["share"] == link

    anonymous = TestClient(client.app)
    shared_route = f"{API}/shared/{link['token']}"
    response = anonymous.get(shared_route)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.json()["world"] == world
    assets = response.json()["assets"]
    assert set(assets) == {asset_id}
    entry = assets[asset_id]
    assert set(entry) == {"name", "normalization", "urls"}
    assert entry["name"] == meta["name"] and entry["normalization"] == meta["normalization"]
    other_world = client.post(WORLDS, headers=auth_headers[1], json={"name": "fixture", "environmentId": "env.desk"})
    other_token = client.post(f"{WORLDS}/{other_world.json()['world']['worldId']}/share", headers=auth_headers[1]).json()["token"]
    for kind, expected, mime in (("ply", ply, "application/octet-stream"), ("preview", b"preview fixture", "image/png"),
                                 ("thumbnail", b"thumbnail fixture", "image/webp")):
        url = entry["urls"][kind]
        assert url == f"{shared_route}/assets/{asset_id}/{kind}"
        file = anonymous.get(url, follow_redirects=False)
        assert file.status_code == 200 and file.headers["content-type"] == mime
        assert file.headers["cache-control"] == "no-store" and int(file.headers["content-length"]) == len(expected)
        digest = sha256(file.content).hexdigest()
        assert digest == sha256(expected).hexdigest()
        if kind == "ply":
            assert file.headers["etag"] == f'"{digest}"' and file.headers["x-content-sha256"] == digest
        else:
            assert "etag" not in file.headers and "x-content-sha256" not in file.headers
        for reply in (file, response):
            wire = reply.content + str(dict(reply.headers)).encode()
            assert meta["ownerId"].encode() not in wire and b"/storage/v1" not in wire
        assert_error(anonymous.get(url.replace(asset_id, unreferenced)), 404, "NOT_FOUND")
        assert_error(anonymous.get(url.replace(link["token"], other_token)), 404, "NOT_FOUND")
    assert set(anonymous.get(shared_route, params={"assetId": unreferenced}).json()["assets"]) == {asset_id}

    assert client.delete(f"{route}/share").status_code == 204
    for url in entry["urls"].values():
        assert_error(anonymous.get(url), 404, "NOT_FOUND")
    assert client.get(route).json()["share"] is None
    assert_error(anonymous.get(shared_route), 404, "NOT_FOUND")


def test_if_match_required_and_concurrent_updates_conflict(client):
    document = create_world(client)["world"]
    route = f"{WORLDS}/{document['worldId']}"
    assert_error(client.put(route, json=document), 422, "VALIDATION_ERROR")

    def save(name):
        return client.put(route, json={**document, "name": name}, headers={"If-Match": '"1"'})

    with ThreadPoolExecutor(max_workers=2) as executor:
        responses = sorted(executor.map(save, ("First fixture", "Second fixture")), key=lambda item: item.status_code)
    saved, conflict = responses
    assert saved.status_code == 200 and saved.headers["ETag"] == '"2"'
    assert saved.json()["revision"] == 2
    assert_error(conflict, 409, "WORLD_CONFLICT")
    assert conflict.json()["error"]["details"] == {"revision": 2}
    assert client.get(route).json() == saved.json()


def test_storage_rejects_expired_signed_url(fixture_asset, supabase, supabase_http, users):
    asset_id, _, data = fixture_asset()
    with user_transaction(supabase["db"], {"sub": users[0].id}) as conn:
        asset = AssetStore(conn).get(asset_id)
    storage = Storage(supabase["url"], supabase["service"])
    try:
        urls, expires = storage.sign(asset, "ply", ttl=2)
    finally:
        storage.client.close()
    download = supabase_http.get(urls["ply"])
    assert download.content == data
    server_time = parsedate_to_datetime(download.headers["date"])
    assert 0 <= (expires - server_time).total_seconds() <= 2
    # Kong's Date has whole-second precision and can differ slightly from
    # Storage's signing clock. Observe expiry on the server with a bounded wait.
    deadline = monotonic() + 8
    while monotonic() < deadline:
        sleep(0.2)
        response = supabase_http.get(urls["ply"])
        if response.status_code in (400, 401, 403):
            error = response.json()
            assert error["code"] == "InvalidJWT" and '"exp" claim' in error["message"]
            return
        assert response.status_code == 200
    pytest.fail("Storage continued to accept the 2-second signed URL.", pytrace=False)
