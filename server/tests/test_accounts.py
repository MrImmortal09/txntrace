import re

import jwt
import pytest

from app import main
from app.db import get_db, init_db

from .conftest import ADMIN

TXN = {"id": "sms_ref_412345678901", "bank": "HDFC Bank", "amount": 500, "type": "debit", "merchant_raw": "Clinic", "date": "2026-01-02"}
SPLIT = {"id": "split_1", "transaction_id": TXN["id"], "contact_id": "7", "contact_name": "Asha", "amount_owed": 500, "original_amount": 500, "settled": 0, "txn_amount": 500}
SETTLEMENT = {"id": "settle_1", "contact_id": "7", "contact_name": "Asha", "amount": 500, "unapplied_amount": 0, "date": "2026-01-02", "created_at": "2026-01-02"}
CARD = {"id": "card_1", "name": "Regalia", "bank": "hdfc", "last4": "4230"}
REWARD = {"id": "rwd_1", "card_id": "card_1", "kind": "earned", "units": 10}
STATEMENT = {"id": "stmt_1", "card_id": "card_1", "billed_amount": 900}
CONTACT = {"id": "7", "name": "Asha"}
BACKUP = {
    "overwrite": True, "transactions": [TXN], "splits": [SPLIT], "settlements": [SETTLEMENT], "cards": [CARD],
    "reward_entries": [REWARD], "card_statements": [STATEMENT], "contacts": [CONTACT],
}


@pytest.fixture
def pair(user):
    return user("9000000002"), user("9000000003")


def held(client, who):
    get = lambda path: client.get(path, headers=who).json()
    return {
        **get("/api/transactions/export"), **get("/api/splits/export"), **get("/api/settlements/export"),
        **get("/api/cards/export"), **get("/api/card-history/export"), **get("/api/contacts"),
    }


def test_two_people_can_hold_the_same_ids(client, pair):
    a, b = pair
    changed = {k: [{**v[0], **({"amount": 9} if "amount" in v[0] else {"name": "Ravi"} if "name" in v[0] else {})}]
               if isinstance(v, list) else v for k, v in BACKUP.items()}
    client.post("/api/backup/upload", headers=a, json=BACKUP)
    before = held(client, a)
    assert all(len(rows) == 1 for rows in before.values())

    for overwrite in (True, False):
        assert client.post("/api/backup/upload", headers=b, json={**changed, "overwrite": overwrite}).status_code == 200
        assert all(len(rows) == 1 for rows in held(client, b).values()), "b's own rows were all saved"
    assert held(client, b)["transactions"][0]["amount"] == 9
    assert held(client, a) == before


def test_sync_never_reaches_another_account(client, pair):
    a, b = pair
    client.post("/api/backup/upload", headers=a, json=BACKUP)
    before = held(client, a)
    for path, body in (
        ("/api/splits/sync", {"splits": [{**SPLIT, "amount_owed": 0, "settled": 1}]}),
        ("/api/settlements/sync", {"settlements": [{**SETTLEMENT, "unapplied_amount": 99999}]}),
        ("/api/contacts/sync", {"contacts": [{"id": "7", "name": "Ravi"}]}),
    ):
        assert client.post(path, headers=b, json=body).status_code == 200, path
    assert held(client, a) == before
    # Sent again, it updates the sender's own.
    client.post("/api/splits/sync", headers=b, json={"splits": [{**SPLIT, "amount_owed": 120}]})
    assert [s["amount_owed"] for s in held(client, b)["splits"]] == [120]


def test_other_routes_never_reach_another_account(client, pair):
    a, b = pair
    client.post("/api/backup/upload", headers=a, json=BACKUP)
    before = held(client, a)
    assert client.put(f"/api/transactions/{TXN['id']}", headers=b, json={"note": "x"}).status_code == 404
    assert client.put("/api/cards/card_1", headers=b, json={"name": "x"}).status_code == 404
    assert client.delete("/api/cards/card_1", headers=b).status_code == 404
    assert client.post("/api/admin/clear-db", headers=b, json={"confirm": "CLEAR"}).status_code == 200
    assert client.delete("/api/account", headers=b).status_code == 200
    assert held(client, a) == before
    assert client.get("/api/cards", headers=b).status_code == 401, "a deleted account's token stops working"


def test_a_restart_never_copies_from_another_account(client, pair):
    a, b = pair
    client.post("/api/backup/upload", headers=a, json=BACKUP)
    client.post("/api/splits/sync", headers=b, json={"splits": [{"id": "s", "transaction_id": TXN["id"], "contact_id": "1"}]})
    client.post("/api/splits/sync", headers=a, json={"splits": [{"id": "s", "transaction_id": TXN["id"], "contact_id": "1"}]})
    init_db()
    read = lambda who: [(s["txn_merchant"], s["txn_amount"]) for s in held(client, who)["splits"] if s["id"] == "s"]
    assert read(b) == [(None, None)]
    assert read(a) == [("Clinic", 500)]


