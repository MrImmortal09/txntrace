"""The tests empty the Postgres named by TEST_DB, so it has to be on this
machine. Every setting is given here: one left out would be read from the real
.env next to the app, which has the live database and WhatsApp key in it."""

import os
from urllib.parse import urlparse

import pytest

TEST_DB = os.environ.get("TEST_DB", "")
if urlparse(TEST_DB).hostname not in ("localhost", "127.0.0.1"):
    pytest.exit("Set TEST_DB to a spare Postgres on this machine: postgresql://localhost/txntrace_test", 2)

ADMIN = "9000000001"
REVIEWER = "0123456789"

os.environ.update(
    DB=TEST_DB,
    JWT_SECRET="t" * 64,
    WA_SERVER_URL="http://whatsapp.invalid",
    WA_API_KEY="test",
    ADMIN_PHONES=ADMIN,
    REVIEW_PHONE=REVIEWER,
    REVIEW_CODE="424242",
    API_NINJAS_KEY="",
)

import httpx
import jwt
from fastapi.testclient import TestClient

from app import limits, main
from app.db import get_db

TABLES = (
    "users, transactions, splits, settlements, contacts, cards, reward_entries, card_statements, "
    "parse_reports, otp_requests, server_secrets"
)


class WhatsApp:
    """Stands in for the WhatsApp server. `answer` is a status, or an exception to raise."""

    def __init__(self):
        self.sent: list[str] = []
        self.answer: int | Exception = 200

    def __call__(self, **_):
        return self

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return None

    async def post(self, url, headers, json):
        if isinstance(self.answer, Exception):
            raise self.answer
        if self.answer == 200:
            self.sent.append(json["chatId"])
        return httpx.Response(self.answer, text="key=super-secret at 10.0.0.5")


@pytest.fixture
def whatsapp(monkeypatch):
    fake = WhatsApp()
    monkeypatch.setattr(main.httpx, "AsyncClient", fake)
    return fake


@pytest.fixture
def client(whatsapp):
    with TestClient(main.app, client=("49.36.10.20", 5000), raise_server_exceptions=False) as c:
        with get_db() as conn:
            conn.execute(f"TRUNCATE {TABLES}")
        main.OTP_STORE.clear()
        for limit in (limits.SIGNED_IN, limits.SIGNED_OUT, *limits.BY_PATH.values()):
            limit.counts.clear()
        yield c


@pytest.fixture
def user(client):
    """user("9000000002") adds an account and gives the headers the app would send for it."""

    def add(phone: str) -> dict:
        with get_db() as conn:
            conn.execute("INSERT INTO users (id, phone) VALUES (%s, %s) ON CONFLICT DO NOTHING", (f"user_{phone}", phone))
        # No exp and no other claim, exactly what every released app holds.
        return {"Authorization": "Bearer " + jwt.encode({"user_id": f"user_{phone}"}, main.JWT_SECRET, "HS256")}

    return add
