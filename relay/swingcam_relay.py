#!/usr/bin/env python3
"""swingcam relay: swingcam (phone or iPad) -> GSPro Open Connect v1.

One file, Python 3.8+ standard library only (no pip install). Run it on the PC that runs GSPro:

    python swingcam_relay.py --app path\\to\\swingcam\\dist

It does three things:
  1. Serves a copy of the built swingcam app over HTTPS on the LAN (default port 8443) with a
     self-signed certificate it generates itself (RSA 2048, kept in ~/.swingcam-relay/). The phone
     opens https://<PC IP>:8443/ and accepts the certificate warning once. Because the page and the
     relay are the same origin, there is no mixed-content block and no CORS.
  2. Accepts shots from the app over a WebSocket on the same port (path /ws). The app sends
     {"type":"shot","openConnect":{...}} with the Open Connect v1 message already built
     (src/bridge/openConnect.ts) and {"type":"ready","ready":bool,"ballDetected":bool}.
  3. Forwards each shot as GSPro Open Connect v1 JSON over TCP to 127.0.0.1:921 (GSPro Connect),
     sends heartbeats (IsHeartBeat true, with the ready flags) every 2 s, reconnects when GSPro
     restarts, and passes GSPro's replies (Code 200 shot received, 201 player info) back to the app.
OpenTeeGolf and Muni accept the same API: point --gspro-host/--gspro-port at them if they differ.
"""
from __future__ import annotations

import argparse
import base64
import datetime
import functools
import hashlib
import http.server
import ipaddress
import json
import os
import secrets
import socket
import ssl
import struct
import sys
import threading
import time

VERSION = "1"
BALL_FIELDS = ("Speed", "SpinAxis", "TotalSpin", "BackSpin", "SideSpin", "HLA", "VLA")
CLUB_FIELDS = ("Speed",)
OPTION_FIELDS = ("ContainsBallData", "ContainsClubData", "LaunchMonitorIsReady", "LaunchMonitorBallDetected", "IsHeartBeat")


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


# ----------------------------------------------------------------------------------------------
# Open Connect v1 messages


def open_connect(shot_number, ready=True, ball_detected=True, ball=None, club=None, device_id="swingcam"):
    m = {"DeviceID": device_id, "Units": "Yards", "ShotNumber": shot_number, "APIversion": "1"}
    if ball is not None:
        m["BallData"] = ball
    if club is not None:
        m["ClubData"] = club
    m["ShotDataOptions"] = {
        "ContainsBallData": ball is not None,
        "ContainsClubData": club is not None,
        "LaunchMonitorIsReady": bool(ready),
        "LaunchMonitorBallDetected": bool(ball_detected),
        "IsHeartBeat": ball is None and club is None,
    }
    return m


def heartbeat(shot_number, ready, ball_detected):
    return open_connect(shot_number, ready, ball_detected)


def validate_shot(m):
    """Check a shot from the app and return a clean copy (only known fields, numbers only)."""
    if not isinstance(m, dict):
        raise ValueError("openConnect must be an object")
    ball, club = m.get("BallData"), m.get("ClubData")
    if not isinstance(ball, dict):
        raise ValueError("BallData missing")
    clean_ball = {}
    for k in BALL_FIELDS:
        v = ball.get(k)
        if isinstance(v, bool) or not isinstance(v, (int, float)) or v != v or v in (float("inf"), float("-inf")):
            raise ValueError("BallData.%s must be a finite number" % k)
        clean_ball[k] = v
    clean_club = None
    if isinstance(club, dict):
        clean_club = {}
        for k in CLUB_FIELDS:
            v = club.get(k)
            if isinstance(v, bool) or not isinstance(v, (int, float)) or v != v:
                raise ValueError("ClubData.%s must be a number" % k)
            clean_club[k] = v
    return clean_ball, clean_club


# ----------------------------------------------------------------------------------------------
# GSPro side: one TCP connection, reconnecting, heartbeats, replies back to the app


