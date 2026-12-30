import os
import secrets
from contextlib import contextmanager

import psycopg
from psycopg.rows import dict_row

from dotenv import load_dotenv

load_dotenv()

DATABASE_URL = os.environ.get("DB")

# Mirrors the mobile app's `transactions` table (app/src/db/schema.ts) column
# for column, so a row from either side maps onto the other with no renaming —
# that's what makes phone <-> server sync a straight copy instead of a translation.
USERS_SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    phone TEXT UNIQUE,
    created_at TEXT
);
"""

SCHEMA = """
CREATE TABLE IF NOT EXISTS transactions (
    id TEXT PRIMARY KEY,
    bank TEXT,
    amount REAL,
    type TEXT,
    merchant_raw TEXT,
    date TEXT,
    source TEXT,
    category TEXT,
    note TEXT,
    reviewed INTEGER DEFAULT 0,
    created_at TEXT,
    updated_at TEXT,
    reference TEXT,
    account_last4 TEXT,
    balance REAL,
    sender TEXT,
    sms_body TEXT,
    card_id TEXT,
    needs_contact_match INTEGER DEFAULT 0,
    location TEXT,
    latitude REAL,
    longitude REAL,
    user_id TEXT
);
"""

# A user-named card or account (e.g. "HDFC Regalia") with a limit and a
# matching rule. last4 is the common case ("debited xx4230" -> card 4230);
# custom_pattern is an optional raw regex for when last4 alone is ambiguous
# (two cards sharing the same last 4 digits, or a bank whose SMS format needs
# something more specific to identify).
CARDS_SCHEMA = """
CREATE TABLE IF NOT EXISTS cards (
    id TEXT PRIMARY KEY,
    name TEXT,
    bank TEXT,
    last4 TEXT,
    credit_limit REAL,
    is_credit_card INTEGER DEFAULT 1,
    custom_pattern TEXT,
    created_at TEXT,
    user_id TEXT
);
"""

# The phone is the only side with real device-contact access, so contacts
# are authored there and pushed up (the reverse of cards, which are
# web-authored and pulled down) — the web side never edits a contact, it's
# a read-only mirror used to populate its own split picker. Deliberately no
# phone-number column: nothing here needs it, and it's PII this app doesn't
# otherwise send off-device.
CONTACTS_SCHEMA = """
CREATE TABLE IF NOT EXISTS contacts (
    id TEXT PRIMARY KEY,
    name TEXT,
    created_at TEXT,
    user_id TEXT
);
"""

# Mirrors the mobile app's `splits` table (app/src/db/schema.ts) column for
# column, plus a few additions. created_at lets the phone pull down what's
# new since its last sync instead of the whole table. txn_date/txn_merchant/
# txn_amount are deliberately denormalized rather than requiring a join to
# `transactions`: a split authored on the phone (SMS-matched, or a manual
# expense with no transaction of its own) has no guarantee its transaction
# ever reaches this server at all, since transactions only sync one
# direction (web/statement -> phone), never the reverse. Storing what the
# web's own Friends page needs to display directly on the split — the same
# way settlements already denormalize contact_name instead of joining
# contacts — means that page never needs a transaction row to exist here.
SPLITS_SCHEMA = """
CREATE TABLE IF NOT EXISTS splits (
    id TEXT PRIMARY KEY,
    transaction_id TEXT,
    contact_id TEXT,
    contact_name TEXT,
    amount_owed REAL,
    original_amount REAL,
    settled INTEGER DEFAULT 0,
    created_at TEXT,
    txn_date TEXT,
    txn_merchant TEXT,
    txn_amount REAL,
    user_id TEXT
);
"""

# Mirrors the mobile app's `settlements` table column for column — like
# splits, mostly authored on the phone (from an SMS credit matched to a
# contact) but pushed up so the web's Friends page can show the same
# payment history, not just what's still owed.
SETTLEMENTS_SCHEMA = """
CREATE TABLE IF NOT EXISTS settlements (
    id TEXT PRIMARY KEY,
    contact_id TEXT,
    contact_name TEXT,
    amount REAL,
    unapplied_amount REAL DEFAULT 0,
    transaction_id TEXT,
    matched_split_id TEXT,
    date TEXT,
    created_at TEXT,
    user_id TEXT
);
"""

# A credit card's own records, kept on the phone: cashback or points credited
# or redeemed, and the billed amount read off a statement. The server only
# holds them for Backup and Restore; the website doesn't show them. Mirrors
# the mobile app's tables of the same names.
REWARD_ENTRIES_SCHEMA = """
CREATE TABLE IF NOT EXISTS reward_entries (
    id TEXT PRIMARY KEY,
    card_id TEXT,
    kind TEXT,
    cycle_key TEXT,
    units REAL,
    amount REAL,
    note TEXT,
    date TEXT,
    created_at TEXT,
    user_id TEXT
);
"""

CARD_STATEMENTS_SCHEMA = """
CREATE TABLE IF NOT EXISTS card_statements (
    id TEXT PRIMARY KEY,
    card_id TEXT,
    statement_date TEXT,
    billed_amount REAL,
    created_at TEXT,
    user_id TEXT
);
"""


# A message the user flagged in the app as read wrong, together with what the
# app read from it, so the parser can be fixed against the bank's real wording.
# Sent one at a time, only when the user taps Report; nothing else from the
# phone's SMS log reaches the server. The parsed_* columns are a copy rather
# than a link to `transactions`, because the phone doesn't back up every
# transaction and the user may edit or delete the one they reported.
PARSE_REPORTS_SCHEMA = """
CREATE TABLE IF NOT EXISTS parse_reports (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    transaction_id TEXT,
    sender TEXT,
    sms_body TEXT,
    parsed_bank TEXT,
    parsed_amount REAL,
    parsed_type TEXT,
    parsed_merchant TEXT,
    parsed_date TEXT,
    reason TEXT,
    note TEXT,
    app_version TEXT,
    platform TEXT,
    status TEXT DEFAULT 'open',
    created_at TEXT,
    parsed_currency TEXT,
    parsed_original_amount REAL
);
"""


# INR per one unit of a foreign currency, shared by every user. See
# exchange_rates.py for how and when it's filled.
EXCHANGE_RATES_SCHEMA = """
CREATE TABLE IF NOT EXISTS exchange_rates (
    currency TEXT PRIMARY KEY,
    inr_per_unit REAL,
    fetched_at TEXT
);
"""


# Sign-in codes asked for in the last hour, which is what limits them (see
# _count_code in main.py). The phone number and address are keyed hashes, and
# rows are dropped once they're too old to count.
OTP_REQUESTS_SCHEMA = """
CREATE TABLE IF NOT EXISTS otp_requests (
    id BIGSERIAL PRIMARY KEY,
    phone TEXT NOT NULL,
    address TEXT,
    sent BOOLEAN NOT NULL DEFAULT TRUE,
    requested_at TIMESTAMPTZ NOT NULL
);
"""

# Only used when JWT_SECRET isn't set. See stored_jwt_secret.
SERVER_SECRETS_SCHEMA = """
CREATE TABLE IF NOT EXISTS server_secrets (
    name TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"""


@contextmanager
def get_db():
    if not DATABASE_URL:
        raise RuntimeError(
            "DB is not set. Put your Neon connection string in server/.env as DB=... "
            "or export it before running uvicorn."
        )
    conn = psycopg.connect(DATABASE_URL, row_factory=dict_row)
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db() -> None:
    with get_db() as conn:
        conn.execute(USERS_SCHEMA)
        conn.execute(SCHEMA)
        conn.execute(CARDS_SCHEMA)
        conn.execute(CONTACTS_SCHEMA)
        conn.execute(SPLITS_SCHEMA)
        conn.execute(SETTLEMENTS_SCHEMA)
        conn.execute(REWARD_ENTRIES_SCHEMA)
        conn.execute(CARD_STATEMENTS_SCHEMA)
        conn.execute(PARSE_REPORTS_SCHEMA)
        conn.execute(EXCHANGE_RATES_SCHEMA)
        conn.execute(OTP_REQUESTS_SCHEMA)
        conn.execute(SERVER_SECRETS_SCHEMA)
        # Added after the initial table, so existing deployments need an
        # explicit migration rather than picking it up from CREATE TABLE IF
        # NOT EXISTS (a no-op once the table already exists). Lets an edit
        # made on the web (e.g. a note) be told apart from a row's original
        # import time, which is what makes last-write-wins sync possible —
        # see /api/transactions/export and the mobile app's syncFromServer.
        conn.execute("ALTER TABLE transactions ADD COLUMN IF NOT EXISTS updated_at TEXT")
        conn.execute("UPDATE transactions SET updated_at = created_at WHERE updated_at IS NULL")
        # Added after splits already existed in deployed databases — see the
        # SPLITS_SCHEMA comment for why these are denormalized rather than
        # requiring a join.
        conn.execute("ALTER TABLE splits ADD COLUMN IF NOT EXISTS txn_date TEXT")
        conn.execute("ALTER TABLE splits ADD COLUMN IF NOT EXISTS txn_merchant TEXT")
        conn.execute("ALTER TABLE splits ADD COLUMN IF NOT EXISTS txn_amount REAL")
        # Multi-user migrations
        conn.execute("ALTER TABLE transactions ADD COLUMN IF NOT EXISTS user_id TEXT")
        conn.execute("ALTER TABLE cards ADD COLUMN IF NOT EXISTS user_id TEXT")
        conn.execute("ALTER TABLE contacts ADD COLUMN IF NOT EXISTS user_id TEXT")
        conn.execute("ALTER TABLE splits ADD COLUMN IF NOT EXISTS user_id TEXT")
        conn.execute("ALTER TABLE settlements ADD COLUMN IF NOT EXISTS user_id TEXT")
        # Backfills existing web-authored splits (the only kind that could
        # already be in this table) from the transaction they reference,
        # which does exist for those, unlike a hypothetical phone-authored one.
        # Only from the same user's: this runs at every start, and a phone can
        # send a split naming any transaction id it likes.
        conn.execute(
            """UPDATE splits SET
                 txn_date = t.date, txn_merchant = t.merchant_raw, txn_amount = t.amount
               FROM transactions t
               WHERE t.id = splits.transaction_id AND t.user_id = splits.user_id AND splits.txn_amount IS NULL"""
        )
        conn.execute("ALTER TABLE settlements ADD COLUMN IF NOT EXISTS unapplied_amount REAL DEFAULT 0")
        conn.execute("ALTER TABLE transactions ADD COLUMN IF NOT EXISTS needs_contact_match INTEGER DEFAULT 0")
        conn.execute("ALTER TABLE transactions ADD COLUMN IF NOT EXISTS location TEXT")
        conn.execute("ALTER TABLE transactions ADD COLUMN IF NOT EXISTS latitude REAL")
        conn.execute("ALTER TABLE transactions ADD COLUMN IF NOT EXISTS longitude REAL")
        conn.execute("ALTER TABLE splits ADD COLUMN IF NOT EXISTS original_amount REAL")
        conn.execute("UPDATE splits SET original_amount = amount_owed WHERE original_amount IS NULL AND settled = 0")
        # A card's statement and due days, reward program and where it was
        # added, and the reward tier picked for a transaction, all set on the
        # phone. Stored so a backup can bring them back on a new phone.
        conn.execute("ALTER TABLE cards ADD COLUMN IF NOT EXISTS statement_day INTEGER")
        conn.execute("ALTER TABLE cards ADD COLUMN IF NOT EXISTS due_day INTEGER")
        conn.execute("ALTER TABLE cards ADD COLUMN IF NOT EXISTS reward_preset TEXT")
        conn.execute("ALTER TABLE cards ADD COLUMN IF NOT EXISTS reward_program TEXT")
        conn.execute("ALTER TABLE cards ADD COLUMN IF NOT EXISTS origin TEXT")
        conn.execute("ALTER TABLE transactions ADD COLUMN IF NOT EXISTS reward_tier TEXT")
        # A spend in another currency: what the message said, and the rate and
        # card markup the phone converted it at. Set on the phone; stored so a
        # backup brings the working back, not just the rupee amount.
        conn.execute("ALTER TABLE transactions ADD COLUMN IF NOT EXISTS original_currency TEXT")
        conn.execute("ALTER TABLE transactions ADD COLUMN IF NOT EXISTS original_amount REAL")
        conn.execute("ALTER TABLE transactions ADD COLUMN IF NOT EXISTS fx_rate REAL")
        conn.execute("ALTER TABLE transactions ADD COLUMN IF NOT EXISTS fx_markup REAL")
        conn.execute("ALTER TABLE cards ADD COLUMN IF NOT EXISTS forex_markup REAL")
        # Whether the phone took it for a card bill payment or salary. Stored so
        # a restore doesn't put them back in Review and in the totals.
        conn.execute("ALTER TABLE transactions ADD COLUMN IF NOT EXISTS kind TEXT")
        # When the user marked a card statement's bill as paid.
        conn.execute("ALTER TABLE card_statements ADD COLUMN IF NOT EXISTS paid_at TEXT")
        # The foreign amount the app read, for a reported spend in another currency.
        conn.execute("ALTER TABLE parse_reports ADD COLUMN IF NOT EXISTS parsed_currency TEXT")
        conn.execute("ALTER TABLE parse_reports ADD COLUMN IF NOT EXISTS parsed_original_amount REAL")
        # An id is only unique to one person: phones make them from a bank
        # reference, which both sides of a transfer share, or take them from
        # the address book, which on Android counts up from 1. While ids had to
        # be unique across everyone, one user's rows could block or change
        # another's. A unique index rather than a primary key, since rows from
        # before there were users have no user_id.
        for table in (
            "transactions",
            "splits",
            "settlements",
            "contacts",
            "cards",
            "reward_entries",
            "card_statements",
        ):
            conn.execute(f"CREATE UNIQUE INDEX IF NOT EXISTS {table}_user_id_id ON {table} (user_id, id)")
            conn.execute(f"ALTER TABLE {table} DROP CONSTRAINT IF EXISTS {table}_pkey")


def stored_jwt_secret() -> str:
    """A random secret for signing tokens, for a server that wasn't given one.
    Kept in the database, or every restart would sign everyone out."""
    with get_db() as conn:
        conn.execute(
            "INSERT INTO server_secrets (name, value) VALUES ('jwt', %s) ON CONFLICT (name) DO NOTHING",
            (secrets.token_hex(32),),
        )
        return conn.execute("SELECT value FROM server_secrets WHERE name = 'jwt'").fetchone()["value"]
