"""Tiny local web service that wraps ntes-client so the Node app can call it.

Run:  python app.py        (listens on http://127.0.0.1:5001)
"""
import hmac
import os
import re
import threading
import time
from datetime import datetime, timedelta, timezone

from flask import Flask, jsonify, request
from werkzeug.exceptions import HTTPException
from ntes import NTESClient, NTESError

app = Flask(__name__)
client = NTESClient(timeout=25, retries=2)

# PNR lookups. Each attempt opens its own railway session, so a few can run side by side. The
# library's own retries are off: the loop in pnr_status() retries instead, within a time limit.
pnr_client = NTESClient(timeout=15, retries=0)
PNR_AT_ONCE = 3        # stay gentle on the railway site
PNR_WAIT_SECONDS = 25  # longest wait for a free slot before saying we are busy
PNR_TRY_SECONDS = 60   # stop starting new attempts after this
PNR_ATTEMPTS = 8
pnr_slots = threading.BoundedSemaphore(PNR_AT_ONCE)

UNAVAILABLE = "The railway service is not responding right now. Please try again in a few minutes."
BUSY = "Many PNRs are being checked right now. Please try again in a minute."
PNR_NOT_FOUND = "This PNR was not found. Check the number: it may be too old, or not generated yet."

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


def railway_error(error, train_no=None):
    """Turns a raw NTES error into a message for people; the original goes to the log."""
    text = str(error)
    if re.search(r"invalid train|no match found", text, re.IGNORECASE):
        return fail(f"No train with the number {train_no} was found." if train_no else "No train was found.", 404)
    app.logger.warning("NTES request failed: %s", text)
    return fail(UNAVAILABLE, 502)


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
    if not pnr_slots.acquire(timeout=PNR_WAIT_SECONDS):
        return fail(BUSY, 503)
    try:
        return find_pnr(pnr)
    finally:
        pnr_slots.release()


def find_pnr(pnr):
    started = time.monotonic()
    for attempt in range(1, PNR_ATTEMPTS + 1):
        try:
            data = pnr_client.pnr_status(pnr)
            message = data.get("errorMessage") if isinstance(data, dict) else "unexpected answer"
            if not message:
                return ok(data)
        except Exception as e:  # captcha, Pillow or network problems
            message = f"{type(e).__name__}: {e}"
        if re.search(r"not valid|flushed|not yet generated", message, re.IGNORECASE):
            return fail(PNR_NOT_FOUND, 404)  # retrying will not help
        app.logger.warning("PNR attempt %d failed: %s", attempt, message)
        pause = min(attempt, 4)
        if attempt == PNR_ATTEMPTS or time.monotonic() - started + pause > PNR_TRY_SECONDS:
            break
        time.sleep(pause)
    return fail(UNAVAILABLE, 502)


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
        return railway_error(e)


@app.get("/station/<code>")
def station(code):
    """Trains due at a station in the next two hours, with platforms and coach order."""
    if not re.fullmatch(r"[A-Z]{1,6}", code):
        return fail("Station code must be 1 to 6 capital letters.", 400)
    try:
        return ok(client.station_live(code, 2))
    except NTESError as e:
        return railway_error(e)


@app.get("/schedule/<train_no>")
def schedule(train_no):
    if not re.fullmatch(r"\d{4,6}", train_no):
        return fail("Train number must contain 4 to 6 digits.", 400)
    try:
        return ok(client.schedule(train_no))
    except NTESError as e:
        return railway_error(e, train_no)


IST = timezone(timedelta(hours=5, minutes=30))
MAX_RUN_DAYS = 4       # the longest trains are still running on their fourth day
RUN_SEARCH_SECONDS = 40  # do not keep trying older days when NTES is slow


class NoRunFound(NTESError):
    """NTES answered, but the train has no run on any of the days we checked."""


def now_ist():
    """Railway dates are Indian dates; the server clock is usually UTC."""
    return datetime.now(IST)


def _has_run(data):
    # On days a train does not run NTES returns an almost empty record, not an error.
    return isinstance(data, dict) and bool(data.get("STNS"))


def _not_started(data):
    return str(data.get("CPOS", "")).lower().startswith("yet to start")


def _finished(data):
    destination = str(data.get("DSTN") or "").strip().upper()
    return (bool(destination) and str(data.get("CPOS", "")).lower().startswith("arrived")
            and str(data.get("LSTN") or "").strip().upper() == destination)


def live_for(train_no, date_arg):
    """Live status for a given date, or the most useful current run if none is given.

    Without a date we go back day by day from today (Indian time) and prefer the
    latest run that is moving now, then one about to start, then the last finished one.
    """
    if date_arg:
        return client.live_status(train_no, ntes_date(date_arg))
    today = now_ist()
    started = time.monotonic()
    waiting = finished = error = None
    answered = False
    for days_ago in range(MAX_RUN_DAYS):
        if days_ago and time.monotonic() - started > RUN_SEARCH_SECONDS:
            break
        day = today - timedelta(days=days_ago)
        try:
            data = client.live_status(train_no, ntes_date(day.strftime("%d-%m-%Y")))
        except NTESError as e:
            error = e
            continue
        answered = True
        if not _has_run(data):
            continue
        if _not_started(data):
            waiting = waiting or data
        elif _finished(data):
            finished = data
            break  # older runs of this train have finished too
        else:
            return data
    if waiting or finished:
        return waiting or finished
    if error and not answered:
        raise error
    raise NoRunFound("No recent run was found for this train. Pick a date to check another day.")


@app.get("/live/<train_no>")
def live(train_no):
    if not re.fullmatch(r"\d{4,6}", train_no):
        return fail("Train number must contain 4 to 6 digits.", 400)
    try:
        return ok(live_for(train_no, request.args.get("date") or ""))
    except ValueError as e:
        return fail(e, 400)
    except NoRunFound as e:
        return fail(e, 404)
    except NTESError as e:
        return railway_error(e, train_no)


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=int(os.environ.get("NTES_PORT", 5001)))
