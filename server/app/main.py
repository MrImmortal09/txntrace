import hashlib
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, HTTPException, Query, UploadFile, Depends, Cookie
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from starlette.requests import Request
from starlette.responses import RedirectResponse, Response
from urllib.parse import quote
import os
import hmac
import jwt
import httpx
import secrets

from .bank_styles import BANKS, FALLBACK, bank_style_for
from .db import get_db, init_db
from .exchange_rates import rates_overview, start_background_refresh, stored_rates
from .parsing import parse_statement
from .version import read_version_info

BASE_DIR = Path(__file__).resolve().parent

app = FastAPI(title="TxnTrace Server")
app.mount("/static", StaticFiles(directory=BASE_DIR / "static"), name="static")
templates = Jinja2Templates(directory=BASE_DIR / "templates")
templates.env.globals["version_info"] = {}

VERSION_INFO: dict = {}

JWT_SECRET = os.environ.get("JWT_SECRET", "txntrace_super_secret")
WA_SERVER_URL = os.environ.get("WA_SERVER_URL")
WA_API_KEY = os.environ.get("WA_API_KEY")

# Who can open /admin/reports: comma-separated 10-digit phone numbers, the same
# ones used to sign in. Unset means nobody, so a fresh deploy exposes nothing.
ADMIN_USER_IDS = {
    f"user_{phone.strip()}" for phone in os.environ.get("ADMIN_PHONES", "").split(",") if phone.strip()
}

# A sign-in for app store reviewers, who can't receive a WhatsApp code: this
# number is never messaged and its code is always REVIEW_CODE. It opens only
# its own account, like any other number. Off unless both are set, the code is
# six digits and the number isn't an admin's. Use a number that starts with 0
# to 5, which no Indian mobile does.
REVIEW_PHONE = os.environ.get("REVIEW_PHONE", "").strip()
REVIEW_CODE = os.environ.get("REVIEW_CODE", "").strip()
REVIEW_LOGIN = (
    len(REVIEW_PHONE) == 10
    and REVIEW_PHONE.isdigit()
    and REVIEW_PHONE[0] in "012345"
    and len(REVIEW_CODE) == 6
    and REVIEW_CODE.isdigit()
    and f"user_{REVIEW_PHONE}" not in ADMIN_USER_IDS
)

# How long a website sign-in lasts. App tokens never expire (the app signs in
# once), but the website is the admin portal, so its sessions do.
WEB_SESSION = timedelta(days=7)
WEB_COOKIE = "txntrace_token"

security = HTTPBearer(auto_error=False)

def get_current_user(
    token: HTTPAuthorizationCredentials | None = Depends(security),
    txntrace_token: str | None = Cookie(None)
) -> str:
    raw_token = token.credentials if token else txntrace_token
    if not raw_token:
        raise HTTPException(status_code=401, detail="Unauthorized")
    try:
        payload = jwt.decode(raw_token, JWT_SECRET, algorithms=["HS256"])
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid token")
    user_id = payload.get("user_id")
    if not _account_exists(user_id):
        raise HTTPException(status_code=401, detail="Account not found. Sign in again.")
    return user_id

def get_web_user(request: Request) -> str | None:
    token = request.cookies.get(WEB_COOKIE)
    if not token:
        return None
    try:
        # Rejects an expired session, since web tokens carry exp.
        payload = jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
    except jwt.InvalidTokenError:
        return None
    # Only a website sign-in opens website pages. An app token never expires,
    # so one copied into a cookie would otherwise be a session that never ends.
    if not payload.get("web"):
        return None
    user_id = payload.get("user_id")
    return user_id if _account_exists(user_id) else None

def _account_exists(user_id: str | None) -> bool:
    # Tokens never expire, so without this a deleted account's token would
    # keep working, and its next sync or backup would bring the data back.
    if not user_id:
        return False
    with get_db() as conn:
        return conn.execute("SELECT 1 FROM users WHERE id = %s", (user_id,)).fetchone() is not None

def web_admin(request: Request) -> str | Response:
    """Gate for every website page. The website is the admin's portal: the
    app's users never need it, since everything they do happens in the app
    over the API, which this doesn't touch. Signed out goes to the login page
    and comes back after; signed in as anyone but an admin gets a page saying
    so. Pages call it as `user = web_admin(request)` and return it unless
    it's a str (the admin's user id)."""
    user_id = get_web_user(request)
    if not user_id:
        next_path = request.url.path + (f"?{request.url.query}" if request.url.query else "")
        return RedirectResponse(f"/login?next={quote(next_path, safe='/')}")
    if user_id not in ADMIN_USER_IDS:
        return templates.TemplateResponse(request, "admin_only.html", status_code=403)
    return user_id

# Sign-in codes, in memory. A code guards an account's data, and for the
# numbers in ADMIN_PHONES every user's reported messages, so it has to be
# hard to guess: it expires, a few wrong tries void it, and a number can only
# ask for so many codes an hour. Together that allows ~25 guesses an hour at a
# 6-digit code.
OTP_TTL = timedelta(minutes=10)
OTP_MAX_ATTEMPTS = 5
OTP_RESEND_AFTER = timedelta(seconds=30)
OTP_MAX_PER_HOUR = 5

OTP_STORE: dict[str, dict] = {}  # phone -> {"code", "expires", "attempts"}
OTP_REQUESTS: dict[str, list[datetime]] = {}  # phone -> when codes were sent, last hour


@app.post("/api/auth/request-otp")
async def request_otp(payload: dict):
    phone = str(payload.get("phone") or "")
    if len(phone) != 10 or not phone.isdigit():
        raise HTTPException(status_code=400, detail="Invalid Indian phone number")

    now = datetime.now(timezone.utc)
    recent = [t for t in OTP_REQUESTS.get(phone, []) if now - t < timedelta(hours=1)]
    if recent and now - recent[-1] < OTP_RESEND_AFTER:
        raise HTTPException(status_code=429, detail="A code was just sent. Wait a few seconds before asking for another.")
    if len(recent) >= OTP_MAX_PER_HOUR:
        raise HTTPException(status_code=429, detail="Too many codes asked for this number. Try again in an hour.")
    OTP_REQUESTS[phone] = recent + [now]

    reviewer = REVIEW_LOGIN and phone == REVIEW_PHONE
    otp = REVIEW_CODE if reviewer else f"{secrets.randbelow(900_000) + 100_000}"
    OTP_STORE[phone] = {"code": otp, "expires": now + OTP_TTL, "attempts": 0}

    if reviewer:
        return {"success": True}

    if not WA_SERVER_URL or not WA_API_KEY:
        print(f"Mock OTP for {phone}: {otp}")
        return {"success": True, "mock": True}
        
    chat_id = f"91{phone}@s.whatsapp.net"
    text = f"Your OTP is: *{otp}*\\nValid for 10 minutes. Do not share with anyone."
    
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(
                f"{WA_SERVER_URL}/api/sendText",
                headers={"Content-Type": "application/json", "key": WA_API_KEY},
                json={"chatId": chat_id, "text": text}
            )
            if resp.status_code != 200:
                raise HTTPException(status_code=500, detail=f"WhatsApp server returned {resp.status_code}: {resp.text}")
    except httpx.RequestError as exc:
        raise HTTPException(status_code=500, detail=f"Failed to connect to WhatsApp server: {str(exc)}")
    return {"success": True}

