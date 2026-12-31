import os
import threading
import unittest
from datetime import datetime, timezone
from unittest.mock import patch

import app as service
from app import BUSY, IST, PNR_NOT_FOUND, UNAVAILABLE, app, client, now_ist, pnr_client
from ntes import NTESError


class TrainSearchTests(unittest.TestCase):
    def test_no_match_is_an_empty_search_result(self):
        message = "request failed: No match found for 987654 !"
        with patch.dict(os.environ, {"NTES_SERVICE_TOKEN": ""}):
            with patch.object(client, "search", side_effect=NTESError(message)):
                response = app.test_client().get("/search?q=987654")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), {"data": {"Trains": []}})

    def test_search_service_errors_remain_errors(self):
        with patch.dict(os.environ, {"NTES_SERVICE_TOKEN": ""}):
            with patch.object(client, "search", side_effect=NTESError("service unavailable")):
                response = app.test_client().get("/search?q=12046")

        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.get_json(), {"error": UNAVAILABLE})


class StationBoardTests(unittest.TestCase):
    def test_the_board_covers_the_next_two_hours(self):
        with patch.dict(os.environ, {"NTES_SERVICE_TOKEN": ""}):
            with patch.object(client, "station_live", return_value={"TrainsAtStation": []}) as board:
                response = app.test_client().get("/station/BRC")

        self.assertEqual(response.get_json(), {"data": {"TrainsAtStation": []}})
        board.assert_called_once_with("BRC", 2)

    def test_a_bad_station_code_never_reaches_the_railway(self):
        with patch.dict(os.environ, {"NTES_SERVICE_TOKEN": ""}):
            with patch.object(client, "station_live") as board:
                response = app.test_client().get("/station/BRC&nHr=8")

        self.assertEqual(response.status_code, 400)
        board.assert_not_called()


class ServiceGuardTests(unittest.TestCase):
    def test_requests_without_the_shared_token_are_rejected(self):
        with patch.dict(os.environ, {"NTES_SERVICE_TOKEN": "secret-value"}):
            missing = app.test_client().get("/schedule/12046")
            wrong = app.test_client().get("/schedule/12046", headers={"x-ntes-service-token": "nope"})
            health = app.test_client().get("/health")

        self.assertEqual(missing.status_code, 401)
        self.assertEqual(wrong.status_code, 401)
        self.assertEqual(health.status_code, 200)

    def test_correct_token_is_accepted(self):
        with patch.dict(os.environ, {"NTES_SERVICE_TOKEN": "secret-value"}):
            with patch.object(client, "schedule", return_value={"Stations": []}):
                response = app.test_client().get("/schedule/12046", headers={"x-ntes-service-token": "secret-value"})

        self.assertEqual(response.status_code, 200)

    def test_unexpected_errors_are_json_not_html(self):
        with patch.dict(os.environ, {"NTES_SERVICE_TOKEN": ""}):
            with patch.object(client, "schedule", side_effect=RuntimeError("socket exploded")):
                response = app.test_client().get("/schedule/12046")

        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.get_json(), {"error": "The NTES service had an unexpected problem."})

    def test_unknown_paths_are_json(self):
        with patch.dict(os.environ, {"NTES_SERVICE_TOKEN": ""}):
            response = app.test_client().get("/nothing-here")

        self.assertEqual(response.status_code, 404)
        self.assertIn("error", response.get_json())


class FriendlyErrorTests(unittest.TestCase):
    def get(self, path, method, error):
        with patch.dict(os.environ, {"NTES_SERVICE_TOKEN": ""}):
            with patch.object(client, method, side_effect=NTESError(error)):
                return app.test_client().get(path)

    def test_an_unknown_train_number_is_not_found(self):
        raw = "request failed: Invalid Train No./Name 99999 !"
        for path, method in (("/schedule/99999", "schedule"), ("/live/99999?date=2026-12-28", "live_status")):
            with self.subTest(path=path):
                response = self.get(path, method, raw)
                self.assertEqual(response.status_code, 404)
                self.assertEqual(response.get_json(), {"error": "No train with the number 99999 was found."})

    def test_raw_railway_errors_are_not_shown(self):
        response = self.get("/schedule/12951", "schedule", "request failed: HTTPSConnectionPool(host='x')")
        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.get_json(), {"error": UNAVAILABLE})