def test_a_database_from_before_moves_over_with_its_rows(client, pair):
    a, b = pair
    tables = ("transactions", "splits", "settlements", "contacts", "cards", "reward_entries", "card_statements")
    client.post("/api/backup/upload", headers=a, json=BACKUP)
    with get_db() as conn:
        for table in tables:
            conn.execute(f"DROP INDEX {table}_user_id_id")
            conn.execute(f"ALTER TABLE {table} ADD PRIMARY KEY (id)")
        conn.execute("DROP TABLE otp_requests, server_secrets")
        conn.execute("INSERT INTO transactions (id, amount) VALUES ('from_before_users', 1), ('and_another', 2)")
    before = held(client, a)
    init_db()
    init_db()
    assert held(client, a) == before
    assert client.post("/api/backup/upload", headers=b, json=BACKUP).status_code == 200
    assert len(held(client, b)["transactions"]) == 1


def test_only_an_admin_can_import_statements(client, user, pair):
    csv = {"file": ("a.csv", b"Date,Description,Amount\n01/01/2026,Tea,5\n")}
    rows = {"bank": "SBI", "rows": [{"date": "2026-01-01", "amount": 5, "type": "debit"}]}
    client.post("/api/backup/upload", headers=pair[0], json=BACKUP)
    split = (f"/api/transactions/{TXN['id']}/splits", {"splits": [{"contact_id": "1", "amount_owed": 5}]})
    assert client.post("/api/statements/parse", files=csv).status_code == 401
    assert client.post("/api/statements/parse", headers=pair[0], files=csv).status_code == 404
    assert client.post("/api/transactions", headers=pair[0], json=rows).status_code == 404
    assert client.post(split[0], headers=pair[0], json=split[1]).status_code == 404

    admin = user(ADMIN)
    assert client.post("/api/statements/parse", headers=admin, files=csv).json()["rows"][0]["merchant"] == "Tea"
    assert client.post("/api/transactions", headers=admin, json=rows).json() == {"imported": 1, "skipped_duplicates": 0}
    assert client.post("/api/transactions", headers=admin, json=rows).json() == {"imported": 0, "skipped_duplicates": 1}
    client.post("/api/backup/upload", headers=admin, json={"transactions": [{**TXN, "id": "t2"}]})
    assert len(client.post("/api/transactions/t2/splits", headers=admin, json=split[1]).json()["created"]) == 1


@pytest.mark.parametrize("published", ["", "txntrace_super_secret", "your_super_secret_jwt_key"])
def test_a_published_secret_signs_nothing(client, user, monkeypatch, published):
    user(ADMIN)
    monkeypatch.setattr(main, "JWT_SECRET", published)
    main._startup()
    made = main.JWT_SECRET
    assert len(made) == 64
    if published:
        forged = jwt.encode({"user_id": f"user_{ADMIN}"}, published, "HS256")
        assert client.get("/api/cards", headers={"Authorization": f"Bearer {forged}"}).status_code == 401
    assert client.get("/api/cards", headers=user(ADMIN)).status_code == 200
    # Kept across restarts, or each one would sign everyone out.
    monkeypatch.setattr(main, "JWT_SECRET", published)
    main._startup()
    assert main.JWT_SECRET == made


def test_a_secret_of_your_own_is_left_alone(client, monkeypatch):
    for own in ("short but private", "t" * 64):
        monkeypatch.setattr(main, "JWT_SECRET", own)
        main._startup()
        assert main.JWT_SECRET == own


def test_pages_escape_what_other_people_wrote(client, user):
    bad = "<img src=x onerror=alert(1)>"
    client.post("/api/parse-reports", headers=user("9000000002"), json={"sms_body": bad, "note": bad, "parsed": {"merchant": bad, "bank": bad, "type": bad, "amount": 1}})
    client.post("/api/backup/upload", headers=user(ADMIN), json={
        "transactions": [{**TXN, "id": "x');alert(1);('", "sms_body": bad, "merchant_raw": bad, "bank": bad}],
        "contacts": [{"id": "c');alert(1);('", "name": bad}],
    })
    client.cookies.set(main.WEB_COOKIE, jwt.encode({"user_id": f"user_{ADMIN}", "web": True}, main.JWT_SECRET, "HS256"))
    for path in ("/admin/reports", "/transactions"):
        page = client.get(path)
        assert page.status_code == 200
        assert "<img src=x" not in page.text
        assert not re.search(r"on\w+=\"[^\"]*alert\(1\)", page.text)
