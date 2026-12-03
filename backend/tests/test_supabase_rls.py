from uuid import uuid4

import pytest
from psycopg import errors, sql

from backend.tests.supabase_fixtures import as_role, headers, supabase, supabase_http, users

pytestmark = pytest.mark.supabase

ASSET = """
insert into app.assets (id, owner_id, name, metadata, quality, gaussian_count, file_size_bytes)
values (%s, %s, 'fixture asset', '{}', 'low', 1, 1)
"""
WORLD = """
insert into app.worlds (id, owner_id, name, environment_id, camera, settings)
values (%s, %s, 'fixture world', 'env.room', '{}', '{}')
"""
OBJECT = """
insert into app.world_objects
(world_id, instance_id, asset_id, name, position, rotation, scale, visible, locked, sort_order)
values (%s, %s, %s, 'fixture object', '{0,0,0}', '{0,0,0,1}', '{1,1,1}', true, false, 0)
"""


@pytest.fixture
def rows(supabase, users):
    a, b = users
    asset, a_world, b_world, instance = [uuid4() for _ in range(4)]
    with as_role(supabase, "service_role") as conn:
        conn.execute(ASSET, (asset, a.id))
        conn.execute(WORLD, (a_world, a.id))
        conn.execute(WORLD, (b_world, b.id))
        conn.execute(OBJECT, (a_world, instance, asset))
    try:
        yield asset, a_world, b_world, instance
    finally:
        with as_role(supabase, "service_role") as conn:
            conn.execute("delete from app.worlds where id in (%s, %s)", (a_world, b_world))
            conn.execute("delete from app.assets where id = %s", (asset,))


@pytest.mark.parametrize("table,key,value,column", [
    ("assets", "id", 0, "name"),
    ("worlds", "id", 1, "name"),
    ("world_objects", "instance_id", 3, "name"),
    ("profiles", "id", None, "display_name"),
])
def test_rls_hides_other_users_rows(supabase, users, rows, table, key, value, column):
    a, b = users
    row_id = a.id if value is None else rows[value]
    table_id = sql.Identifier("app", table)
    predicate = sql.SQL("{} = %s").format(sql.Identifier(key))
    select = sql.SQL("select * from {} where {}").format(table_id, predicate)
    with as_role(supabase, "authenticated", a) as conn:
        assert str(conn.execute("select auth.uid()").fetchone()[0]) == a.id
        result = conn.execute(select, (row_id,)).fetchone()
        assert result is not None
        if table == "profiles":
            assert result[1] == a.email.split("@")[0]
    with as_role(supabase, "authenticated", b) as conn:
        assert conn.execute(select, (row_id,)).fetchone() is None
        update = sql.SQL("update {} set {} = 'foreign update' where {}").format(
            table_id, sql.Identifier(column), predicate,
        )
        assert conn.execute(update, (row_id,)).rowcount == 0
        delete = sql.SQL("delete from {} where {}").format(table_id, predicate)
        if table == "profiles":
            with pytest.raises(errors.InsufficientPrivilege), conn.transaction():
                conn.execute(delete, (row_id,))
        else:
            assert conn.execute(delete, (row_id,)).rowcount == 0


def test_rls_blocks_foreign_asset_and_restricts_asset_columns(supabase, users, rows):
    a, b = users
    asset, _, b_world, _ = rows
    with as_role(supabase, "authenticated", b) as conn:
        with pytest.raises(errors.InsufficientPrivilege), conn.transaction():
            conn.execute(OBJECT, (b_world, uuid4(), asset))
        own_world = conn.execute("select id from app.worlds where id = %s", (b_world,)).fetchone()
        assert own_world == (b_world,)

    with as_role(supabase, "authenticated", a) as conn:
        with pytest.raises(errors.InsufficientPrivilege), conn.transaction():
            conn.execute(ASSET, (uuid4(), a.id))
        for column in ("id", "owner_id", "metadata", "quality", "gaussian_count", "file_size_bytes", "created_at"):
            ident = sql.Identifier(column)
            query = sql.SQL("update app.assets set {} = {} where id = %s").format(ident, ident)
            with pytest.raises(errors.InsufficientPrivilege), conn.transaction():
                conn.execute(query, (asset,))
        assert conn.execute("update app.assets set name = 'renamed' where id = %s", (asset,)).rowcount == 1


@pytest.mark.parametrize("table", ["profiles", "assets", "worlds", "world_objects"])
def test_anon_has_no_app_privileges(supabase, table):
    with as_role(supabase, "anon") as conn:
        assert conn.execute("select has_schema_privilege('app', 'USAGE')").fetchone() == (False,)
    with as_role(supabase, "service_role") as conn:
        for privilege in ("SELECT", "INSERT", "UPDATE", "DELETE"):
            assert not conn.execute(
                "select has_table_privilege('anon', %s, %s)", (f"app.{table}", privilege)
            ).fetchone()[0]


@pytest.mark.parametrize("table", ["profiles", "assets", "worlds", "world_objects"])
@pytest.mark.parametrize("authenticated", [False, True])
def test_data_api_excludes_app(supabase, supabase_http, users, table, authenticated):
    auth = headers(supabase["anon"], users[0].token if authenticated else None)
    read = supabase_http.get(f"/rest/v1/{table}", headers={**auth, "Accept-Profile": "app"})
    write = supabase_http.post(f"/rest/v1/{table}", headers={**auth, "Content-Profile": "app"}, json={})
    for response in (read, write):
        assert response.status_code == 404
        assert response.json()["message"] == "no Route matched with those values"


@pytest.mark.parametrize("bucket,limit", [("uploads", 20000000), ("assets", 64000000)])
def test_private_storage_denies_direct_access(supabase, supabase_http, users, bucket, limit):
    a, b = users
    with as_role(supabase, "service_role") as conn:
        assert conn.execute(
            "select public, file_size_limit from storage.buckets where id = %s", (bucket,),
        ).fetchone() == (False, limit)
    path = f"/storage/v1/object/{bucket}/{a.id}/{uuid4()}/fixture.png"
    service = headers(supabase["service"])
    assert supabase_http.post(path, headers=service, content=b"storage fixture").is_success
    try:
        for token in (None, a.token, b.token):
            auth = headers(supabase["anon"], token)
            read = supabase_http.get(path.replace("/object/", "/object/authenticated/"), headers=auth)
            assert read.status_code in (400, 401, 403, 404)
            write = supabase_http.post(path.replace("fixture.png", "blocked.png"), headers=auth, content=b"denied")
            assert write.status_code in (400, 401, 403, 404)
        signed = supabase_http.post(
            path.replace("/object/", "/object/sign/"), headers=service, json={"expiresIn": 10},
        )
        assert signed.status_code == 200
        signed_path = "/storage/v1" + signed.json()["signedURL"]
        download = supabase_http.get(signed_path, headers={"Origin": "http://127.0.0.1:5173"})
        assert download.content == b"storage fixture"
        assert download.headers["access-control-allow-origin"] in ("*", "http://127.0.0.1:5173")
    finally:
        supabase_http.delete(path, headers=service).raise_for_status()