class PnrLookupTests(unittest.TestCase):
    PNR = "/pnr/2101234567"

    def setUp(self):
        env = patch.dict(os.environ, {"NTES_SERVICE_TOKEN": ""})
        sleep = patch.object(service.time, "sleep")
        env.start()
        self.sleep = sleep.start()
        self.addCleanup(env.stop)
        self.addCleanup(sleep.stop)

    def test_a_missed_captcha_is_retried(self):
        answers = [NTESError("captcha not matched"), {"errorMessage": "SERVER CONNECTION FAILED"}, {"trainNumber": "12046"}]
        with patch.object(pnr_client, "pnr_status", side_effect=answers) as lookup:
            response = app.test_client().get(self.PNR)
        self.assertEqual(response.get_json(), {"data": {"trainNumber": "12046"}})
        self.assertEqual(lookup.call_count, 3)

    def test_an_unknown_pnr_is_not_retried(self):
        with patch.object(pnr_client, "pnr_status", return_value={"errorMessage": "Flushed Pnr Or Pnr Not Yet Generated"}) as lookup:
            response = app.test_client().get(self.PNR)
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.get_json(), {"error": PNR_NOT_FOUND})
        self.assertEqual(lookup.call_count, 1)

    def test_attempts_stop_and_the_reason_stays_private(self):
        with patch.object(pnr_client, "pnr_status", side_effect=NTESError("captcha solve failed")) as lookup:
            response = app.test_client().get(self.PNR)
        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.get_json(), {"error": UNAVAILABLE})
        self.assertEqual(lookup.call_count, service.PNR_ATTEMPTS)

    def test_no_new_attempt_starts_after_the_time_limit(self):
        clock = iter([0, 59, 59, 59])
        with patch.object(service.time, "monotonic", side_effect=lambda: next(clock)):
            with patch.object(pnr_client, "pnr_status", side_effect=NTESError("timed out")) as lookup:
                service_response = self._find()
        self.assertEqual(service_response[1], 502)
        self.assertEqual(lookup.call_count, 2)

    def _find(self):
        with app.app_context():
            return service.find_pnr("2101234567")

    def test_lookups_run_side_by_side(self):
        together = threading.Barrier(service.PNR_AT_ONCE, timeout=5)

        def lookup(_pnr):
            together.wait()  # only passes if every slot is in use at the same moment
            return {"trainNumber": "12046"}

        statuses = []
        with patch.object(pnr_client, "pnr_status", side_effect=lookup):
            threads = [threading.Thread(target=lambda: statuses.append(app.test_client().get(self.PNR).status_code))
                       for _ in range(service.PNR_AT_ONCE)]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join(10)
        self.assertEqual(statuses, [200] * service.PNR_AT_ONCE)

    def test_a_full_queue_answers_busy_instead_of_hanging(self):
        with patch.object(service, "PNR_WAIT_SECONDS", 0.01):
            for _ in range(service.PNR_AT_ONCE):
                service.pnr_slots.acquire()
            try:
                response = app.test_client().get(self.PNR)
            finally:
                for _ in range(service.PNR_AT_ONCE):
                    service.pnr_slots.release()
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.get_json(), {"error": BUSY})


class InputValidationTests(unittest.TestCase):
    def test_train_numbers_must_be_four_to_six_digits(self):
        with patch.dict(os.environ, {"NTES_SERVICE_TOKEN": ""}):
            for path in ("/schedule/12", "/schedule/abcd", "/live/1234567", "/live/x1234"):
                with self.subTest(path=path):
                    self.assertEqual(app.test_client().get(path).status_code, 400)

    def test_impossible_or_malformed_live_dates_are_client_errors(self):
        with patch.dict(os.environ, {"NTES_SERVICE_TOKEN": ""}):
            for date in ("2026-02-31", "garbage", "31/12/2026"):
                with self.subTest(date=date):
                    self.assertEqual(app.test_client().get(f"/live/12046?date={date}").status_code, 400)

    def test_pnr_must_be_ten_digits(self):
        with patch.dict(os.environ, {"NTES_SERVICE_TOKEN": ""}):
            for pnr in ("123", "12345678901", "abcdefghij"):
                with self.subTest(pnr=pnr):
                    self.assertEqual(app.test_client().get(f"/pnr/{pnr}").status_code, 400)

    def test_short_train_search_is_empty_without_calling_ntes(self):
        with patch.dict(os.environ, {"NTES_SERVICE_TOKEN": ""}):
            with patch.object(client, "search", side_effect=AssertionError("must not be called")):
                response = app.test_client().get("/search?q=ab")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), {"data": {"Trains": []}})


