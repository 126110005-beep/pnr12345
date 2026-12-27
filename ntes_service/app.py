"""Tiny local web service that wraps ntes-client so the Node app can call it.

Run:  python app.py        (listens on http://127.0.0.1:5001)
"""
import hmac
import os
import re
import threading
import time
from datetime import datetime, timedelta

from flask import Flask, jsonify, request
from werkzeug.exceptions import HTTPException
from ntes import NTESClient, NTESError

app = Flask(__name__)
client = NTESClient(timeout=25, retries=2)
pnr_lock = threading.Lock()  # PNR uses a captcha session; do one at a time

MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
          "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def ok(data):
    return jsonify({"data": data})


def fail(message, status=502):
    return jsonify({"error": str(message).strip() or "Request failed"}), status


def ntes_date(value):
    """DD-MM-YYYY or YYYY-MM-DD -> DD-Mon-YYYY (what NTES wants)."""
    m = re.fullmatch(r"(\d{2})-(\d{2})-(\d{4})", value or "")
    if m:
        d, mo, y = int(m[1]), int(m[2]), int(m[3])
    else:
        m = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})", value or "")
        if not m:
            raise ValueError("Date must be DD-MM-YYYY or YYYY-MM-DD.")
        y, mo, d = int(m[1]), int(m[2]), int(m[3])
    datetime(y, mo, d)  # raises ValueError for impossible dates
    return f"{d:02d}-{MONTHS[mo - 1]}-{y}"


@app.errorhandler(Exception)
def unexpected_error(error):
    """Always answer with JSON so the Node server can show a clean message."""
    if isinstance(error, HTTPException):
        return fail(error.description, error.code or 500)
    app.logger.exception("Unhandled NTES service error")
    return fail("The NTES service had an unexpected problem.", 502)


@app.get("/")
@app.get("/health")
def health():
    return jsonify({"status": "ok"})


@app.before_request
def require_service_token():
    if request.path in ("/", "/health"):
        return None
    expected = os.environ.get("NTES_SERVICE_TOKEN")
    if not expected:
        if os.environ.get("VERCEL"):
            return fail("NTES_SERVICE_TOKEN is not configured.", 503)
        return None
    supplied = request.headers.get("x-ntes-service-token", "")
    if not hmac.compare_digest(supplied, expected):
        return fail("NTES service authorization required.", 401)
    return None


@app.get("/pnr/<pnr>")
def pnr_status(pnr):
    if not re.fullmatch(r"\d{10}", pnr):
        return fail("PNR must be exactly 10 digits.", 400)
    last = "PNR service is unavailable."
    with pnr_lock:
        for attempt in range(1, 5):
            try:
                data = client.pnr_status(pnr)
                msg = data.get("errorMessage") if isinstance(data, dict) else None
                if not msg:
                    return ok(data)
            except NTESError as e:
                msg = str(e)
            except Exception as e:  # captcha/Pillow/network problems
                msg = f"{type(e).__name__}: {e}"
            last = msg
            low = msg.lower()
            if "not valid" in low or "flushed" in low or "not yet generated" in low:
                return fail(msg, 404)  # retrying will not help
            time.sleep(2 * attempt)
    return fail(last, 502)


@app.get("/search")
def search():
    q = (request.args.get("q") or "").strip()
    if len(q) < 3:  # NTES rejects queries shorter than 3 characters
        return ok({"Trains": []})
    if len(q) > 100:
        return fail("Search query is too long.", 400)
    try:
        return ok(client.search(q))
    except NTESError as e:
        if re.search(r"\bNo match found\b", str(e), re.IGNORECASE):
            return ok({"Trains": []})
        return fail(e)


@app.get("/schedule/<train_no>")
def schedule(train_no):
    if not re.fullmatch(r"\d{4,6}", train_no):
        return fail("Train number must contain 4 to 6 digits.", 400)
    try:
        return ok(client.schedule(train_no))
    except NTESError as e:
        return fail(e)


def live_for(train_no, date_arg):
    """Live status for a given date, or best-effort 'current run' if none."""
    if date_arg:
        return client.live_status(train_no, ntes_date(date_arg))
    today = datetime.now()
    candidates = [today, today - timedelta(days=1)]
    first = None
    for day in candidates:
        try:
            data = client.live_status(train_no, ntes_date(day.strftime("%d-%m-%Y")))
        except NTESError:
            continue
        first = first or data
        if not str(data.get("CPOS", "")).lower().startswith("yet to start"):
            return data
    if first is None:
        raise NTESError("No running instance found for this train.")
    return first


@app.get("/live/<train_no>")
def live(train_no):
    if not re.fullmatch(r"\d{4,6}", train_no):
        return fail("Train number must contain 4 to 6 digits.", 400)
    try:
        return ok(live_for(train_no, request.args.get("date") or ""))
    except ValueError as e:
        return fail(e, 400)
    except NTESError as e:
        return fail(e)


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=int(os.environ.get("NTES_PORT", 5001)))