@app.post("/api/auth/verify-otp")
async def verify_otp(payload: dict, request: Request):
    phone = str(payload.get("phone") or "")
    otp = str(payload.get("otp") or "")
    entry = OTP_STORE.get(phone)
    if not entry or datetime.now(timezone.utc) > entry["expires"]:
        OTP_STORE.pop(phone, None)
        raise HTTPException(status_code=401, detail="This code has expired. Ask for a new one.")
    entry["attempts"] += 1
    if not hmac.compare_digest(entry["code"], otp):
        if entry["attempts"] >= OTP_MAX_ATTEMPTS:
            OTP_STORE.pop(phone, None)
            raise HTTPException(status_code=401, detail="Too many wrong codes. Ask for a new one.")
        raise HTTPException(status_code=401, detail="Invalid OTP")

    del OTP_STORE[phone]
    
    with get_db() as conn:
        conn.execute("INSERT INTO users (id, phone, created_at) VALUES (%s, %s, %s) ON CONFLICT (id) DO NOTHING", 
                    (f"user_{phone}", phone, datetime.now(timezone.utc).isoformat()))
        conn.execute("INSERT INTO users (id, phone, created_at) VALUES (%s, %s, %s) ON CONFLICT (phone) DO UPDATE SET phone=EXCLUDED.phone", 
                    (f"user_{phone}", phone, datetime.now(timezone.utc).isoformat()))
                    
    if not payload.get("web"):
        token = jwt.encode({"user_id": f"user_{phone}"}, JWT_SECRET, algorithm="HS256")
        return {"token": token}

    # The website's sign-in: a token that expires, kept in a cookie the
    # server sets, so page scripts can't read it.
    expires = datetime.now(timezone.utc) + WEB_SESSION
    token = jwt.encode({"user_id": f"user_{phone}", "web": True, "exp": expires}, JWT_SECRET, algorithm="HS256")
    response = JSONResponse({"signed_in": True})
    response.set_cookie(
        WEB_COOKIE,
        token,
        max_age=int(WEB_SESSION.total_seconds()),
        path="/",
        httponly=True,
        # Behind Cloudflare and nginx the app itself sees plain http, so go by
        # what the visitor's browser used. Plain http stays usable for local runs.
        secure=request.headers.get("x-forwarded-proto", request.url.scheme) == "https",
        samesite="lax",
    )
    return response


@app.get("/logout")
def logout():
    response = RedirectResponse("/login")
    response.delete_cookie(WEB_COOKIE, path="/")
    return response

@app.get("/login", response_class=HTMLResponse)
def login_page(request: Request):
    return templates.TemplateResponse(request, "login.html")


# Public, no sign-in: App Store Connect and the app's Settings screen link here.
@app.get("/privacy", response_class=HTMLResponse)
def privacy_page(request: Request):
    return templates.TemplateResponse(request, "privacy.html")


@app.on_event("startup")
def _startup() -> None:
    init_db()
    VERSION_INFO.update(read_version_info())
    templates.env.globals["version_info"] = VERSION_INFO
    start_background_refresh()


@app.get("/api/version")
def api_version():
    return VERSION_INFO


# Public, no sign-in: the rates are the same for everyone and the app needs them
# to convert a foreign-currency spend even when it isn't signed in. Serves the
# stored copy only; fetching from API Ninjas happens once a day in the
# background (exchange_rates.py), however often this is called.
@app.get("/api/exchange-rates")
def api_exchange_rates():
    return stored_rates()


def _row_id(bank: str, row: dict[str, Any]) -> str:
    # Same reasoning as contentKey/extractReference on the mobile side: a
    # deterministic id from the transaction's own content means re-uploading
    # the same statement twice doesn't create duplicate rows.
    basis = f"{bank}|{row['date'][:10]}|{row['amount']}|{row['type']}|{row.get('merchant') or ''}"
    return "stmt_" + hashlib.sha256(basis.encode()).hexdigest()[:24]


@app.get("/", response_class=HTMLResponse)
def index(request: Request):
    user_id = web_admin(request)
    if not isinstance(user_id, str):
        return user_id
    return templates.TemplateResponse(request, "index.html")


@app.get("/transactions", response_class=HTMLResponse)
def transactions_page(request: Request):
    user_id = web_admin(request)
    if not isinstance(user_id, str):
        return user_id
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM transactions WHERE user_id = %s ORDER BY date DESC", (user_id,)).fetchall()
        contacts = conn.execute("SELECT * FROM contacts WHERE user_id = %s ORDER BY name ASC", (user_id,)).fetchall()
        split_rows = conn.execute("SELECT * FROM splits WHERE user_id = %s", (user_id,)).fetchall()
        # Same "most recently used contact" ranking as the phone's split
        # modal (app/src/components/SplitModal.tsx) — computed the same way,
        # off actual past splits, so the picker feels consistent either side.
        recency_rows = conn.execute(
            """SELECT s.contact_id as contact_id, MAX(t.date) as last_used
               FROM splits s JOIN transactions t ON t.id = s.transaction_id
               WHERE s.user_id = %s
               GROUP BY s.contact_id""", (user_id,)
        ).fetchall()

    splits_by_txn: dict[str, list[dict]] = {}
    for s in split_rows:
        splits_by_txn.setdefault(s["transaction_id"], []).append(dict(s))

    transactions = []
    for r in rows:
        t = dict(r)
        style = bank_style_for(t.get("bank"))
        t["bank_color"] = style["color"]
        t["bank_logo"] = style["logo"]
        t["splits"] = splits_by_txn.get(t["id"], [])
        transactions.append(t)

    recency = {row["contact_id"]: row["last_used"] for row in recency_rows}

    return templates.TemplateResponse(
        request,
        "transactions.html",
        {"transactions": transactions, "contacts": [dict(c) for c in contacts], "recency": recency},
    )


@app.get("/cards", response_class=HTMLResponse)
def cards_page(request: Request):
    user_id = web_admin(request)
    if not isinstance(user_id, str):
        return user_id
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM cards WHERE user_id = %s ORDER BY created_at DESC", (user_id,)).fetchall()
    return templates.TemplateResponse(
        request, "cards.html", {"cards": [dict(r) for r in rows], "banks": BANKS, "fallback_bank": FALLBACK}
    )


