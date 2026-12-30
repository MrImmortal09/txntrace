from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import httpx
import pytest
from fastapi import HTTPException

from app import main
from app.db import get_db

from .conftest import REVIEWER

PHONE = "9812345678"


def ask(client, phone=PHONE, **headers):
    return client.post("/api/auth/request-otp", json={"phone": phone}, headers=headers)


def later(minutes: float):
    with get_db() as conn:
        conn.execute("UPDATE otp_requests SET requested_at = requested_at - make_interval(secs => %s)", (minutes * 60,))


def test_two_codes_an_hour(client, whatsapp):
    assert ask(client).json() == {"success": True}
    again = ask(client)
    assert again.status_code == 429
    assert again.json()["detail"] == "A code was just sent. Try again in 30 seconds."
    later(1)
    assert ask(client).status_code == 200
    later(19)

    third = ask(client)
    assert third.status_code == 429
    assert third.json()["detail"] == "Only 2 codes an hour can be sent to a number. Try again in 40 minutes."
    assert 39 * 60 < int(third.headers["retry-after"]) <= 40 * 60
    assert len(whatsapp.sent) == 2
    assert ask(client, "9812345679").status_code == 200, "another number isn't affected"

    # A rolling hour: the first code leaves the window, then the second.
    later(40)
    assert ask(client).status_code == 200
    later(0.6)
    assert ask(client).status_code == 429


def test_the_count_survives_a_restart(client):
    ask(client)
    later(1)
    ask(client)
    later(1)
    main.OTP_STORE.clear()
    main._startup()
    assert ask(client).status_code == 429


def test_requests_at_the_same_moment_cannot_both_take_the_last_code(client, monkeypatch):
    monkeypatch.setattr(main, "OTP_RESEND_AFTER", timedelta(0))

    def attempt(_):
        try:
            return bool(main._count_code(PHONE, "49.36.10.20", False))
        except HTTPException as exc:
            assert exc.status_code == 429
            return False

    with ThreadPoolExecutor(12) as pool:
        assert sum(pool.map(attempt, range(12))) == 2


def test_the_reviewer_number_keeps_five_and_is_never_messaged(client, whatsapp):
    for _ in range(5):
        assert ask(client, REVIEWER).json() == {"success": True}
        later(1)
    assert ask(client, REVIEWER).status_code == 429
    assert whatsapp.sent == []
    assert client.post("/api/auth/verify-otp", json={"phone": REVIEWER, "otp": "424242"}).json()["token"]


def test_reviewer_can_sign_in_when_everyone_elses_codes_have_run_out(client, monkeypatch):
    monkeypatch.setattr(main, "OTP_MAX_TOTAL", 1)
    monkeypatch.setattr(main, "OTP_MAX_PER_ADDRESS", 1)
    assert ask(client).status_code == 200
    assert ask(client, REVIEWER).status_code == 200
    assert ask(client, "9812345670").status_code == 429


def test_many_numbers_from_one_address(client, whatsapp):
    for i in range(30):
        assert ask(client, f"98123400{i:02}").status_code == 200
    refused = ask(client, "9812349999")
    assert refused.status_code == 429
    assert "from your network" in refused.json()["detail"]
    assert len(whatsapp.sent) == 30

    assert main._count_code("9812349999", "49.36.99.99", False), "someone elsewhere still can"


def test_everyone_together(client, monkeypatch):
    monkeypatch.setattr(main, "OTP_MAX_TOTAL", 3)
    for i in range(3):
        assert main._count_code(f"981234000{i}", f"49.36.0.{i}", False)
    with pytest.raises(HTTPException) as refused:
        main._count_code("9812340009", "49.36.0.9", False)
    assert refused.value.status_code == 429


def test_a_code_whatsapp_turned_down_is_not_held_against_the_number(client, whatsapp):
    whatsapp.answer = 503
    failed = ask(client)
    assert failed.status_code == 500
    assert "secret" not in failed.text and "10.0.0.5" not in failed.text and "503" not in failed.text
    whatsapp.answer = httpx.ConnectError("no route to 10.0.0.5")
    assert "10.0.0.5" not in ask(client).text

    whatsapp.answer = 200
    assert ask(client).status_code == 200
    later(1)
    assert ask(client).status_code == 200
    later(1)
    assert ask(client).status_code == 429

    # But not without end, in case one that reported failing did arrive.
    whatsapp.answer = 503
    assert [ask(client, "9812340001").status_code for _ in range(6)] == [500] * 5 + [429]


def test_a_timeout_counts_since_it_may_have_been_delivered(client, whatsapp):
    whatsapp.answer = httpx.ReadTimeout("slow")
    for _ in range(2):
        assert ask(client).status_code == 500
        later(1)
    assert ask(client).status_code == 429


@pytest.mark.parametrize("phone", ["\u096f812345678", "\uff19812345678", "98123456789", "981234567", "98123 5678", ""])
def test_one_way_to_write_a_number(client, phone):
    # Digits in other scripts pass isdigit(), and would each have had their own two codes.
    assert ask(client, phone).status_code == 400


def test_no_phone_number_or_address_is_kept(client):
    ask(client)
    with get_db() as conn:
        row = conn.execute("SELECT phone, address FROM otp_requests").fetchone()
    assert PHONE not in row["phone"] and "49.36" not in row["address"]


def test_five_wrong_guesses_void_a_code(client):
    ask(client)
    code = main.OTP_STORE[PHONE]["code"]
    guess = lambda otp: client.post("/api/auth/verify-otp", json={"phone": PHONE, "otp": otp}).status_code
    assert [guess(g) for g in ("000000", "000001", "\u0967\u0968", "", "000003")] == [401] * 5
    assert guess(code) == 401


def test_signing_in(client):
    ask(client)
    answer = client.post("/api/auth/verify-otp", json={"phone": PHONE, "otp": main.OTP_STORE[PHONE]["code"]})
    assert list(answer.json()) == ["token"]
    headers = {"Authorization": f"Bearer {answer.json()['token']}"}
    assert client.get("/api/backup/status", headers=headers).json()["exists"] is False
