"""How much any one visitor can ask of the server, and the security headers on
every answer. Sign-in codes have limits of their own, in main.py.

The counts are in memory, which is enough for a single uvicorn process: a
restart clears them, and none of them guards anything a restart would give away.
"""

import ipaddress
import math
import time
from collections.abc import Callable

from fastapi import HTTPException
from starlette.datastructures import MutableHeaders
from starlette.requests import Request
from starlette.responses import JSONResponse

# https://www.cloudflare.com/ips/, which rarely changes. If Cloudflare adds a
# range that's missing here, visitors arriving through it share one address's
# limits until it's added.
CLOUDFLARE = [
    ipaddress.ip_network(net)
    for net in (
        "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18",
        "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17",
        "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
        "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32",
        "2a06:98c0::/29", "2c0f:f248::/32",
    )
]


def _address(text: str | None) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    try:
        address = ipaddress.ip_address((text or "").strip())
    except ValueError:
        return None
    return getattr(address, "ipv4_mapped", None) or address


def visitor_ip(request: Request) -> str | None:
    """The visitor's address, or None when it can't be known.

    request.client is already past nginx: uvicorn takes the last address in
    X-Forwarded-For, the one nginx itself added, and only when the connection
    came from this machine. That leaves Cloudflare. CF-Connecting-IP is believed
    only from Cloudflare's own addresses, because anyone who reaches the VM
    without going through it can put whatever they like in that header.

    An IPv6 visitor counts as their /64, since one line is given a whole /64."""
    address = _address(request.client.host if request.client else None)
    if address and any(address in net for net in CLOUDFLARE):
        address = _address(request.headers.get("cf-connecting-ip")) or address
    # nginx not passing the address on, or a local run. Everyone would look like
    # this one address, so it can't be limited without locking everyone out.
    if address is None or address.is_loopback or address.is_private:
        return None
    if address.version == 6:
        return str(ipaddress.ip_network((address, 64), strict=False))
    return str(address)


class Limit:
    """At most `most` requests in each stretch of `seconds`, per key."""

    def __init__(self, most: int, seconds: int):
        self.most = most
        self.seconds = seconds
        self.counts: dict[str, int] = {}
        self.ends = 0.0

    def wait(self, key: str) -> int:
        """Counts a request. 0 if it's allowed, or the seconds until the next one is."""
        now = time.monotonic()
        if now >= self.ends:
            self.counts.clear()
            self.ends = now + self.seconds
        self.counts[key] = self.counts.get(key, 0) + 1
        return math.ceil(self.ends - now) if self.counts[key] > self.most else 0


def in_minutes(seconds: float) -> str:
    minutes = max(1, math.ceil(seconds / 60))
    return "1 minute" if minutes == 1 else f"{minutes} minutes"


# Sync is 7 requests, Restore 5 and Backup 2, so 120 a minute is only ever
# reached by something that isn't the app. Signed out, it's per IP address, and
# an Indian mobile carrier can have thousands of people behind one of those.
SIGNED_IN = Limit(120, 60)
SIGNED_OUT = Limit(300, 60)

# On top of those, for what costs more or can be guessed at.
BY_PATH = {
    "/api/auth/verify-otp": Limit(100, 3600),
    "/api/backup/upload": Limit(10, 600),
    "/api/parse-reports": Limit(100, 3600),
}

# A backup is the whole history in one request, about 1 KB a transaction with
# its message, so 32 MB is some 30,000 of them. Everything else is far smaller.
# Signed out there's only a phone number and a code to send.
MAX_BODY = 10 * 1024 * 1024
MAX_BACKUP = 32 * 1024 * 1024
MAX_SIGNED_OUT = 16 * 1024

# The pages use inline scripts and Tailwind's CDN build, so this can't stop an
# injected script from running. It does stop one from loading more code, sending
# what it reads to another site, or the pages being framed by one.
CSP = (
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com; "
    "style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; "
    "base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
)


class LimitsMiddleware:
    """Plain ASGI rather than @app.middleware, which can't see a request's body
    as it arrives. `signed_user` gives the user a request's token is for, going
    by the signature alone, so nothing here waits on the database."""

    def __init__(self, app, signed_user: Callable[[Request], str | None]):
        self.app = app
        self.signed_user = signed_user

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        request = Request(scope)
        path = scope["path"]

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers["X-Content-Type-Options"] = "nosniff"
                headers["X-Frame-Options"] = "DENY"
                headers["Referrer-Policy"] = "same-origin"
                headers["Content-Security-Policy"] = CSP
                # Bank data shouldn't be left in a proxy's or the phone's cache.
                if not path.startswith("/static/"):
                    headers["Cache-Control"] = "no-store"
            await send(message)

        def refuse(status: int, detail: str, headers: dict | None = None):
            return JSONResponse({"detail": detail}, status, headers)(scope, receive, send_with_headers)

        user = self.signed_user(request)
        # Signing in is always counted by address, or each account someone
        # already has would give them more guesses at another's code.
        who = visitor_ip(request) if path.startswith("/api/auth/") else user or visitor_ip(request)
        if who:
            waits = [(SIGNED_IN if who == user else SIGNED_OUT).wait(who)]
            if path in BY_PATH:
                waits.append(BY_PATH[path].wait(who))
            if wait := max(waits):
                return await refuse(
                    429, f"Too many requests. Try again in {in_minutes(wait)}.", {"Retry-After": str(wait)}
                )

        # FastAPI reads the whole body before it looks at the token, so the size
        # has to be settled here.
        limit = MAX_SIGNED_OUT if not user else MAX_BACKUP if path == "/api/backup/upload" else MAX_BODY
        too_big = (413, "That's too much data to send at once.") if user else (401, "Unauthorized")
        length = request.headers.get("content-length", "")
        if length.isdecimal() and int(length) > limit:
            return await refuse(*too_big)

        received = 0

        async def receive_within_limit():
            # Content-Length can be left out, so count what arrives as well.
            nonlocal received
            message = await receive()
            received += len(message.get("body", b""))
            if received > limit:
                raise HTTPException(*too_big)
            return message

        await self.app(scope, receive_within_limit, send_with_headers)