class GSPro:
    def __init__(self, host, port, heartbeat_s=2.0, on_reply=None):
        self.host, self.port, self.heartbeat_s = host, port, heartbeat_s
        self.on_reply = on_reply or (lambda msg: None)
        self.sock = None
        self.lock = threading.Lock()
        self.shot_number = 0
        self.ready = False
        self.ball_detected = False
        self.stopped = threading.Event()
        self.last_error = ""

    @property
    def connected(self):
        return self.sock is not None

    def start(self):
        threading.Thread(target=self._run, name="gspro", daemon=True).start()

    def stop(self):
        self.stopped.set()
        self._drop()

    def _drop(self):
        with self.lock:
            s, self.sock = self.sock, None
        if s:
            try:
                s.close()
            except OSError:
                pass

    def _run(self):
        backoff = 1.0
        while not self.stopped.is_set():
            try:
                s = socket.create_connection((self.host, self.port), timeout=3)
                s.settimeout(None)
                with self.lock:
                    self.sock = s
                log("GSPro connected on %s:%d" % (self.host, self.port))
                self.on_reply({"type": "gspro-status", "connected": True})
                backoff = 1.0
                threading.Thread(target=self._read, args=(s,), name="gspro-read", daemon=True).start()
                self._send(heartbeat(self.shot_number, self.ready, self.ball_detected))
                while not self.stopped.wait(self.heartbeat_s):
                    if self.sock is not s:
                        break
                    self._send(heartbeat(self.shot_number, self.ready, self.ball_detected))
            except OSError as e:
                if str(e) != self.last_error:
                    log("GSPro not reachable on %s:%d (%s); retrying" % (self.host, self.port, e))
                    self.last_error = str(e)
            if self.sock is not None:
                self._drop()
                self.on_reply({"type": "gspro-status", "connected": False})
            self.stopped.wait(backoff)
            backoff = min(10.0, backoff * 2)

    def _read(self, s):
        dec = json.JSONDecoder()
        buf = ""
        try:
            while True:
                data = s.recv(65536)
                if not data:
                    break
                buf += data.decode("utf-8", "replace")
                while True:
                    buf = buf.lstrip()
                    if not buf:
                        break
                    try:
                        obj, end = dec.raw_decode(buf)
                    except ValueError:
                        break
                    buf = buf[end:]
                    log("GSPro reply:", json.dumps(obj))
                    self.on_reply({"type": "gspro", "reply": obj})
        except OSError:
            pass
        if self.sock is s:
            self._drop()

    def _send(self, m):
        data = json.dumps(m, separators=(",", ":")).encode()
        with self.lock:
            s = self.sock
            if s is None:
                return False
            try:
                s.sendall(data)
                return True
            except OSError:
                pass
        self._drop()
        return False

    def set_ready(self, ready, ball_detected):
        self.ready, self.ball_detected = bool(ready), bool(ball_detected)
        self._send(heartbeat(self.shot_number, self.ready, self.ball_detected))

    def shot(self, app_msg):
        ball, club = validate_shot(app_msg)
        self.shot_number += 1
        m = open_connect(self.shot_number, True, True, ball, club)
        ok = self._send(m)
        log("shot %d -> GSPro%s: %.1f mph, VLA %.1f, HLA %.1f, spin %d rpm, axis %.1f, club %s mph" % (
            self.shot_number, "" if ok else " (NOT CONNECTED, dropped)", ball["Speed"], ball["VLA"], ball["HLA"],
            ball["TotalSpin"], ball["SpinAxis"], club["Speed"] if club else "-"))
        return ok, m


# ----------------------------------------------------------------------------------------------
# Minimal WebSocket server side (RFC 6455): text frames, ping/pong, close, fragmentation

WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"


def ws_accept_key(key):
    return base64.b64encode(hashlib.sha1((key + WS_GUID).encode()).digest()).decode()


def ws_frame(payload, opcode=1, mask=False):
    head = bytes([0x80 | opcode])
    n = len(payload)
    mbit = 0x80 if mask else 0
    if n < 126:
        head += bytes([mbit | n])
    elif n < 65536:
        head += bytes([mbit | 126]) + struct.pack(">H", n)
    else:
        head += bytes([mbit | 127]) + struct.pack(">Q", n)
    if not mask:
        return head + payload
    key = secrets.token_bytes(4)
    return head + key + bytes(b ^ key[i % 4] for i, b in enumerate(payload))


def ws_read_frame(rfile):
    """Return (fin, opcode, payload) or None at EOF."""
    h = rfile.read(2)
    if len(h) < 2:
        return None
    fin, opcode = h[0] & 0x80, h[0] & 0x0F
    masked, n = h[1] & 0x80, h[1] & 0x7F
    if n == 126:
        n = struct.unpack(">H", rfile.read(2))[0]
    elif n == 127:
        n = struct.unpack(">Q", rfile.read(8))[0]
    if n > 1 << 20:
        raise ValueError("frame too large")
    key = rfile.read(4) if masked else b""
    data = rfile.read(n)
    if len(data) < n:
        return None
    if masked:
        data = bytes(b ^ key[i % 4] for i, b in enumerate(data))
    return bool(fin), opcode, data


