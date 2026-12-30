import os
from pathlib import Path
import socket
import tempfile
import unittest
from unittest.mock import patch, MagicMock

from flask import Flask
from Backend import utilities_server as server


class ServerToolsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        app = Flask(__name__)
        app.register_blueprint(server.make_blueprint(lambda: self.root))
        self.client = app.test_client()
        self.base = "/api/utilities/server"

    def test_disk_scan_and_limits(self):
        (self.root / "folder").mkdir()
        (self.root / "folder" / "large.bin").write_bytes(b"x" * 100)
        (self.root / "small.txt").write_bytes(b"abc")
        (self.root / "link").symlink_to(self.root / "folder", target_is_directory=True)
        result = server.analyze_disk(str(self.root))
        self.assertEqual(result["bytes"], 103)
        self.assertEqual(result["folders"][0], {"name": "folder", "bytes": 100})
        self.assertFalse(result["partial"])
        self.assertTrue(server.analyze_disk(str(self.root), max_entries=1)["partial"])
        with patch.dict(os.environ, {"RKHS_DISK_ROOTS": str(self.root)}):
            self.assertEqual(self.client.get(self.base + "/disk?root=0").status_code, 200)
            self.assertEqual(self.client.get(self.base + "/disk?root=../").status_code, 400)
            self.assertEqual(self.client.get(self.base + "/disk?root=1").status_code, 400)

    def test_configured_sources_only(self):
        log = self.root / "backend.log"
        log.write_text("first\nlast\n")
        env = {"RKHS_LOG_FILES": str(log), "RKHS_SERVICE_UNITS": "rkhs.service,--evil,other.socket",
               "RKHS_NETWORK_TARGETS": "localhost:5000,--evil:80,invalid,127.0.0.1:3000",
               "RKHS_HEALTH_URLS": "http://localhost:5000/health,file:///etc/passwd"}
        with patch.dict(os.environ, env):
            config = self.client.get(self.base + "/config").json
            self.assertEqual(len(config["targets"]), 2)
            self.assertEqual(config["units"], ["rkhs.service"])
            self.assertEqual(len(config["healthUrls"]), 1)
            self.assertEqual(self.client.get(self.base + "/logs?source=file:0").json["text"], "first\nlast\n")
            self.assertEqual(self.client.get(self.base + "/logs?source=file:1").status_code, 400)
            self.assertEqual(self.client.get(self.base + "/logs?source=journal:other.service").status_code, 400)
            self.assertEqual(self.client.post(self.base + "/network", json={"target": 99, "mode": "tcp"}).status_code, 400)
            self.assertEqual(self.client.post(self.base + "/network", json=[]).status_code, 400)
        self.assertEqual(self.client.get(self.base + "/config", headers={"Sec-Fetch-Site": "cross-site"}).status_code, 403)
        self.assertEqual(self.client.get(self.base + "/config", headers={"Origin": "https://evil.test"}).status_code, 403)

    @patch("Backend.utilities_server.socket.getaddrinfo")
    def test_dns_and_ping_restrict_target(self, resolve):
        resolve.return_value = [(socket.AF_INET, socket.SOCK_STREAM, 0, "", ("127.0.0.1", 5000))]
        result = server.check_network({"host": "localhost", "port": 5000}, "dns")
        self.assertEqual(result["addresses"], ["127.0.0.1"])
        with self.assertRaises(ValueError):
            server.check_network({"host": "localhost", "port": 5000}, "arbitrary")

    @patch("Backend.utilities_server.shutil.which", return_value="/usr/bin/ping")
    @patch("Backend.utilities_server.subprocess.run")
    def test_ping_and_systemd_status(self, run, _which):
        run.return_value = MagicMock(returncode=0, stdout="reply", stderr="")
        result = server.check_network({"host": "localhost", "port": 5000}, "ping")
        self.assertTrue(result["connected"])
        self.assertEqual(run.call_args.args[0][-1], "localhost")
        run.return_value = MagicMock(returncode=0, stdout="LoadState=loaded\nActiveState=active\nSubState=running\nMainPID=123\n")
        status = server.service_status("rkhs.service")
        self.assertTrue(status["available"])
        self.assertEqual(status["pid"], "123")

    @patch("Backend.utilities_server.resolve_addresses", return_value=["127.0.0.1"])
    @patch("Backend.utilities_server.PinnedConnection")
    def test_health_checks_do_not_follow_redirects(self, connection, _resolve):
        connection.return_value.getresponse.return_value = MagicMock(status=302)
        result = server.check_health("http://localhost:3000/path")
        self.assertFalse(result["ok"])
        self.assertEqual(result["status"], 302)
        connection.return_value.request.assert_called_once_with("GET", "/path", headers={"Accept-Encoding": "identity"})
        connection.return_value.close.assert_called_once()

    @unittest.skipIf(server.psutil is None, "Install server tools requirements")
    def test_real_system_and_process_snapshots(self):
        system = self.client.get(self.base + "/system")
        self.assertEqual(system.status_code, 200)
        self.assertGreater(system.json["memory"]["total"], 0)
        processes = self.client.get(self.base + "/processes?sort=memory")
        self.assertEqual(processes.status_code, 200)
        self.assertTrue(processes.json["items"])
        self.assertNotIn("cmdline", processes.json["items"][0])


if __name__ == "__main__":
    unittest.main()
