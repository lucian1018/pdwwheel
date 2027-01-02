"""Server-to-server, read-only product sync. No dealer is enabled by default."""

from __future__ import annotations

import hashlib
import hmac
import math
import os
import re
import time
from collections import defaultdict, deque
from threading import Lock

from flask import Blueprint, Response, current_app, jsonify, request

from .config import Settings
from .dealer_catalog import DealerCatalog


DEALER_CODE = r"[A-Z][A-Z0-9_]{0,31}"
TOKEN = re.compile(rf"pdw_({DEALER_CODE})\.[A-Za-z0-9_-]{{43}}")
REQUESTS_PER_MINUTE = 30


def authenticated_dealer():
    scheme, _, token = request.headers.get("Authorization", "").partition(" ")
    match = TOKEN.fullmatch(token)
    if scheme.lower() != "bearer" or not match:
        return None

    code = match[1]
    expected = os.environ.get(f"PDW_DEALER_{code}_SHA256", "")
    digest = hashlib.sha256(token.encode("ascii")).hexdigest()
    if re.fullmatch("[0-9a-f]{64}", expected) and hmac.compare_digest(digest, expected):
        return code
    return None


class DealerLimits:
    """Sliding window per configured dealer, scoped to one server process."""

    def __init__(self):
        self.history = defaultdict(deque)
        self.lock = Lock()

    def retry_after(self, code: str) -> int:
        with self.lock:
            now = time.monotonic()
            calls = self.history[code]
            while calls and calls[0] <= now - 60:
                calls.popleft()
            if len(calls) >= REQUESTS_PER_MINUTE:
                return max(1, math.ceil(calls[0] + 60 - now))
            calls.append(now)
            return 0


def create_dealer_api(settings: Settings) -> Blueprint:
    api = Blueprint("dealer", __name__, url_prefix="/api/v1")
    catalog = DealerCatalog(settings)
    limits = DealerLimits()

    @api.after_request
    def private_response(response):
        response.vary.add("Authorization")
        response.headers["Cache-Control"] = (
            "private, no-cache" if response.status_code in (200, 304) else "no-store"
        )
        return response

    @api.get("/products")
    def products():
        code = authenticated_dealer()
        if code is None:
            return jsonify(error="unauthorized"), 401, {"WWW-Authenticate": 'Bearer realm="dealer"'}

        retry = limits.retry_after(code)
        if retry:
            return jsonify(error="rate_limit_exceeded"), 429, {"Retry-After": str(retry)}
        if request.args:
            return jsonify(error="unsupported_query"), 400

        try:
            body, etag = catalog.snapshot()
        except (OSError, ValueError, TypeError, KeyError, AttributeError, OverflowError):
            current_app.logger.exception("Could not build dealer catalog")
            return jsonify(error="catalog_unavailable"), 503, {"Retry-After": "60"}

        if request.if_none_match.contains_weak(etag):
            response = Response(status=304)
        else:
            response = Response(body, mimetype="application/json")
        response.set_etag(etag)
        return response

    return api