class WsClient:
    def __init__(self, handler):
        self.h = handler
        self.lock = threading.Lock()

    def send(self, obj):
        data = ws_frame(json.dumps(obj).encode())
        with self.lock:
            try:
                self.h.wfile.write(data)
                self.h.wfile.flush()
            except OSError:
                pass


class Relay:
    def __init__(self, app_dir, gspro):
        self.app_dir = app_dir
        self.gspro = gspro
        self.clients = set()
        self.lock = threading.Lock()

    def broadcast(self, obj):
        with self.lock:
            cs = list(self.clients)
        for c in cs:
            c.send(obj)

    def status(self):
        return {"relay": True, "version": VERSION, "gspro": {"host": self.gspro.host, "port": self.gspro.port, "connected": self.gspro.connected}, "shots": self.gspro.shot_number}

    def on_message(self, client, text):
        try:
            msg = json.loads(text)
            t = msg.get("type")
            if t == "shot":
                ok, m = self.gspro.shot(msg.get("openConnect"))
                client.send({"type": "shot-ack", "forwarded": ok, "shotNumber": m["ShotNumber"]})
            elif t == "ready":
                self.gspro.set_ready(msg.get("ready", True), msg.get("ballDetected", False))
            elif t == "status":
                client.send(dict(self.status(), type="status"))
            else:
                raise ValueError("unknown message type %r" % t)
        except (ValueError, AttributeError, TypeError) as e:
            log("bad message from app:", e)
            client.send({"type": "error", "error": str(e)})


class Handler(http.server.SimpleHTTPRequestHandler):
    relay: Relay = None  # set by make_server
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    def end_headers(self):
        # the app's service worker must be revalidated, like the Cloudflare _headers do
        if self.path.split("?")[0].endswith(("sw.js", ".webmanifest", "/", ".html")):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/ws" and self.headers.get("Upgrade", "").lower() == "websocket":
            return self._websocket()
        if path == "/swingcam-relay.json":
            body = json.dumps(self.relay.status()).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return
        return super().do_GET()

    def _websocket(self):
        key = self.headers.get("Sec-WebSocket-Key")
        if not key:
            self.send_error(400)
            return
        self.send_response(101, "Switching Protocols")
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", ws_accept_key(key))
        self.end_headers()
        self.wfile.flush()
        client = WsClient(self)
        r = self.relay
        with r.lock:
            r.clients.add(client)
        log("app connected from %s" % self.client_address[0])
        r.gspro.set_ready(True, r.gspro.ball_detected)
        client.send(dict(r.status(), type="status"))
        parts, first_op = [], 0
        try:
            while True:
                f = ws_read_frame(self.rfile)
                if f is None:
                    break
                fin, op, data = f
                if op == 8:
                    with client.lock:
                        self.wfile.write(ws_frame(data[:2], 8))
                        self.wfile.flush()
                    break
                if op == 9:
                    with client.lock:
                        self.wfile.write(ws_frame(data, 10))
                        self.wfile.flush()
                    continue
                if op == 10:
                    continue
                if op in (1, 2):
                    parts, first_op = [data], op
                elif op == 0:
                    parts.append(data)
                if fin and first_op == 1:
                    r.on_message(client, b"".join(parts).decode("utf-8", "replace"))
                    parts = []
        except (OSError, ValueError):
            pass
        finally:
            with r.lock:
                r.clients.discard(client)
                left = len(r.clients)
            log("app disconnected")
            if not left:
                r.gspro.set_ready(False, False)
        self.close_connection = True


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def get_request(self):
        sock, addr = super().get_request()
        if getattr(self, "tls", None):
            # the handshake runs on the first read, in the request thread (not in the accept loop)
            sock = self.tls.wrap_socket(sock, server_side=True, do_handshake_on_connect=False)
        return sock, addr

    def handle_error(self, request, client_address):
        pass  # TLS handshakes refused by a browser that has not accepted the certificate yet


# ----------------------------------------------------------------------------------------------
# Self-signed certificate, pure Python (RSA 2048, SHA-256, X.509 v3 with subjectAltName)


def _der_len(n):
    if n < 128:
        return bytes([n])
    b = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return bytes([0x80 | len(b)]) + b


def _tlv(tag, body):
    return bytes([tag]) + _der_len(len(body)) + body