@app.get("/api/cards")
def api_list_cards(user_id: str = Depends(get_current_user)):
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM cards WHERE user_id = %s ORDER BY created_at DESC", (user_id,)).fetchall()
    return {"cards": [dict(r) for r in rows]}


@app.get("/api/cards/export")
def api_export_cards(user_id: str = Depends(get_current_user)):
    """Pull-sync endpoint for the mobile app — the phone matches SMS against
    this locally, so it needs the full current set every time, not a delta
    (the registry is small and edits should take effect immediately rather
    than waiting on whatever "since" cursor the phone last saved)."""
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM cards WHERE user_id = %s ORDER BY created_at DESC", (user_id,)).fetchall()
    return {"cards": [dict(r) for r in rows]}


@app.get("/api/card-history/export")
def api_export_card_history(user_id: str = Depends(get_current_user)):
    """For the app's Restore: the reward entries and statement amounts its
    last backup sent. Only Restore pulls these, not Sync, so a stale backup
    can't bring back an entry since deleted on the phone."""
    with get_db() as conn:
        rewards = conn.execute("SELECT * FROM reward_entries WHERE user_id = %s", (user_id,)).fetchall()
        statements = conn.execute("SELECT * FROM card_statements WHERE user_id = %s", (user_id,)).fetchall()
    return {
        "reward_entries": [dict(r) for r in rewards],
        "card_statements": [dict(r) for r in statements],
    }


