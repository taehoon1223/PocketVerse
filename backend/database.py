import json
from contextlib import contextmanager
from typing import Iterator

import psycopg
from psycopg.rows import dict_row


@contextmanager
def user_transaction(db_url: str, claims: dict) -> Iterator[psycopg.Connection]:
    with psycopg.connect(db_url, connect_timeout=3, row_factory=dict_row) as conn:
        conn.execute("set local role authenticated")
        conn.execute("select set_config('request.jwt.claims', %s, true)", (json.dumps(claims),))
        yield conn


@contextmanager
def shared_snapshot(db_url: str) -> Iterator[psycopg.Connection]:
    with psycopg.connect(db_url, connect_timeout=3, row_factory=dict_row) as conn:
        conn.execute("set transaction isolation level repeatable read read only")
        conn.execute("set local role service_role")
        yield conn
