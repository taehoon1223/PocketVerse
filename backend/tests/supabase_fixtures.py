import os
from contextlib import contextmanager
from dataclasses import dataclass
from uuid import uuid4

import httpx
import psycopg
import pytest
from dotenv import dotenv_values

from backend.config import REPO_ROOT


@dataclass(frozen=True)
class TestUser:
    id: str
    token: str
    email: str


@pytest.fixture(scope="session")
def supabase():
    local = dotenv_values(REPO_ROOT / ".env")

    def value(name, default=None):
        return os.environ.get(name) or local.get(name) or default

    settings = {
        "url": value("POCKETVERSE_SUPABASE_URL", "http://127.0.0.1:54321"),
        "anon": value("POCKETVERSE_SUPABASE_ANON_KEY"),
        "service": value("POCKETVERSE_SUPABASE_SERVICE_ROLE_KEY"),
        "db": value("POCKETVERSE_SUPABASE_DB_URL"),
        "jwt": value("POCKETVERSE_SUPABASE_JWT_SECRET"),
    }
    if not all(settings.values()):
        pytest.fail("Start local Supabase with scripts/start-supabase.ps1 to configure .env.")
    return settings


@pytest.fixture(scope="session")
def supabase_http(supabase):
    with httpx.Client(base_url=supabase["url"], timeout=10, trust_env=False) as client:
        yield client


def headers(apikey, token=None):
    return {"apikey": apikey, **({"Authorization": f"Bearer {token or apikey}"} if token or apikey.startswith("eyJ") else {})}


@pytest.fixture(scope="session")
def users(supabase, supabase_http):
    accounts = []
    try:
        for _ in range(2):
            email = f"fixture-{uuid4().hex}@example.com"
            password = f"fixture-{uuid4().hex}"
            response = supabase_http.post(
                "/auth/v1/signup", headers=headers(supabase["anon"]),
                json={"email": email, "password": password},
            )
            assert response.status_code == 200, response.status_code
            data = response.json()
            accounts.append(TestUser(data["user"]["id"], data["access_token"], email))
            login = supabase_http.post(
                "/auth/v1/token?grant_type=password", headers=headers(supabase["anon"]),
                json={"email": email, "password": password},
            )
            assert login.status_code == 200
            assert login.json()["user"]["id"] == accounts[-1].id
        yield accounts
    finally:
        for user in accounts:
            with psycopg.connect(supabase["db"]) as conn:
                conn.execute("delete from app.worlds where owner_id = %s", (user.id,))
            supabase_http.delete(f"/auth/v1/admin/users/{user.id}", headers=headers(supabase["service"]))


@contextmanager
def as_role(supabase, role, user=None):
    with psycopg.connect(supabase["db"]) as conn:
        conn.execute(f"set local role {role}")  # Fixed test roles only.
        if user is not None:
            conn.execute("select set_config('request.jwt.claims', %s, true)", (f'{{"sub":"{user.id}"}}',))
        yield conn