class CurrentRunTests(unittest.TestCase):
    STOPS = [{"SC": "CDG"}, {"SC": "NDLS"}]
    RUNNING = {"STNS": STOPS, "CPOS": "Departed from UMB at 13:05", "LSTN": "UMB", "DSTN": "NDLS"}
    WAITING = {"STNS": STOPS, "CPOS": "Yet to start from its source", "LSTN": "", "DSTN": "NDLS"}
    FINISHED = {"STNS": STOPS, "CPOS": "Arrived at NEW DELHI(NDLS) at 15:21", "LSTN": "NDLS", "DSTN": "NDLS"}

    def pick(self, today, yesterday):
        results = iter([today, yesterday])

        def fake(train_no, date):
            value = next(results)
            if isinstance(value, Exception):
                raise value
            return value

        with patch.dict(os.environ, {"NTES_SERVICE_TOKEN": ""}):
            with patch.object(client, "live_status", side_effect=fake):
                return app.test_client().get("/live/12046").get_json()

    def test_a_train_running_now_wins(self):
        self.assertEqual(self.pick(self.WAITING, self.RUNNING), {"data": self.RUNNING})
        self.assertEqual(self.pick(self.RUNNING, self.FINISHED), {"data": self.RUNNING})

    def test_missing_station_codes_do_not_prove_a_run_finished(self):
        stopped = {"STNS": self.STOPS, "CPOS": "Arrived at UMB"}
        self.assertEqual(self.pick(self.WAITING, stopped), {"data": stopped})

    def test_an_upcoming_run_beats_one_that_already_finished(self):
        self.assertEqual(self.pick(self.WAITING, self.FINISHED), {"data": self.WAITING})

    def test_a_finished_run_is_used_when_nothing_else_exists(self):
        self.assertEqual(self.pick(NTESError("no run today"), self.FINISHED), {"data": self.FINISHED})

    def test_no_run_at_all_is_an_error(self):
        with patch.dict(os.environ, {"NTES_SERVICE_TOKEN": ""}):
            with patch.object(client, "live_status", side_effect=NTESError("none")):
                response = app.test_client().get("/live/12046")
        self.assertEqual(response.status_code, 502)


class RunSearchTests(unittest.TestCase):
    """Runs keyed by how many days ago they started; EMPTY is what NTES sends on a non-running day."""
    EMPTY = {"AlertMsg": "", "AlertMsgHindi": "", "SchType": "WTT"}
    # 01:00 on 28 Dec in India is still 27 Dec in UTC.
    NOW = datetime(2026, 12, 27, 19, 30, tzinfo=timezone.utc)

    def search(self, by_date):
        asked = []

        def fake(train_no, date):
            asked.append(date)
            return by_date.get(date, self.EMPTY)

        with patch.dict(os.environ, {"NTES_SERVICE_TOKEN": ""}):
            with patch("app.now_ist", return_value=self.NOW.astimezone(IST)):
                with patch.object(client, "live_status", side_effect=fake):
                    return app.test_client().get("/live/12301"), asked

    def test_today_is_the_indian_date_even_when_the_server_runs_on_utc(self):
        response, asked = self.search({"28-Dec-2026": CurrentRunTests.RUNNING})
        self.assertEqual(asked, ["28-Dec-2026"])
        self.assertEqual(response.get_json(), {"data": CurrentRunTests.RUNNING})
        self.assertEqual(now_ist().utcoffset().total_seconds(), 5.5 * 3600)

    def test_a_non_running_day_does_not_hide_the_run_that_is_about_to_start(self):
        response, _ = self.search({"28-Dec-2026": CurrentRunTests.WAITING, "26-Dec-2026": CurrentRunTests.FINISHED})
        self.assertEqual(response.get_json(), {"data": CurrentRunTests.WAITING})

    def test_a_long_distance_train_that_left_three_days_ago_is_found(self):
        response, asked = self.search({"25-Dec-2026": CurrentRunTests.RUNNING})
        self.assertEqual(response.get_json(), {"data": CurrentRunTests.RUNNING})
        self.assertEqual(len(asked), 4)

    def test_the_search_stops_once_a_finished_run_is_seen(self):
        _, asked = self.search({"28-Dec-2026": CurrentRunTests.WAITING, "27-Dec-2026": CurrentRunTests.FINISHED})
        self.assertEqual(asked, ["28-Dec-2026", "27-Dec-2026"])

    def test_a_train_with_no_recent_run_is_not_found(self):
        response, _ = self.search({})
        self.assertEqual(response.status_code, 404)


if __name__ == "__main__":
    unittest.main()
