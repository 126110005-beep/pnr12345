import os
import unittest
from unittest.mock import patch

from app import app, client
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
        self.assertEqual(response.get_json(), {"error": "service unavailable"})


if __name__ == "__main__":
    unittest.main()
