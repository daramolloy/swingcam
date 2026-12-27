#!/usr/bin/env python3
"""End-to-end test of swingcam_relay.py: a fake GSPro Connect TCP server receives a shot that an
app-side WebSocket client sends over HTTPS (self-signed certificate). Standard library only.
Run: python3 relay/test_relay.py   (npm test runs it)."""
import base64
import json
import os
import secrets
import socket
import ssl
import sys
import tempfile
import threading
import time
import unittest
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import swingcam_relay as relay  # noqa: E402

# the message src/bridge/openConnect.ts builds (see tests/unit/v2-gspro.test.ts)
APP_SHOT = {
    "DeviceID": "swingcam", "Units": "Yards", "ShotNumber": 1, "APIversion": "1",
    "BallData": {"Speed": 132.5, "SpinAxis": 3.5, "TotalSpin": 7097, "BackSpin": 7084, "SideSpin": 433, "HLA": -1.25, "VLA": 16.3},
    "ClubData": {"Speed": 90.0},
    "ShotDataOptions": {"ContainsBallData": True, "ContainsClubData": True, "LaunchMonitorIsReady": True, "LaunchMonitorBallDetected": True, "IsHeartBeat": False},
}


class FakeGSPro:
    """Listens like GSPro Connect, collects every JSON object, replies Code 200 to shots."""

    def __init__(self):
        self.srv = socket.socket()
        self.srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.srv.bind(("127.0.0.1", 0))
        self.srv.listen(1)
        self.port = self.srv.getsockname()[1]
        self.messages = []
        self.cond = threading.Condition()
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self):
        dec = json.JSONDecoder()
        while True:
            try:
                c, _ = self.srv.accept()
            except OSError:
                return
            buf = ""
            while True:
                try:
                    data = c.recv(65536)
                except OSError:
                    break
                if not data:
                    break
                buf += data.decode()
                while buf.strip():
                    buf = buf.lstrip()
                    try:
                        obj, end = dec.raw_decode(buf)
                    except ValueError:
                        break
                    buf = buf[end:]
                    with self.cond:
                        self.messages.append(obj)
                        self.cond.notify_all()
                    if not obj["ShotDataOptions"]["IsHeartBeat"]:
                        c.sendall(json.dumps({"Code": 200, "Message": "Shot received successfully", "Player": {"Handed": "RH", "Club": "I7"}}).encode())

    def wait_for(self, pred, timeout=10):
        end = time.time() + timeout
        with self.cond:
            while True:
                for m in self.messages:
                    if pred(m):
                        return m
                left = end - time.time()
                if left <= 0:
                    raise AssertionError("fake GSPro did not receive the message; got %r" % self.messages)
                self.cond.wait(left)

    def close(self):
        self.srv.close()