def _int(n):
    b = n.to_bytes(max(1, (n.bit_length() + 8) // 8), "big")
    return _tlv(0x02, b)


def _seq(*parts):
    return _tlv(0x30, b"".join(parts))


def _oid(dotted):
    p = [int(x) for x in dotted.split(".")]
    out = bytes([40 * p[0] + p[1]])
    for v in p[2:]:
        enc = [v & 0x7F]
        v >>= 7
        while v:
            enc.append(0x80 | (v & 0x7F))
            v >>= 7
        out += bytes(reversed(enc))
    return _tlv(0x06, out)


_SMALL_PRIMES = [p for p in range(3, 2000) if all(p % d for d in range(2, int(p ** 0.5) + 1))]


def _probable_prime(n, rounds=40):
    for p in _SMALL_PRIMES:
        if n % p == 0:
            return n == p
    d, s = n - 1, 0
    while d % 2 == 0:
        d //= 2
        s += 1
    for _ in range(rounds):
        a = secrets.randbelow(n - 3) + 2
        x = pow(a, d, n)
        if x in (1, n - 1):
            continue
        for _ in range(s - 1):
            x = pow(x, 2, n)
            if x == n - 1:
                break
        else:
            return False
    return True


def _prime(bits, e):
    while True:
        p = secrets.randbits(bits) | (3 << (bits - 2)) | 1
        if p % e != 1 and _probable_prime(p):
            return p


def rsa_key(bits=2048, e=65537):
    while True:
        p, q = _prime(bits // 2, e), _prime(bits // 2, e)
        if p != q and (p * q).bit_length() == bits:
            break
    n, phi = p * q, (p - 1) * (q - 1)
    d = pow(e, -1, phi)
    return {"n": n, "e": e, "d": d, "p": p, "q": q}


def lan_addresses():
    """This PC's IPv4 addresses (for the certificate's subjectAltName). No packets are sent."""
    ips = {"127.0.0.1"}
    try:
        for ip in socket.gethostbyname_ex(socket.gethostname())[2]:
            ips.add(ip)
    except OSError:
        pass
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))  # route lookup only: UDP connect sends nothing
        ips.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    return sorted(ips)


def self_signed_cert(names, ips, days=825):
    """Return (cert_pem, key_pem) for a self-signed server certificate."""
    k = rsa_key()
    sha256_rsa = _seq(_oid("1.2.840.113549.1.1.11"), b"\x05\x00")
    cn = names[0] if names else (ips[0] if ips else "swingcam-relay")
    name = _seq(
        _tlv(0x31, _seq(_oid("2.5.4.10"), _tlv(0x0C, b"swingcam relay"))),
        _tlv(0x31, _seq(_oid("2.5.4.3"), _tlv(0x0C, cn.encode()))),
    )
    now = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=1)
    end = now + datetime.timedelta(days=days)
    t = lambda d: _tlv(0x17, d.strftime("%y%m%d%H%M%SZ").encode())
    spki = _seq(_seq(_oid("1.2.840.113549.1.1.1"), b"\x05\x00"), _tlv(0x03, b"\x00" + _seq(_int(k["n"]), _int(k["e"]))))
    san = b"".join(_tlv(0x82, n.encode()) for n in names) + b"".join(_tlv(0x87, ipaddress.ip_address(i).packed) for i in ips)
    ext = lambda oid, val, critical=False: _seq(_oid(oid), *([b"\x01\x01\xff"] if critical else []), _tlv(0x04, val))
    exts = _tlv(0xA3, _seq(
        ext("2.5.29.19", _seq(), True),  # basicConstraints: not a CA
        ext("2.5.29.15", _tlv(0x03, b"\x05\xa0"), True),  # keyUsage: digitalSignature, keyEncipherment
        ext("2.5.29.37", _seq(_oid("1.3.6.1.5.5.7.3.1"))),  # extKeyUsage: serverAuth
        ext("2.5.29.17", _seq(san)),  # subjectAltName
    ))
    tbs = _seq(_tlv(0xA0, _int(2)), _int(secrets.randbits(63) | 1), sha256_rsa, name, _seq(t(now), t(end)), name, spki, exts)
    digest_info = bytes.fromhex("3031300d060960864801650304020105000420") + hashlib.sha256(tbs).digest()
    klen = (k["n"].bit_length() + 7) // 8
    em = b"\x00\x01" + b"\xff" * (klen - len(digest_info) - 3) + b"\x00" + digest_info
    sig = pow(int.from_bytes(em, "big"), k["d"], k["n"]).to_bytes(klen, "big")
    cert = _seq(tbs, sha256_rsa, _tlv(0x03, b"\x00" + sig))
    p, q, d = k["p"], k["q"], k["d"]
    key = _seq(_int(0), _int(k["n"]), _int(k["e"]), _int(d), _int(p), _int(q), _int(d % (p - 1)), _int(d % (q - 1)), _int(pow(q, -1, p)))
    pem = lambda label, der: "-----BEGIN %s-----\n%s\n-----END %s-----\n" % (
        label, "\n".join(base64.b64encode(der).decode()[i:i + 64] for i in range(0, len(base64.b64encode(der)), 64)), label)
    return pem("CERTIFICATE", cert), pem("RSA PRIVATE KEY", key)


