import os
import socket
import unittest
from unittest.mock import patch, MagicMock

from flask import Flask
from Backend.utilities_developer import allowed_origins, make_blueprint, parse_target, resolve_addresses, run_http


class DeveloperUtilitiesTests(unittest.TestCase):
    def setUp(self):
        app = Flask(__name__)
        app.register_blueprint(make_blueprint())
        self.client = app.test_client()

    def test_hashes(self):
        response = self.client.post("/api/utilities/developer/hash", json={"text": "123456789"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["hashes"]["crc32"], "cbf43926")
        self.assertEqual(response.json["bytes"], 9)
        self.assertEqual(len(response.json["hashes"]["sha256"]), 64)

    def test_origins_and_validation(self):
        with patch.dict(os.environ, {"RKHS_HTTP_ALLOWED_ORIGINS": "https://example.com, http://localhost:8000, https://bad.test/path"}):
            self.assertEqual(allowed_origins(), {"https://example.com", "http://localhost:8000"})
            self.assertEqual(parse_target("https://EXAMPLE.com:443/a?q=1")[3:], ("https://example.com", "/a?q=1"))
            for url in ["file:///etc/passwd", "http://user:pass@example.com", "http://example.com:0", "http://example.com/#fragment"]:
                with self.assertRaises(ValueError):
                    parse_target(url)
            self.assertEqual(self.client.post("/api/utilities/developer/http", json={"url": "http://other.test"}).status_code, 403)
            self.assertEqual(self.client.post("/api/utilities/developer/http", json={"url": "https://example.com"},
                                              headers={"Sec-Fetch-Site": "cross-site"}).status_code, 403)
            with self.assertRaises(ValueError):
                run_http({"url": "https://example.com", "method": []})
            with self.assertRaises(ValueError):
                run_http({"url": "https://example.com", "headers": {"Host": "other.test"}})

    @patch("Backend.utilities_developer.socket.getaddrinfo")
    def test_address_filter(self, getaddrinfo):
        getaddrinfo.return_value = [(socket.AF_INET, socket.SOCK_STREAM, 0, "", ("127.0.0.1", 80))]
        self.assertEqual(resolve_addresses("localhost", 80), ["127.0.0.1"])
        getaddrinfo.return_value = [(socket.AF_INET6, socket.SOCK_STREAM, 0, "", ("::ffff:169.254.169.254", 80, 0, 0))]
        with self.assertRaises(ValueError):
            resolve_addresses("example.com", 80)

    @patch.dict(os.environ, {"RKHS_HTTP_ALLOWED_ORIGINS": "https://example.com"})
    @patch("Backend.utilities_developer.resolve_addresses", return_value=["203.0.113.1"])
    @patch("Backend.utilities_developer.PinnedConnection")
    def test_request_pins_address_and_does_not_follow_redirects(self, connection, _resolve):
        response = MagicMock(status=302, reason="Found")
        response.read.return_value = b"redirect"
        response.getheader.return_value = "text/plain"
        response.getheaders.return_value = [("Location", "https://other.test")]
        connection.return_value.getresponse.return_value = response
        result = run_http({"url": "https://example.com/path", "method": "GET"})
        connection.assert_called_once_with("example.com", 443, "203.0.113.1", True)
        self.assertEqual(result["status"], 302)
        connection.return_value.request.assert_called_once()
        connection.return_value.close.assert_called_once()


if __name__ == "__main__":
    unittest.main()