class WsTestClient:
    """Minimal masked-frame WebSocket client over TLS."""

    def __init__(self, port):
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        self.sock = ctx.wrap_socket(socket.create_connection(("127.0.0.1", port), timeout=10), server_hostname="localhost")
        key = base64.b64encode(secrets.token_bytes(16)).decode()
        self.sock.sendall(("GET /ws HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                           "Sec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\n\r\n" % (port, key)).encode())
        self.rfile = self.sock.makefile("rb")
        status = self.rfile.readline().decode()
        assert " 101 " in status, status
        headers = {}
        while True:
            line = self.rfile.readline().decode().strip()
            if not line:
                break
            k, v = line.split(":", 1)
            headers[k.strip().lower()] = v.strip()
        assert headers["sec-websocket-accept"] == relay.ws_accept_key(key)

    def send(self, obj):
        self.sock.sendall(relay.ws_frame(json.dumps(obj).encode(), mask=True))

    def recv(self, pred=lambda m: True):
        while True:
            fin, op, data = relay.ws_read_frame(self.rfile)
            m = json.loads(data)
            if pred(m):
                return m

    def close(self):
        try:
            self.sock.sendall(relay.ws_frame(b"\x03\xe8", 8, mask=True))
        finally:
            self.sock.close()


class RelayEndToEnd(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp()
        cls.app = os.path.join(cls.tmp, "app")
        os.makedirs(cls.app)
        with open(os.path.join(cls.app, "index.html"), "w") as f:
            f.write("<!doctype html><title>swingcam</title>")
        cls.gs = FakeGSPro()
        cls.gspro = relay.GSPro("127.0.0.1", cls.gs.port, heartbeat_s=0.2)
        cls.srv = relay.make_server(cls.app, "127.0.0.1", 0, cls.gspro, tls=True, cert_dir=os.path.join(cls.tmp, "cert"))
        cls.port = cls.srv.server_address[1]
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.gspro.start()

    @classmethod
    def tearDownClass(cls):
        cls.gspro.stop()
        cls.srv.shutdown()
        cls.srv.server_close()
        cls.gs.close()

    def _get(self, path):
        ctx = ssl.create_default_context(cafile=os.path.join(self.tmp, "cert", "cert.pem"))
        ctx.check_hostname = False  # the certificate names this PC's LAN IPs and localhost
        return urllib.request.urlopen("https://127.0.0.1:%d%s" % (self.port, path), context=ctx, timeout=10)

    def test_serves_the_app_over_https_with_its_own_certificate(self):
        r = self._get("/")
        self.assertEqual(r.status, 200)
        self.assertIn(b"swingcam", r.read())
        st = json.loads(self._get("/swingcam-relay.json").read())
        self.assertTrue(st["relay"])

    def test_heartbeat_reaches_gspro(self):
        hb = self.gs.wait_for(lambda m: m["ShotDataOptions"]["IsHeartBeat"])
        self.assertEqual(hb["APIversion"], "1")
        self.assertEqual(hb["DeviceID"], "swingcam")
        self.assertNotIn("BallData", hb)
        self.assertFalse(hb["ShotDataOptions"]["ContainsBallData"])

    def test_shot_from_the_app_reaches_gspro_as_open_connect_v1(self):
        ws = WsTestClient(self.port)
        try:
            ws.recv(lambda m: m["type"] == "status")
            # the app says it is ready (at address); GSPro sees the ready flags in a heartbeat
            ws.send({"type": "ready", "ready": True, "ballDetected": True})
            self.gs.wait_for(lambda m: m["ShotDataOptions"]["IsHeartBeat"] and m["ShotDataOptions"]["LaunchMonitorIsReady"] and m["ShotDataOptions"]["LaunchMonitorBallDetected"])
            ws.send({"type": "shot", "openConnect": APP_SHOT})
            ack = ws.recv(lambda m: m["type"] == "shot-ack")
            self.assertTrue(ack["forwarded"])
            shot = self.gs.wait_for(lambda m: not m["ShotDataOptions"]["IsHeartBeat"])
            self.assertEqual(set(shot), {"DeviceID", "Units", "ShotNumber", "APIversion", "BallData", "ClubData", "ShotDataOptions"})
            self.assertEqual(shot["APIversion"], "1")
            self.assertEqual(shot["Units"], "Yards")
            self.assertEqual(shot["ShotNumber"], ack["shotNumber"])
            self.assertEqual(shot["BallData"], APP_SHOT["BallData"])  # mph, degrees, rpm unchanged
            self.assertEqual(shot["ClubData"], {"Speed": 90.0})
            self.assertEqual(shot["ShotDataOptions"], APP_SHOT["ShotDataOptions"])
            # GSPro's reply comes back to the app
            reply = ws.recv(lambda m: m["type"] == "gspro")
            self.assertEqual(reply["reply"]["Code"], 200)
            # a bad shot is refused, not forwarded
            n = len(self.gs.messages)
            ws.send({"type": "shot", "openConnect": {"BallData": {"Speed": "fast"}}})
            err = ws.recv(lambda m: m["type"] == "error")
            self.assertIn("BallData", err["error"])
            time.sleep(0.3)
            self.assertFalse(any(not m["ShotDataOptions"]["IsHeartBeat"] for m in self.gs.messages[n:]))
        finally:
            ws.close()


class Units(unittest.TestCase):
    def test_websocket_frames_round_trip(self):
        import io
        for n in (5, 300, 70000):
            payload = secrets.token_bytes(n)
            fin, op, data = relay.ws_read_frame(io.BytesIO(relay.ws_frame(payload, 2, mask=True)))
            self.assertEqual((fin, op, data), (True, 2, payload))

    def test_accept_key_matches_rfc6455_example(self):
        self.assertEqual(relay.ws_accept_key("dGhlIHNhbXBsZSBub25jZQ=="), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=")


if __name__ == "__main__":
    unittest.main(verbosity=2)