@app.post("/api/cards")
async def api_create_card(payload: dict[str, Any], user_id: str = Depends(get_current_user)):
    name = (payload.get("name") or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Card name is required.")
    card_id = f"card_{uuid.uuid4().hex[:16]}"
    with get_db() as conn:
        conn.execute(
            """INSERT INTO cards (id, name, bank, last4, credit_limit, is_credit_card, custom_pattern, created_at, user_id)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)""",
            (
                card_id,
                name,
                payload.get("bank"),
                (payload.get("last4") or "").strip() or None,
                payload.get("credit_limit"),
                1 if payload.get("is_credit_card", True) else 0,
                (payload.get("custom_pattern") or "").strip() or None,
                datetime.now(timezone.utc).isoformat(),
                user_id,
            ),
        )
    return {"id": card_id}


@app.put("/api/cards/{card_id}")
async def api_update_card(card_id: str, payload: dict[str, Any], user_id: str = Depends(get_current_user)):
    with get_db() as conn:
        cur = conn.execute(
            """UPDATE cards SET name = %s, bank = %s, last4 = %s, credit_limit = %s,
               is_credit_card = %s, custom_pattern = %s WHERE id = %s AND user_id = %s""",
            (
                (payload.get("name") or "").strip(),
                payload.get("bank"),
                (payload.get("last4") or "").strip() or None,
                payload.get("credit_limit"),
                1 if payload.get("is_credit_card", True) else 0,
                (payload.get("custom_pattern") or "").strip() or None,
                card_id,
                user_id,
            ),
        )
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Card not found.")
    return {"updated": True}


@app.delete("/api/cards/{card_id}")
def api_delete_card(card_id: str, user_id: str = Depends(get_current_user)):
    with get_db() as conn:
        cur = conn.execute("DELETE FROM cards WHERE id = %s AND user_id = %s", (card_id, user_id))
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Card not found.")
    return {"deleted": True}


@app.post("/api/contacts/sync")
def api_sync_contacts(payload: dict[str, Any], user_id: str = Depends(get_current_user)):
    """Full-replace push from the phone — the only side with real device-
    contact access, mirroring how /api/cards/export is a full replace in the
    other direction. The web side never originates or edits a contact, so
    there's nothing to reconcile: whatever the phone last pushed just is
    the current list.

    A plain def, as are the other sync and backup endpoints: FastAPI runs
    those on a thread pool, where an async def's blocking database calls
    would hold the server's one event loop for the whole request. One
    executemany, not an INSERT per contact, since each statement is a round
    trip to Neon."""
    contacts = payload.get("contacts") or []
    now = datetime.now(timezone.utc).isoformat()
    records = [
        (c.get("id"), (c.get("name") or "").strip(), now, user_id)
        for c in contacts
        if c.get("id") and (c.get("name") or "").strip()
    ]
    with get_db() as conn:
        cur = conn.cursor()
        cur.execute("DELETE FROM contacts WHERE user_id = %s", (user_id,))
        if records:
            cur.executemany(
                "INSERT INTO contacts (id, name, created_at, user_id) VALUES (%s, %s, %s, %s)",
                records,
            )
    return {"count": len(contacts)}


@app.get("/api/contacts")
def api_list_contacts(user_id: str = Depends(get_current_user)):
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM contacts WHERE user_id = %s ORDER BY name ASC", (user_id,)).fetchall()
    return {"contacts": [dict(r) for r in rows]}


@app.post("/api/transactions/{txn_id}/splits")
async def api_create_splits(txn_id: str, payload: dict[str, Any], user_id: str = Depends(get_current_user)):
    """Create-once, like the phone's own split modal: a transaction is
    split a single time, not repeatedly edited, so there's no update path
    to keep in sync — only a 409 if it's already split. Also marks the
    transaction reviewed, exactly like the phone's own split modal does in
    the same action — otherwise a transaction split from the web never
    leaves the phone's Daily (pending review) list."""
    entries = payload.get("splits") or []
    if not entries:
        raise HTTPException(status_code=400, detail="No splits provided.")
    now = datetime.now(timezone.utc).isoformat()
    with get_db() as conn:
        txn = conn.execute(
            "SELECT id, date, merchant_raw, amount FROM transactions WHERE id = %s AND user_id = %s", (txn_id, user_id)
        ).fetchone()
        if not txn:
            raise HTTPException(status_code=404, detail="Transaction not found.")
        already = conn.execute(
            "SELECT id FROM splits WHERE transaction_id = %s AND user_id = %s LIMIT 1", (txn_id, user_id)
        ).fetchone()
        if already:
            raise HTTPException(status_code=409, detail="This transaction is already split.")
        created = []
        for entry in entries:
            split_id = f"split_{uuid.uuid4().hex[:20]}"
            conn.execute(
                """INSERT INTO splits
                   (id, transaction_id, contact_id, contact_name, amount_owed, settled, created_at,
                    txn_date, txn_merchant, txn_amount, user_id)
                   VALUES (%s, %s, %s, %s, %s, 0, %s, %s, %s, %s, %s)""",
                (
                    split_id,
                    txn_id,
                    entry.get("contact_id"),
                    entry.get("contact_name"),
                    entry.get("amount_owed"),
                    now,
                    txn["date"],
                    txn["merchant_raw"],
                    txn["amount"],
                    user_id,
                ),
            )
            created.append(split_id)
        conn.execute(
            "UPDATE transactions SET reviewed = 1, updated_at = %s WHERE id = %s AND user_id = %s", (now, txn_id, user_id)
        )
    return {"created": created}


@app.get("/api/splits/export")
def api_export_splits(since: str | None = Query(default=None), user_id: str = Depends(get_current_user)):
    """Pull-sync endpoint for the mobile app: splits created on the web,
    keyed by created_at exactly like /api/transactions/export."""
    with get_db() as conn:
        if since:
            rows = conn.execute(
                "SELECT * FROM splits WHERE user_id = %s AND created_at > %s ORDER BY created_at ASC", (user_id, since)
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM splits WHERE user_id = %s ORDER BY created_at ASC", (user_id,)).fetchall()
    return {"splits": [dict(r) for r in rows]}


@app.post("/api/splits/sync")
def api_sync_splits_from_phone(payload: dict[str, Any], user_id: str = Depends(get_current_user)):
    """Push from the phone — the reverse direction of /api/splits/export.
    Splits can be authored on *either* side now (web via the endpoint
    above, phone via SMS-matching or a manual expense), so unlike contacts
    (phone-only authored, full replace) this merges by id — an upsert, not
    a replace, so it never touches web-authored rows the phone doesn't
    know about. Re-pushing an id that already exists (its amount_owed
    dropped from a partial payment, or it got fully settled) correctly
    updates it rather than erroring."""
    splits = payload.get("splits") or []
    now = datetime.now(timezone.utc).isoformat()
    records = [
        (
            s.get("id"),
            s.get("transaction_id"),
            s.get("contact_id"),
            s.get("contact_name"),
            s.get("amount_owed"),
            s.get("original_amount"),
            s.get("settled") or 0,
            s.get("created_at") or now,
            s.get("txn_date"),
            s.get("txn_merchant"),
            s.get("txn_amount"),
            user_id,
        )
        for s in splits
    ]
    with get_db() as conn:
        if records:
            conn.cursor().executemany(
                """INSERT INTO splits
                   (id, transaction_id, contact_id, contact_name, amount_owed, original_amount, settled, created_at,
                    txn_date, txn_merchant, txn_amount, user_id)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                   ON CONFLICT (id) DO UPDATE SET
                     amount_owed = EXCLUDED.amount_owed,
                     original_amount = COALESCE(EXCLUDED.original_amount, splits.original_amount),
                     settled = EXCLUDED.settled""",
                records,
            )
    return {"count": len(splits)}


@app.post("/api/settlements/sync")
def api_sync_settlements_from_phone(payload: dict[str, Any], user_id: str = Depends(get_current_user)):
    """Push from the phone for the friend payment-history the web's Friends
    page shows alongside splits. A settlement is immutable once recorded —
    a payment either happened or it didn't — so ON CONFLICT DO NOTHING is
    enough; there's no field on it that a later push would ever need to
    revise."""
    entries = payload.get("settlements") or []
    records = [
        (
            s.get("id"),
            s.get("contact_id"),
            s.get("contact_name"),
            s.get("amount"),
            s.get("unapplied_amount") or 0,
            s.get("transaction_id"),
            s.get("matched_split_id"),
            s.get("date"),
            s.get("created_at"),
            user_id,
        )
        for s in entries
    ]
    with get_db() as conn:
        if records:
            conn.cursor().executemany(
                """INSERT INTO settlements
                   (id, contact_id, contact_name, amount, unapplied_amount, transaction_id, matched_split_id, date, created_at, user_id)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                   ON CONFLICT (id) DO UPDATE SET
                     unapplied_amount = excluded.unapplied_amount""",
                records,
            )
    return {"count": len(entries)}


@app.get("/api/settlements/export")
def api_export_settlements(since: str | None = Query(default=None), user_id: str = Depends(get_current_user)):
    """Pull-sync endpoint for the mobile app: settlements recorded on the server."""
    with get_db() as conn:
        if since:
            rows = conn.execute(
                "SELECT * FROM settlements WHERE user_id = %s AND created_at > %s ORDER BY created_at ASC", (user_id, since)
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM settlements WHERE user_id = %s ORDER BY created_at ASC", (user_id,)).fetchall()
    return {"settlements": [dict(r) for r in rows]}


@app.get("/friends", response_class=HTMLResponse)
def friends_page(request: Request):
    user_id = web_admin(request)
    if not isinstance(user_id, str):
        return user_id
    with get_db() as conn:
        # Mirrors the mobile app's own FriendsScreen query: combines contacts
        # from both splits and settlements so advance credits or credit-only
        # contacts are never omitted.
        rows = conn.execute(
            """SELECT c.contact_id, MAX(c.contact_name) as contact_name,
                 COALESCE((SELECT SUM(amount_owed) FROM splits s WHERE s.contact_id = c.contact_id AND s.user_id = %s AND s.settled = 0), 0) -
                 COALESCE((SELECT SUM(unapplied_amount) FROM settlements st WHERE st.contact_id = c.contact_id AND st.user_id = %s), 0) as owed
               FROM (
                 SELECT contact_id, contact_name FROM splits WHERE user_id = %s
                 UNION
                 SELECT contact_id, contact_name FROM settlements WHERE user_id = %s
               ) c
               GROUP BY c.contact_id
               ORDER BY ABS(
                 COALESCE((SELECT SUM(amount_owed) FROM splits s WHERE s.contact_id = c.contact_id AND s.user_id = %s AND s.settled = 0), 0) -
                 COALESCE((SELECT SUM(unapplied_amount) FROM settlements st WHERE st.contact_id = c.contact_id AND st.user_id = %s), 0)
               ) DESC, contact_name ASC""",
            (user_id, user_id, user_id, user_id, user_id, user_id),
        ).fetchall()
    return templates.TemplateResponse(request, "friends.html", {"friends": [dict(r) for r in rows]})


@app.get("/friends/{contact_id}", response_class=HTMLResponse)
def friend_detail_page(request: Request, contact_id: str):
    user_id = web_admin(request)
    if not isinstance(user_id, str):
        return user_id
    with get_db() as conn:
        splits = conn.execute("SELECT * FROM splits WHERE contact_id = %s AND user_id = %s", (contact_id, user_id)).fetchall()
        settlements = conn.execute(
            "SELECT * FROM settlements WHERE contact_id = %s AND user_id = %s", (contact_id, user_id)
        ).fetchall()

    contact_name = next(
        (s["contact_name"] for s in list(splits) + list(settlements) if s["contact_name"]), "Friend"
    )
    open_splits = sum(s["amount_owed"] or 0 for s in splits if not s["settled"])
    unapplied = sum(s.get("unapplied_amount") or 0 for s in settlements)
    owed = open_splits - unapplied

    # Combined into one date-sorted ledger here rather than in the template,
    # matching the mobile app's own FriendDetailScreen — a split shows
    # txn_amount (the stable original expense, untouched by settlement)
    # rather than amount_owed (a live running balance that reaches 0 once
    # paid off), so a fully-settled expense doesn't render as "₹0.00".
    entries = [
        {
            "kind": "split",
            "date": s["txn_date"],
            "amount": s["txn_amount"],
            "merchant": s["txn_merchant"],
            "settled": bool(s["settled"]),
        }
        for s in splits
    ] + [
        {
            "kind": "settlement",
            "date": s["date"],
            "amount": s["amount"],
            "merchant": None,
            "settled": True,
        }
        for s in settlements
    ]
    entries.sort(key=lambda e: e["date"] or "", reverse=True)

    return templates.TemplateResponse(
        request,
        "friend_detail.html",
        {"contact_id": contact_id, "contact_name": contact_name, "owed": owed, "entries": entries},
    )


@app.post("/api/statements/parse")
async def api_parse_statement(file: UploadFile = File(...), user_id: str = Depends(get_current_user)):
    raw = await file.read()
    try:
        rows = parse_statement(file.filename or "", raw)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not rows:
        raise HTTPException(
            status_code=422,
            detail="Couldn't find any transaction rows in this file. The column layout may not be recognized yet.",
        )
    return {"rows": rows}


@app.post("/api/transactions")
async def api_commit_transactions(payload: dict[str, Any], user_id: str = Depends(get_current_user)):
    bank = payload.get("bank") or "Unknown Bank"
    rows = payload.get("rows") or []
    if not rows:
        raise HTTPException(status_code=400, detail="No rows to import.")

    now = datetime.now(timezone.utc).isoformat()
    inserted = 0
    with get_db() as conn:
        for row in rows:
            txn_id = _row_id(bank, row)
            cur = conn.execute(
                """INSERT INTO transactions
                   (id, bank, amount, type, merchant_raw, date, source, category, note, created_at, updated_at, user_id)
                   VALUES (%s, %s, %s, %s, %s, %s, 'statement', %s, %s, %s, %s, %s)
                   ON CONFLICT (id) DO NOTHING""",
                (
                    txn_id,
                    bank,
                    row["amount"],
                    row["type"],
                    row.get("merchant"),
                    row["date"],
                    row.get("category"),
                    row.get("note"),
                    now,
                    now,
                    user_id,
                ),
            )
            inserted += cur.rowcount
    return {"imported": inserted, "skipped_duplicates": len(rows) - inserted}


@app.put("/api/transactions/{txn_id}")
async def api_update_transaction_note(txn_id: str, payload: dict[str, Any], user_id: str = Depends(get_current_user)):
    """Edits a transaction's note from the web. updated_at (not created_at,
    which never changes) is what /api/transactions/export keys its delta
    sync on, so this is what makes the edit actually reach the phone on its
    next sync rather than being silently skipped as "nothing new"."""
    note = payload.get("note")
    now = datetime.now(timezone.utc).isoformat()
    with get_db() as conn:
        cur = conn.execute(
            "UPDATE transactions SET note = %s, updated_at = %s WHERE id = %s AND user_id = %s",
            (note, now, txn_id, user_id),
        )
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Transaction not found.")
    return {"updated": True, "updated_at": now}


@app.get("/api/transactions")
def api_list_transactions(user_id: str = Depends(get_current_user)):
    with get_db() as conn:
        rows = conn.execute("SELECT * FROM transactions WHERE user_id = %s ORDER BY date DESC", (user_id,)).fetchall()
    return {"transactions": [dict(r) for r in rows]}


@app.get("/api/transactions/export")
def api_export_transactions(since: str | None = Query(default=None), user_id: str = Depends(get_current_user)):
    """Pull-sync endpoint for the mobile app: everything *changed* (created
    or edited — e.g. a note added on the web) after `since` (ISO 8601).
    Keyed on updated_at rather than created_at, or an edit to a row the
    phone already has would never be picked up, since its created_at never
    changes."""
    with get_db() as conn:
        if since:
            rows = conn.execute(
                "SELECT * FROM transactions WHERE user_id = %s AND updated_at > %s ORDER BY updated_at ASC", (user_id, since)
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM transactions WHERE user_id = %s ORDER BY updated_at ASC", (user_id,)).fetchall()
    return {"transactions": [dict(r) for r in rows]}


REPORT_REASON_LABELS = {
    "not_transaction": "Not a transaction",
    "wrong_amount": "Wrong amount",
    "wrong_merchant": "Wrong merchant",
    "wrong_type": "Debit / credit swapped",
    "other": "Something else",
}
REPORT_STATUSES = ("open", "resolved")
# A long bank SMS is a few hundred characters. The caps keep a misbehaving
# client from filling the table with something that isn't one.
MAX_REPORT_BODY = 4000
MAX_REPORT_NOTE = 1000


def _clip(value: Any, limit: int = 200) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    return text[:limit] or None


def _as_float(value: Any) -> float | None:
    try:
        return float(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def get_admin_user(user_id: str = Depends(get_current_user)) -> str:
    # 404 rather than 403, so the admin API doesn't announce itself.
    if user_id not in ADMIN_USER_IDS:
        raise HTTPException(status_code=404, detail="Not Found")
    return user_id


@app.post("/api/parse-reports")
def api_create_parse_report(payload: dict[str, Any], user_id: str = Depends(get_current_user)):
    """The app's "Report a problem" action on a transaction. Reporting the same
    message again replaces the earlier report and reopens it, so one message
    is never in the list twice."""
    body = (payload.get("sms_body") or "").strip()
    if not body:
        raise HTTPException(status_code=400, detail="There's no message to report.")
    if len(body) > MAX_REPORT_BODY:
        raise HTTPException(status_code=413, detail="That message is too long to report.")
    reason = payload.get("reason") if payload.get("reason") in REPORT_REASON_LABELS else "other"
    parsed = payload.get("parsed")
    if not isinstance(parsed, dict):
        parsed = {}
    amount = _as_float(parsed.get("amount"))
    original_amount = _as_float(parsed.get("original_amount"))
    currency = _clip(parsed.get("currency"), 3)

    report_id = "rep_" + hashlib.sha256(f"{user_id}|{body}".encode()).hexdigest()[:24]
    now = datetime.now(timezone.utc).isoformat()
    with get_db() as conn:
        conn.execute(
            """INSERT INTO parse_reports
               (id, user_id, transaction_id, sender, sms_body, parsed_bank, parsed_amount, parsed_type,
                parsed_merchant, parsed_date, reason, note, app_version, platform, status, created_at,
                parsed_currency, parsed_original_amount)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'open', %s, %s, %s)
               ON CONFLICT (id) DO UPDATE SET
                 transaction_id = EXCLUDED.transaction_id,
                 sender = EXCLUDED.sender,
                 parsed_bank = EXCLUDED.parsed_bank,
                 parsed_amount = EXCLUDED.parsed_amount,
                 parsed_type = EXCLUDED.parsed_type,
                 parsed_merchant = EXCLUDED.parsed_merchant,
                 parsed_date = EXCLUDED.parsed_date,
                 reason = EXCLUDED.reason,
                 note = EXCLUDED.note,
                 app_version = EXCLUDED.app_version,
                 platform = EXCLUDED.platform,
                 status = 'open',
                 created_at = EXCLUDED.created_at,
                 parsed_currency = EXCLUDED.parsed_currency,
                 parsed_original_amount = EXCLUDED.parsed_original_amount""",
            (
                report_id,
                user_id,
                _clip(payload.get("transaction_id")),
                _clip(payload.get("sender")),
                body,
                _clip(parsed.get("bank")),
                amount,
                _clip(parsed.get("type"), 20),
                _clip(parsed.get("merchant")),
                _clip(parsed.get("date"), 40),
                reason,
                _clip(payload.get("note"), MAX_REPORT_NOTE),
                _clip(payload.get("app_version"), 40),
                _clip(payload.get("platform"), 40),
                now,
                currency if currency != "INR" else None,
                original_amount if currency != "INR" else None,
            ),
        )
    return {"id": report_id}


@app.get("/admin/reports", response_class=HTMLResponse)
def admin_reports_page(request: Request, status: str = Query(default="open")):
    user_id = web_admin(request)
    if not isinstance(user_id, str):
        return user_id
    if status not in (*REPORT_STATUSES, "all"):
        status = "open"
    with get_db() as conn:
        counts = {
            r["status"]: r["count"]
            for r in conn.execute("SELECT status, COUNT(*) AS count FROM parse_reports GROUP BY status").fetchall()
        }
        if status == "all":
            rows = conn.execute("SELECT * FROM parse_reports ORDER BY created_at DESC LIMIT 500").fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM parse_reports WHERE status = %s ORDER BY created_at DESC LIMIT 500", (status,)
            ).fetchall()
    reports = []
    for r in rows:
        report = dict(r)
        report["reason_label"] = REPORT_REASON_LABELS.get(report["reason"], report["reason"] or "Something else")
        reports.append(report)
    return templates.TemplateResponse(
        request,
        "admin_reports.html",
        {
            "reports": reports,
            "status": status,
            "counts": {"open": counts.get("open", 0), "resolved": counts.get("resolved", 0), "all": sum(counts.values())},
        },
    )


@app.get("/admin/rates", response_class=HTMLResponse)
def admin_rates_page(request: Request):
    """The exchange rates the server holds, as the app gets them from
    /api/exchange-rates, with when each was fetched from API Ninjas."""
    user_id = web_admin(request)
    if not isinstance(user_id, str):
        return user_id
    overview = rates_overview()
    counts = {status: sum(1 for c in overview["currencies"] if c["status"] == status) for status in ("fresh", "stale", "missing")}
    return templates.TemplateResponse(request, "admin_rates.html", {**overview, "counts": counts})


@app.put("/api/admin/parse-reports/{report_id}")
def api_update_parse_report(report_id: str, payload: dict[str, Any], _: str = Depends(get_admin_user)):
    status = payload.get("status")
    if status not in REPORT_STATUSES:
        raise HTTPException(status_code=400, detail="status must be 'open' or 'resolved'.")
    with get_db() as conn:
        cur = conn.execute("UPDATE parse_reports SET status = %s WHERE id = %s", (status, report_id))
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Report not found.")
    return {"updated": True}


@app.delete("/api/admin/parse-reports/{report_id}")
def api_delete_parse_report(report_id: str, _: str = Depends(get_admin_user)):
    with get_db() as conn:
        cur = conn.execute("DELETE FROM parse_reports WHERE id = %s", (report_id,))
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Report not found.")
    return {"deleted": True}


@app.post("/api/admin/clear-db")
async def api_clear_db(payload: dict[str, Any], user_id: str = Depends(get_current_user)):
    """Wipes every table for the user — transactions, cards, contacts, splits.
    The confirm phrase acts as a guard against firing this by accident."""
    if payload.get("confirm") != "CLEAR":
        raise HTTPException(status_code=400, detail='Send {"confirm": "CLEAR"} to proceed.')
    with get_db() as conn:
        conn.execute("DELETE FROM splits WHERE user_id = %s", (user_id,))
        conn.execute("DELETE FROM settlements WHERE user_id = %s", (user_id,))
        conn.execute("DELETE FROM contacts WHERE user_id = %s", (user_id,))
        conn.execute("DELETE FROM cards WHERE user_id = %s", (user_id,))
        conn.execute("DELETE FROM reward_entries WHERE user_id = %s", (user_id,))
        conn.execute("DELETE FROM card_statements WHERE user_id = %s", (user_id,))
        conn.execute("DELETE FROM parse_reports WHERE user_id = %s", (user_id,))
        conn.execute("DELETE FROM transactions WHERE user_id = %s", (user_id,))
    return {"cleared": True}


@app.delete("/api/account")
def api_delete_account(user_id: str = Depends(get_current_user)):
    """The app's Delete Account button. Removes everything stored for the
    user and then the user, all in one transaction. Unlike clear-db the
    users row goes too, so the account's token stops working."""
    with get_db() as conn:
        for table in (
            "splits",
            "settlements",
            "contacts",
            "cards",
            "reward_entries",
            "card_statements",
            "parse_reports",
            "transactions",
        ):
            conn.execute(f"DELETE FROM {table} WHERE user_id = %s", (user_id,))
        conn.execute("DELETE FROM users WHERE id = %s", (user_id,))
    return {"deleted": True}


@app.get("/api/backup/status")
def api_backup_status(user_id: str = Depends(get_current_user)):
    """Checks if backup data exists on the server for the user, returning counts
    so the mobile client can prompt the user if existing server data is found."""
    with get_db() as conn:
        txn_row = conn.execute("SELECT COUNT(*) as count FROM transactions WHERE user_id = %s", (user_id,)).fetchone()
        split_row = conn.execute("SELECT COUNT(*) as count FROM splits WHERE user_id = %s", (user_id,)).fetchone()
        settlement_row = conn.execute("SELECT COUNT(*) as count FROM settlements WHERE user_id = %s", (user_id,)).fetchone()
        card_row = conn.execute("SELECT COUNT(*) as count FROM cards WHERE user_id = %s", (user_id,)).fetchone()
        contact_row = conn.execute("SELECT COUNT(*) as count FROM contacts WHERE user_id = %s", (user_id,)).fetchone()

        txn_count = txn_row["count"] if txn_row else 0
        split_count = split_row["count"] if split_row else 0
        settlement_count = settlement_row["count"] if settlement_row else 0
        card_count = card_row["count"] if card_row else 0
        contact_count = contact_row["count"] if contact_row else 0

        latest_txn = conn.execute(
            "SELECT MAX(COALESCE(updated_at, created_at)) as max_dt FROM transactions WHERE user_id = %s", (user_id,)
        ).fetchone()
        last_updated = latest_txn["max_dt"] if latest_txn else None

    has_data = (txn_count > 0 or split_count > 0 or settlement_count > 0)
    return {
        "exists": has_data,
        "transaction_count": txn_count,
        "split_count": split_count,
        "settlement_count": settlement_count,
        "card_count": card_count,
        "contact_count": contact_count,
        "last_updated": last_updated,
    }


@app.post("/api/backup/upload")
def api_backup_upload(payload: dict[str, Any], user_id: str = Depends(get_current_user)):
    """Uploads a complete backup from the mobile client. If overwrite=True,
    clears the user's existing records on the server before writing the local
    data. If overwrite=False, performs upserts."""
    overwrite = bool(payload.get("overwrite", False))
    transactions = payload.get("transactions") or []
    splits = payload.get("splits") or []
    settlements = payload.get("settlements") or []
    cards = payload.get("cards") or []
    contacts = payload.get("contacts") or []
    reward_entries = payload.get("reward_entries") or []
    card_statements = payload.get("card_statements") or []

    now = datetime.now(timezone.utc).isoformat()

    with get_db() as conn:
        cur = conn.cursor()
        if overwrite:
            cur.execute("DELETE FROM splits WHERE user_id = %s", (user_id,))
            cur.execute("DELETE FROM settlements WHERE user_id = %s", (user_id,))
            cur.execute("DELETE FROM transactions WHERE user_id = %s", (user_id,))
            if cards:
                cur.execute("DELETE FROM cards WHERE user_id = %s", (user_id,))
            if contacts:
                cur.execute("DELETE FROM contacts WHERE user_id = %s", (user_id,))
            # Apps from before these were backed up don't send the keys at all,
            # and an overwrite from one of them must not wipe what a newer one sent.
            if "reward_entries" in payload:
                cur.execute("DELETE FROM reward_entries WHERE user_id = %s", (user_id,))
            if "card_statements" in payload:
                cur.execute("DELETE FROM card_statements WHERE user_id = %s", (user_id,))

        # 1. Insert/Upsert Transactions
        tx_records = [
            (
                t["id"],
                t.get("bank"),
                t.get("amount"),
                t.get("type"),
                t.get("merchant_raw"),
                t.get("date"),
                t.get("source"),
                t.get("category"),
                t.get("note"),
                1 if t.get("reviewed") else 0,
                t.get("created_at") or now,
                t.get("updated_at") or t.get("created_at") or now,
                t.get("reference"),
                t.get("account_last4"),
                t.get("balance"),
                t.get("sender"),
                t.get("sms_body"),
                t.get("card_id"),
                1 if t.get("needs_contact_match") else 0,
                t.get("location"),
                t.get("latitude"),
                t.get("longitude"),
                t.get("reward_tier"),
                t.get("original_currency"),
                t.get("original_amount"),
                t.get("fx_rate"),
                t.get("fx_markup"),
                t.get("kind"),
                user_id,
            )
            for t in transactions
            if isinstance(t, dict) and t.get("id")
        ]
        if tx_records:
            cur.executemany(
                """INSERT INTO transactions
                   (id, bank, amount, type, merchant_raw, date, source, category, note,
                    reviewed, created_at, updated_at, reference, account_last4, balance,
                    sender, sms_body, card_id, needs_contact_match, location, latitude, longitude, reward_tier,
                    original_currency, original_amount, fx_rate, fx_markup, kind, user_id)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s,
                           %s, %s, %s, %s, %s)
                   ON CONFLICT (id) DO UPDATE SET
                     bank = EXCLUDED.bank,
                     amount = EXCLUDED.amount,
                     type = EXCLUDED.type,
                     merchant_raw = EXCLUDED.merchant_raw,
                     date = EXCLUDED.date,
                     source = EXCLUDED.source,
                     category = EXCLUDED.category,
                     note = EXCLUDED.note,
                     reviewed = EXCLUDED.reviewed,
                     created_at = EXCLUDED.created_at,
                     updated_at = EXCLUDED.updated_at,
                     reference = EXCLUDED.reference,
                     account_last4 = EXCLUDED.account_last4,
                     balance = EXCLUDED.balance,
                     sender = EXCLUDED.sender,
                     sms_body = EXCLUDED.sms_body,
                     card_id = EXCLUDED.card_id,
                     needs_contact_match = EXCLUDED.needs_contact_match,
                     location = EXCLUDED.location,
                     latitude = EXCLUDED.latitude,
                     longitude = EXCLUDED.longitude,
                     reward_tier = EXCLUDED.reward_tier,
                     original_currency = EXCLUDED.original_currency,
                     original_amount = EXCLUDED.original_amount,
                     fx_rate = EXCLUDED.fx_rate,
                     fx_markup = EXCLUDED.fx_markup,
                     kind = EXCLUDED.kind,
                     user_id = EXCLUDED.user_id
                   WHERE transactions.user_id = EXCLUDED.user_id OR transactions.user_id IS NULL""",
                tx_records,
            )

        # 2. Insert/Upsert Splits
        split_records = [
            (
                s["id"],
                s.get("transaction_id"),
                s.get("contact_id"),
                s.get("contact_name"),
                s.get("amount_owed"),
                s.get("original_amount"),
                1 if s.get("settled") else 0,
                s.get("created_at") or now,
                s.get("txn_date"),
                s.get("txn_merchant"),
                s.get("txn_amount"),
                user_id,
            )
            for s in splits
            if isinstance(s, dict) and s.get("id")
        ]
        if split_records:
            cur.executemany(
                """INSERT INTO splits
                   (id, transaction_id, contact_id, contact_name, amount_owed, original_amount,
                    settled, created_at, txn_date, txn_merchant, txn_amount, user_id)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                   ON CONFLICT (id) DO UPDATE SET
                     transaction_id = EXCLUDED.transaction_id,
                     contact_id = EXCLUDED.contact_id,
                     contact_name = EXCLUDED.contact_name,
                     amount_owed = EXCLUDED.amount_owed,
                     original_amount = COALESCE(EXCLUDED.original_amount, splits.original_amount),
                     settled = EXCLUDED.settled,
                     txn_date = EXCLUDED.txn_date,
                     txn_merchant = EXCLUDED.txn_merchant,
                     txn_amount = EXCLUDED.txn_amount,
                     user_id = EXCLUDED.user_id
                   WHERE splits.user_id = EXCLUDED.user_id OR splits.user_id IS NULL""",
                split_records,
            )

        # 3. Insert/Upsert Settlements
        settlement_records = [
            (
                st["id"],
                st.get("contact_id"),
                st.get("contact_name"),
                st.get("amount"),
                st.get("unapplied_amount") or 0,
                st.get("transaction_id"),
                st.get("matched_split_id"),
                st.get("date"),
                st.get("created_at") or now,
                user_id,
            )
            for st in settlements
            if isinstance(st, dict) and st.get("id")
        ]
        if settlement_records:
            cur.executemany(
                """INSERT INTO settlements
                   (id, contact_id, contact_name, amount, unapplied_amount, transaction_id,
                    matched_split_id, date, created_at, user_id)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                   ON CONFLICT (id) DO UPDATE SET
                     contact_id = EXCLUDED.contact_id,
                     contact_name = EXCLUDED.contact_name,
                     amount = EXCLUDED.amount,
                     unapplied_amount = EXCLUDED.unapplied_amount,
                     transaction_id = EXCLUDED.transaction_id,
                     matched_split_id = EXCLUDED.matched_split_id,
                     date = EXCLUDED.date,
                     created_at = EXCLUDED.created_at,
                     user_id = EXCLUDED.user_id
                   WHERE settlements.user_id = EXCLUDED.user_id OR settlements.user_id IS NULL""",
                settlement_records,
            )

        # 4. Insert/Upsert Cards (if provided)
        card_records = [
            (
                c["id"],
                c.get("name"),
                c.get("bank"),
                (c.get("last4") or "").strip() or None,
                c.get("credit_limit"),
                1 if c.get("is_credit_card", True) else 0,
                (c.get("custom_pattern") or "").strip() or None,
                c.get("created_at") or now,
                c.get("statement_day"),
                c.get("due_day"),
                c.get("reward_preset"),
                c.get("reward_program"),
                c.get("origin"),
                c.get("forex_markup"),
                user_id,
            )
            for c in cards
            if isinstance(c, dict) and c.get("id")
        ]
        if card_records:
            cur.executemany(
                """INSERT INTO cards
                   (id, name, bank, last4, credit_limit, is_credit_card, custom_pattern, created_at,
                    statement_day, due_day, reward_preset, reward_program, origin, forex_markup, user_id)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                   ON CONFLICT (id) DO UPDATE SET
                     name = EXCLUDED.name,
                     bank = EXCLUDED.bank,
                     last4 = EXCLUDED.last4,
                     credit_limit = EXCLUDED.credit_limit,
                     is_credit_card = EXCLUDED.is_credit_card,
                     custom_pattern = EXCLUDED.custom_pattern,
                     statement_day = EXCLUDED.statement_day,
                     due_day = EXCLUDED.due_day,
                     reward_preset = EXCLUDED.reward_preset,
                     reward_program = EXCLUDED.reward_program,
                     origin = EXCLUDED.origin,
                     forex_markup = EXCLUDED.forex_markup,
                     user_id = EXCLUDED.user_id
                   WHERE cards.user_id = EXCLUDED.user_id OR cards.user_id IS NULL""",
                card_records,
            )

        # 4b. A card's reward entries and statement amounts
        reward_records = [
            (
                r["id"],
                r.get("card_id"),
                r.get("kind"),
                r.get("cycle_key"),
                r.get("units"),
                r.get("amount"),
                r.get("note"),
                r.get("date"),
                r.get("created_at") or now,
                user_id,
            )
            for r in reward_entries
            if isinstance(r, dict) and r.get("id")
        ]
        if reward_records:
            cur.executemany(
                """INSERT INTO reward_entries
                   (id, card_id, kind, cycle_key, units, amount, note, date, created_at, user_id)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                   ON CONFLICT (id) DO UPDATE SET
                     card_id = EXCLUDED.card_id,
                     kind = EXCLUDED.kind,
                     cycle_key = EXCLUDED.cycle_key,
                     units = EXCLUDED.units,
                     amount = EXCLUDED.amount,
                     note = EXCLUDED.note,
                     date = EXCLUDED.date,
                     created_at = EXCLUDED.created_at,
                     user_id = EXCLUDED.user_id
                   WHERE reward_entries.user_id = EXCLUDED.user_id""",
                reward_records,
            )

        statement_records = [
            (
                cs["id"],
                cs.get("card_id"),
                cs.get("statement_date"),
                cs.get("billed_amount"),
                cs.get("created_at") or now,
                cs.get("paid_at"),
                user_id,
            )
            for cs in card_statements
            if isinstance(cs, dict) and cs.get("id")
        ]
        if statement_records:
            cur.executemany(
                """INSERT INTO card_statements
                   (id, card_id, statement_date, billed_amount, created_at, paid_at, user_id)
                   VALUES (%s, %s, %s, %s, %s, %s, %s)
                   ON CONFLICT (id) DO UPDATE SET
                     card_id = EXCLUDED.card_id,
                     statement_date = EXCLUDED.statement_date,
                     billed_amount = EXCLUDED.billed_amount,
                     created_at = EXCLUDED.created_at,
                     paid_at = EXCLUDED.paid_at,
                     user_id = EXCLUDED.user_id
                   WHERE card_statements.user_id = EXCLUDED.user_id""",
                statement_records,
            )

        # 5. Insert/Upsert Contacts (if provided)
        contact_records = [
            (
                ct["id"],
                (ct.get("name") or "").strip(),
                now,
                user_id,
            )
            for ct in contacts
            if isinstance(ct, dict) and ct.get("id") and (ct.get("name") or "").strip()
        ]
        if contact_records:
            cur.executemany(
                """INSERT INTO contacts (id, name, created_at, user_id)
                   VALUES (%s, %s, %s, %s)
                   ON CONFLICT (id) DO UPDATE SET
                     name = EXCLUDED.name,
                     user_id = EXCLUDED.user_id
                   WHERE contacts.user_id = EXCLUDED.user_id OR contacts.user_id IS NULL""",
                contact_records,
            )

    return {
        "success": True,
        "transactions_count": len(tx_records),
        "splits_count": len(split_records),
        "settlements_count": len(settlement_records),
        "cards_count": len(card_records),
        "contacts_count": len(contact_records),
        "reward_entries_count": len(reward_records),
        "card_statements_count": len(statement_records),
    }