def ensure_cert(cert_dir, names, ips):
    """Load or (re)generate the certificate; regenerate when this PC's addresses changed."""
    os.makedirs(cert_dir, exist_ok=True)
    cert, key, meta = (os.path.join(cert_dir, f) for f in ("cert.pem", "key.pem", "names.json"))
    want = {"names": sorted(names), "ips": sorted(ips)}
    try:
        with open(meta) as f:
            have = json.load(f)
        if os.path.exists(cert) and os.path.exists(key) and set(want["ips"]) <= set(have["ips"]) and set(want["names"]) <= set(have["names"]):
            return cert, key
    except (OSError, ValueError, KeyError):
        pass
    log("generating a self-signed certificate for %s (a few seconds)" % ", ".join(names + ips))
    c, k = self_signed_cert(names, ips)
    with open(cert, "w") as f:
        f.write(c)
    with open(key, "w") as f:
        f.write(k)
    try:
        os.chmod(key, 0o600)
    except OSError:
        pass
    with open(meta, "w") as f:
        json.dump(want, f)
    return cert, key


# ----------------------------------------------------------------------------------------------


def default_app_dir():
    here = os.path.dirname(os.path.abspath(__file__))
    for d in (os.path.join(here, "app"), os.path.join(here, "dist"), os.path.join(here, "..", "dist")):
        if os.path.exists(os.path.join(d, "index.html")):
            return os.path.normpath(d)
    return os.path.normpath(os.path.join(here, "..", "dist"))


def make_server(app_dir, host, port, gspro, tls=True, cert_dir=None):
    relay = Relay(app_dir, gspro)
    gspro.on_reply = relay.broadcast
    handler = type("BoundHandler", (Handler,), {"relay": relay})
    handler = functools.partial(handler, directory=app_dir)
    srv = Server((host, port), handler)
    srv.relay = relay
    srv.tls = None
    if tls:
        ips = lan_addresses()
        names = sorted({"localhost", socket.gethostname()})
        cert, key = ensure_cert(cert_dir or os.path.join(os.path.expanduser("~"), ".swingcam-relay"), names, ips)
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(cert, key)
        srv.tls = ctx
        srv.urls = ["https://%s:%d/" % (ip, srv.server_address[1]) for ip in ips if ip != "127.0.0.1"] or ["https://127.0.0.1:%d/" % srv.server_address[1]]
    else:
        srv.urls = ["http://%s:%d/" % (host, srv.server_address[1])]
    return srv


def main(argv=None):
    ap = argparse.ArgumentParser(description="swingcam -> GSPro Open Connect v1 relay")
    ap.add_argument("--app", default=default_app_dir(), help="folder with the built swingcam app (index.html); default ./app, ./dist or ../dist")
    ap.add_argument("--host", default="0.0.0.0", help="address to listen on (default all, for the LAN)")
    ap.add_argument("--port", type=int, default=8443, help="HTTPS and WebSocket port (default 8443)")
    ap.add_argument("--gspro-host", default="127.0.0.1", help="GSPro Connect host (default 127.0.0.1)")
    ap.add_argument("--gspro-port", type=int, default=921, help="GSPro Connect port (default 921)")
    ap.add_argument("--heartbeat", type=float, default=2.0, help="seconds between heartbeats (default 2)")
    ap.add_argument("--cert-dir", default=None, help="where the self-signed certificate is kept (default ~/.swingcam-relay)")
    ap.add_argument("--no-tls", action="store_true", help="plain HTTP (only for testing on this PC: phones need HTTPS for the camera)")
    a = ap.parse_args(argv)
    if not os.path.exists(os.path.join(a.app, "index.html")):
        log("warning: no index.html in %s (build swingcam with npm run build, or pass --app)" % a.app)
    gspro = GSPro(a.gspro_host, a.gspro_port, a.heartbeat)
    srv = make_server(a.app, a.host, a.port, gspro, tls=not a.no_tls, cert_dir=a.cert_dir)
    gspro.start()
    log("serving %s" % a.app)
    for u in srv.urls:
        log("open on the phone or iPad: %s" % u)
    log("forwarding shots to GSPro Open Connect on %s:%d" % (a.gspro_host, a.gspro_port))
    print("READY", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        gspro.stop()
        srv.server_close()


if __name__ == "__main__":
    sys.exit(main())
