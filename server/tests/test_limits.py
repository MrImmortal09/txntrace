import json

import pytest
from starlette.requests import Request

from app import limits
from app.limits import Limit, visitor_ip


def visitor(host, **headers):
    raw = [(k.replace("_", "-").encode(), v.encode()) for k, v in headers.items()]
    return visitor_ip(Request({"type": "http", "client": (host, 1), "headers": raw}))


def test_visitor_ip():
    # Through Cloudflare, which says who it was.
    assert visitor("162.158.10.1", cf_connecting_ip="49.36.1.2") == "49.36.1.2"
    assert visitor("2606:4700::1", cf_connecting_ip="49.36.1.2") == "49.36.1.2"
    # Straight to the VM, claiming to be someone else.
    assert visitor("45.33.32.156", cf_connecting_ip="49.36.1.2", x_forwarded_for="49.36.1.2") == "45.33.32.156"
    assert visitor("162.158.10.1", cf_connecting_ip="nonsense") == "162.158.10.1"
    # One line's whole /64 is one visitor.
    assert visitor("2409:4000:1:2:aaaa::1") == visitor("2409:4000:1:2:bbbb::9") == "2409:4000:1:2::/64"
    assert visitor("::ffff:49.36.1.2") == "49.36.1.2"
    # nginx that doesn't say who it's for: unknown, not one visitor for everybody.
    assert visitor("127.0.0.1", cf_connecting_ip="49.36.1.2") is None
    assert visitor("192.168.1.20") is None
    assert visitor("testclient") is None


def test_limit_starts_again_when_its_time_is_up(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(limits.time, "monotonic", lambda: now[0])
    limit = Limit(2, 60)
    assert [limit.wait("a"), limit.wait("a"), limit.wait("a"), limit.wait("b")] == [0, 0, 60, 0]
    now[0] += 45
    assert limit.wait("a") == 15
    now[0] += 15
    assert limit.wait("a") == 0
    assert list(limit.counts) == ["a"], "nothing is kept from the last stretch"


def test_requests_per_user_and_per_address(client, user):
    a, b = user("9000000002"), user("9000000003")
    assert {client.get("/api/cards", headers=a).status_code for _ in range(120)} == {200}
    refused = client.get("/api/cards", headers=a)
    assert refused.status_code == 429
    assert refused.json()["detail"] == "Too many requests. Try again in 1 minute."
    assert 0 < int(refused.headers["retry-after"]) <= 60
    # Behind the same carrier address, someone else is still served, signed in or not.
    assert client.get("/api/cards", headers=b).status_code == 200
    assert client.get("/api/version").status_code == 200

    assert {client.get("/api/version").status_code for _ in range(299)} == {200}
    assert client.get("/api/version").status_code == 429
    # A made-up token doesn't earn a count of its own.
    assert client.get("/api/version", headers={"Authorization": "Bearer made.up.token"}).status_code == 429


def test_guesses_at_codes_are_counted_by_address_whoever_is_signed_in(client, user):
    a, b = user("9000000002"), user("9000000003")
    guess = lambda headers: client.post(
        "/api/auth/verify-otp", json={"phone": "9812345678", "otp": "111111"}, headers=headers
    ).status_code
    assert {guess(a) for _ in range(60)} | {guess(b) for _ in range(40)} == {401}
    assert guess(a) == guess(b) == guess({}) == 429


def test_a_few_syncs_backups_and_restores_in_a_row_are_let_through(client, user):
    a = user("9000000002")
    sync = [
        ("GET", "/api/transactions/export", None), ("GET", "/api/cards/export", None),
        ("POST", "/api/contacts/sync", {"contacts": []}), ("POST", "/api/splits/sync", {"splits": []}),
        ("POST", "/api/settlements/sync", {"settlements": []}), ("GET", "/api/splits/export", None),
        ("GET", "/api/settlements/export", None),
    ]
    restore = [("GET", f"/api/{path}", None) for path in (
        "transactions/export", "cards/export", "card-history/export", "splits/export", "settlements/export")]
    backup = [("GET", "/api/backup/status", None), ("POST", "/api/backup/upload", {"overwrite": True})]
    for method, path, body in (sync + restore + backup) * 5:
        assert client.request(method, path, json=body, headers=a).status_code == 200, path


def test_a_backup_of_years_is_accepted(client, user):
    a = user("9000000002")
    rows = [
        {"id": f"sms_ref_{i}", "bank": "HDFC Bank", "amount": 460, "type": "debit", "merchant_raw": "SWIGGY",
         "date": "2026-10-12T01:55:33.000Z", "source": "sms", "sms_body": "Spent Rs.460 On HDFC Bank Card. " * 25}
        for i in range(15_000)
    ]
    body = json.dumps({"overwrite": True, "transactions": rows}).encode()
    assert limits.MAX_BODY < len(body) < limits.MAX_BACKUP, "bigger than any other request may be"
    answer = client.post("/api/backup/upload", content=body, headers={**a, "Content-Type": "application/json"})
    assert answer.json()["transactions_count"] == 15_000
    assert len(client.get("/api/transactions/export", headers=a).json()["transactions"]) == 15_000


@pytest.mark.parametrize("chunked", [False, True])
def test_size_limits(client, user, chunked):
    headers = {"Content-Type": "application/json"}
    a = {**user("9000000002"), **headers}

    def post(path, size, who):
        body = b'{"x": "' + b"a" * size + b'"}'
        # Without a Content-Length, what arrives has to be counted.
        content = (body[i:i + 65536] for i in range(0, len(body), 65536)) if chunked else body
        return client.post(path, content=content, headers=who).status_code

    assert post("/api/splits/sync", limits.MAX_BODY - 100, a) == 200
    assert post("/api/splits/sync", limits.MAX_BODY, a) == 413
    assert post("/api/backup/upload", limits.MAX_BODY, a) == 200
    assert post("/api/backup/upload", limits.MAX_BACKUP, a) == 413
    # Nobody signed in: refused before the body is read into memory.
    assert post("/api/backup/upload", limits.MAX_SIGNED_OUT, headers) == 401
    assert post("/api/auth/request-otp", limits.MAX_SIGNED_OUT, headers) == 401


def test_headers(client, user):
    for path in ("/login", "/privacy", "/api/version", "/api/cards"):
        headers = client.get(path).headers
        assert headers["x-content-type-options"] == "nosniff"
        assert headers["x-frame-options"] == "DENY"
        assert headers["cache-control"] == "no-store"
        assert "frame-ancestors 'none'" in headers["content-security-policy"]
    assert "cache-control" not in client.get("/static/app.js").headers
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client.get(path).status_code == 404
