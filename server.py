#!/usr/bin/env python3
"""Server for the helmet website (see API.md).

Runs on the control-centre computer. It serves the website itself (dashboard.html and
its files) and the /api/ the pages call, so phones and laptops on the school Wi-Fi just
open http://<this computer>:8080/. Python standard library only.

    python3 server.py --add-user admin   # create an account (or reset its password)
    python3 server.py --demo             # fake detection data, to try everything anywhere
    python3 server.py                    # real system: fill in the TODOs in RealSystem

Everything except the login page needs a signed-in session (see Auth below).

The camera list (Settings › กล้อง) is real in both modes: it is kept in cameras.json
next to this file with each camera's location and counting line, and
"ทดสอบการเชื่อมต่อ" really asks the camera over RTSP.
"""
import argparse
import base64
import errno
import getpass
import hashlib
import hmac
import json
import math
import mimetypes
import os
import random
import re
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import threading
import time
from datetime import date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from http.cookies import SimpleCookie
from urllib.parse import parse_qs, quote, unquote, urlparse

ROOT = Path(__file__).resolve().parent
COMMANDS = {"start", "pause", "mode", "schedule", "retention", "overlay"}
HHMM = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
IPV4 = re.compile(r"^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$")
HOSTNAME = re.compile(r"^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$", re.I)
# only the website's own files are served; never this script or cameras.json
# reachable without signing in: the login page and what it needs, nothing else
# what an account may do (Settings › ผู้ใช้และสิทธิ์)
PERMISSIONS = ["dashboard", "view", "history", "config", "users", "developer"]
GUEST_PERMISSIONS = ["dashboard", "view", "history"]   # never config or users without signing in
USERNAME = re.compile(r"^[A-Za-z0-9._-]{1,32}$")
PUBLIC_FILES = {"/login.html", "/login.css", "/login.js", "/theme.js"}
PUBLIC_PREFIXES = ("/favicons/",)
COOKIE = "helmet_session"
CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
       "font-src https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; "
       "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
STATIC_TYPES = {".html", ".css", ".js", ".png", ".ico", ".svg", ".webmanifest", ".jpg", ".webp"}


# --------------------------------------------------------------------------
# Real system: connect these to the detection program
# --------------------------------------------------------------------------
class RealSystem:
    def status(self):
        # TODO: read the live state of the detector
        raise NotImplementedError("status")

    def dashboard(self):
        # TODO: totals from the detection log (all time, per day, per hour today)
        raise NotImplementedError("dashboard")

    def evidence(self, days):
        # TODO: list evidence photos from the last `days` days, newest first;
        # include "confidence" (0–1, the detector's score for that result)
        raise NotImplementedError("evidence")

    def photo(self, photo_id):
        # TODO: return (bytes, content_type) for one evidence photo, or None
        raise NotImplementedError("photo")

    def frame(self):
        # TODO: return the latest camera frame as JPEG bytes (with AI boxes when overlay is on)
        raise NotImplementedError("frame")

    def command(self, name, value):
        # TODO: start/pause the AI, change mode, schedule, retention, overlay
        raise NotImplementedError("command")

    def camera_status(self, cam):
        # TODO: "online" / "offline" / "connecting" from the detector's view of this camera
        return "disabled" if not cam.get("enabled", True) else "unknown"

    # ---- Settings › นักพัฒนา ----
    # The settings themselves are real already (detector.json, see DevStore): the detector
    # should read them from there. These hooks are the actions it must carry out.
    def dev_action(self, name, dev):
        # TODO: "convert-onnx" (export dev.settings["model"] to .onnx), "delete-old-photos"
        # (apply the retention now), "reset-data" (clear counts + photos), "shutdown-ai"
        # (stop the detector process and free RAM / GPU memory). Return a Thai message.
        raise NotImplementedError(name)

    def plate_frame(self):
        # TODO: latest JPEG from the rear plate camera, for drawing its detection box
        raise NotImplementedError("plate-frame")


# --------------------------------------------------------------------------
# Cameras: kept in cameras.json, used by the detector to know what to open
# --------------------------------------------------------------------------
class CameraStore:
    def __init__(self, path):
        self.path = Path(path)
        self.lock = threading.Lock()
        try:
            self.items = json.loads(self.path.read_text("utf-8"))
        except FileNotFoundError:
            self.items = []

    def _save(self):
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.items, ensure_ascii=False, indent=2), "utf-8")
        os.chmod(tmp, 0o600)  # holds camera passwords
        tmp.replace(self.path)

    @staticmethod
    def public(cam, status):
        out = {k: v for k, v in cam.items() if k != "password"}
        out["hasPassword"] = bool(cam.get("password"))
        out["status"] = status
        return out

    def list(self):
        with self.lock:
            return [dict(c) for c in self.items]

    def get(self, cam_id):
        with self.lock:
            return next((dict(c) for c in self.items if c["id"] == cam_id), None)

    def add(self, fields):
        with self.lock:
            self._check_dup(fields)
            cam = {"id": "cam-" + secrets.token_hex(4), **fields}
            self.items.append(cam)
            self._save()
            return cam

    def update(self, cam_id, fields):
        with self.lock:
            cam = next((c for c in self.items if c["id"] == cam_id), None)
            if not cam:
                return None
            self._check_dup(fields, skip=cam_id)
            if "password" not in fields:
                fields["password"] = cam.get("password", "")  # empty in the form = keep it
            if "line" not in fields and cam.get("line"):
                fields["line"] = cam["line"]                   # the sheet doesn't edit the line
            cam.update(fields)
            self._save()
            return dict(cam)

    def active(self):
        """The camera the live view and the counting line belong to: the first one in use."""
        with self.lock:
            cam = next((c for c in self.items if c.get("enabled", True)), None)
            return dict(cam) if cam else None

    def patch(self, cam_id, fields):
        """Change a few fields (location, line) without resending the whole camera."""
        with self.lock:
            cam = next((c for c in self.items if c["id"] == cam_id), None)
            if not cam:
                return None
            cam.update(fields)
            self._save()
            return dict(cam)

    def delete(self, cam_id):
        with self.lock:
            before = len(self.items)
            self.items = [c for c in self.items if c["id"] != cam_id]
            if len(self.items) != before:
                self._save()
            return len(self.items) != before

    def _check_dup(self, f, skip=None):
        for c in self.items:
            if c["id"] != skip and c["ip"] == f["ip"] and c["port"] == f["port"] and c.get("path", "") == f["path"]:
                raise ValueError(f"กล้องนี้มีอยู่แล้ว ({c['name']})")


def check_camera(body, partial_password=True):
    name = str(body.get("name", "")).strip()[:40]
    ip = str(body.get("ip", "")).strip()
    if not name:
        raise ValueError("ใส่ชื่อกล้อง")
    if not (IPV4.match(ip) if re.fullmatch(r"[\d.]+", ip) else HOSTNAME.match(ip)):
        raise ValueError("ที่อยู่ IP ไม่ถูกต้อง")
    try:
        port = int(body.get("port") or 554)
    except (TypeError, ValueError):
        raise ValueError("พอร์ตต้องเป็นตัวเลข")
    if not 1 <= port <= 65535:
        raise ValueError("พอร์ตต้องอยู่ระหว่าง 1–65535")
    path = str(body.get("path", "")).strip()[:200]
    if path and not path.startswith("/"):
        path = "/" + path
    if any(ch in path for ch in "\r\n "):
        raise ValueError("เส้นทางมีอักขระที่ใช้ไม่ได้")
    out = {
        "name": name, "location": str(body.get("location", "")).strip()[:60],
        "ip": ip, "port": port, "path": path,
        "username": str(body.get("username", "")).strip()[:64],
        "enabled": bool(body.get("enabled", True)),
    }
    if body.get("line") is not None:
        out["line"] = check_line(body["line"])
    if "password" in body and body["password"] is not None:
        out["password"] = str(body["password"])[:128]
    if any(ch in out["username"] + out.get("password", "") for ch in "\r\n"):
        raise ValueError("ชื่อผู้ใช้หรือรหัสผ่านมีอักขระที่ใช้ไม่ได้")
    return out


def rtsp_test(cam, timeout=3.0):
    """Ask the camera for RTSP OPTIONS. Answers in Thai for the settings sheet."""
    url = f"rtsp://{cam['ip']}:{cam['port']}{cam.get('path') or '/'}"
    try:
        with socket.create_connection((cam["ip"], cam["port"]), timeout=timeout) as s:
            s.settimeout(timeout)
            req = f"DESCRIBE {url} RTSP/1.0\r\nCSeq: 1\r\nAccept: application/sdp\r\n"
            if cam.get("username"):
                token = base64.b64encode(f"{cam['username']}:{cam.get('password', '')}".encode()).decode()
                req += f"Authorization: Basic {token}\r\n"
            s.sendall((req + "\r\n").encode())
            first = s.recv(1024).decode("latin-1").split("\r\n", 1)[0]
    except socket.timeout:
        return {"ok": False, "message": "กล้องไม่ตอบ ตรวจที่อยู่ IP และว่ากล้องเปิดอยู่"}
    except ConnectionRefusedError:
        return {"ok": False, "message": "กล้องปฏิเสธการเชื่อมต่อ ตรวจหมายเลขพอร์ต"}
    except OSError:
        return {"ok": False, "message": "ไปไม่ถึงกล้อง ตรวจที่อยู่ IP และสาย LAN"}
    parts = first.split(" ")
    code = parts[1] if len(parts) > 1 and first.startswith("RTSP/") else ""
    if code == "200":
        return {"ok": True}
    if code == "401":
        # Digest-only cameras also answer 401 to Basic; the detector can still log in
        if cam.get("username"):
            return {"ok": True, "message": "กล้องตอบแล้ว · ถ้าไม่มีภาพให้ตรวจชื่อผู้ใช้และรหัสผ่าน"}
        return {"ok": False, "message": "กล้องต้องการชื่อผู้ใช้และรหัสผ่าน"}
    if code == "404":
        return {"ok": False, "message": "กล้องตอบ แต่ไม่พบเส้นทางสตรีมนี้"}
    if code:
        return {"ok": False, "message": f"กล้องตอบกลับ {code}"}
    return {"ok": False, "message": "อุปกรณ์นี้ไม่ใช่กล้อง RTSP หรือพอร์ตไม่ถูกต้อง"}


# --------------------------------------------------------------------------
# Demo system: believable fake data so the website can be tried anywhere
# --------------------------------------------------------------------------
class DemoSystem:
    def __init__(self):
        self.state = {
            "ai": "running",
            "camera": "connected",
            "mode": "manual",
            "schedule": {"morning": ["06:00", "09:00"], "evening": ["15:30", "17:30"]},
            "retentionDays": 30,
            "overlay": True,
            "source": "กล้องหน้าประตู (ทดสอบ)",
        }
        rnd = random.Random(7)
        now = datetime.now()
        self.items = []
        for i in range(160):
            t = now - timedelta(minutes=rnd.randint(1, 30 * 24 * 60))
            if t.weekday() >= 5:
                continue
            status = "noHelmet" if rnd.random() < 0.3 else "helmet"
            self.items.append({
                "id": f"demo-{i}",
                "time": t.isoformat(timespec="seconds"),
                "status": status,
                "vehicleId": f"V-{rnd.randint(100, 9999):04d}",
                "plate": rnd.choice([None, None, "1กข 2345", "กท 7720", "นม 4412"]),
                "riders": rnd.choice([1, 1, 1, 2]),
                "confidence": round(0.5 + rnd.random() ** 0.45 * 0.49, 2),   # how sure the AI was, 0–1
                "photo": f"/api/photo/demo-{i}",
            })
        self.items.sort(key=lambda it: it["time"], reverse=True)

    def status(self):
        n = len(self.items)
        return {**self.state, "photoCount": n, "photoMB": round(n * 0.35, 1), "frame": "/api/frame"}

    def dashboard(self):
        rnd = random.Random(date.today().toordinal())
        today = date.today()
        daily = []
        for i in range(59, -1, -1):
            d = today - timedelta(days=i)
            if d.weekday() >= 5:
                daily.append({"date": d.isoformat(), "vehicles": 0, "helmet": 0, "noHelmet": 0})
                continue
            people = rnd.randint(70, 110)
            no = round(people * rnd.uniform(0.03, 0.08))
            daily.append({"date": d.isoformat(), "vehicles": round(people / 1.3), "helmet": people - no, "noHelmet": no})
        hourly = []
        hour_now = datetime.now().hour
        for h in range(6, 19):
            w = {6: .9, 7: 1, 8: .45, 15: .7, 16: .85, 17: .4}.get(h, .07)
            people = round(w * 40) if h <= hour_now and today.weekday() < 5 else 0
            no = round(people * 0.05)
            hourly.append({"hour": h, "vehicles": round(people / 1.3), "helmet": people - no, "noHelmet": no})
        t = {k: sum(x[k] for x in hourly) for k in ("vehicles", "helmet", "noHelmet")}
        t["riders"] = t["helmet"] + t["noHelmet"]
        daily[-1] = {"date": today.isoformat(), "vehicles": t["vehicles"], "helmet": t["helmet"], "noHelmet": t["noHelmet"]}
        people = {k: sum(x[k] for x in daily) for k in ("helmet", "noHelmet")}
        return {
            "updatedAt": datetime.now().isoformat(timespec="seconds"),
            "people": people,
            "vehicles": sum(x["vehicles"] for x in daily),
            "photos": len(self.items),
            "daily": daily,
            "hourly": hourly,
            "today": t,
        }

    def evidence(self, days):
        cutoff = (datetime.now() - timedelta(days=days)).isoformat()
        return [it for it in self.items if it["time"] >= cutoff]

    def photo(self, photo_id):
        it = next((x for x in self.items if x["id"] == photo_id), None)
        if not it:
            return None
        colour = "#ff453a" if it["status"] == "noHelmet" else "#30d158"
        label = "ไม่สวมหมวก" if it["status"] == "noHelmet" else "สวมหมวก"
        return svg(f'<rect x="230" y="90" width="180" height="210" rx="14" fill="none" stroke="{colour}" stroke-width="5"/>'
                   f'<text x="320" y="70" fill="{colour}">{label} · {it["vehicleId"]}</text>'), "image/svg+xml"

    def frame(self):
        # the website draws the counting line itself; the frame only carries the AI boxes
        x = 120 + (math.sin(time.time() / 2) + 1) * 200
        boxes = (f'<rect x="{x:.0f}" y="110" width="130" height="170" rx="10" fill="none" stroke="#30d158" stroke-width="4"/>'
                 if self.state["overlay"] else "")
        return svg(f'{boxes}<text x="320" y="60" fill="#fff">ภาพทดสอบ {datetime.now():%H:%M:%S}</text>'), "image/svg+xml"

    def command(self, name, value):
        st = self.state
        if name == "start":
            st["ai"] = "running"
        elif name == "pause":
            st["ai"] = "paused"
        elif name == "mode":
            st["mode"] = "schedule" if value == "schedule" else "manual"
        elif name == "schedule":
            st["schedule"].update(value)
        elif name == "retention":
            st["retentionDays"] = value
        elif name == "overlay":
            st["overlay"] = bool(value)
        return self.status()

    def dev_action(self, name, dev):
        return {
            "convert-onnx": f"แปลง {dev.settings.get('model') or 'โมเดล'} เป็น .onnx แล้ว (ทดสอบ)",
            "delete-old-photos": "ลบภาพที่เก่ากว่ากำหนดแล้ว 0 ภาพ (ทดสอบ)",
            "reset-data": "ล้างข้อมูลทั้งหมดแล้ว (ทดสอบ)",
            "shutdown-ai": "ปิดโปรแกรม AI แล้ว คืนหน่วยความจำแล้ว (ทดสอบ)",
        }[name]

    def demo_log(self):
        now = datetime.now()
        rows = ["เริ่มโปรแกรม AI · โมเดลโหลดแล้ว", "เชื่อมต่อกล้องหน้าประตูแล้ว", "นับรถ V-0412 · สวมหมวก · มั่นใจมาก (93%)",
                "นับรถ V-0413 · ไม่สวมหมวก · มั่นใจ (78%) · บันทึกภาพหลักฐาน", "กล้องหลัง: ถ่ายป้ายทะเบียนแล้ว",
                "นับรถ V-0414 · สวมหมวก · ไม่ค่อยแน่ใจ (58%)"]
        return [f"{(now - timedelta(seconds=40 * (len(rows) - i))):%H:%M:%S}  {r}" for i, r in enumerate(rows)]

    def plate_frame(self):
        x = 200 + (math.sin(time.time()) + 1) * 60
        return svg(f'<rect x="{x:.0f}" y="150" width="200" height="120" rx="8" fill="#3a4b5c"/>'
                   f'<rect x="{x + 60:.0f}" y="230" width="80" height="26" rx="3" fill="#f5f5f7"/>'
                   f'<text x="320" y="60" fill="#fff">กล้องหลัง (ทดสอบ) {datetime.now():%H:%M:%S}</text>'), "image/svg+xml"

    def camera_status(self, cam):
        # pretend every enabled camera is fine except ones on the documentation range
        if not cam.get("enabled", True):
            return "disabled"
        return "offline" if cam["ip"].startswith("192.0.2.") else "online"


def svg(body):
    return (b'<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360" font-family="sans-serif" '
            b'font-size="22" text-anchor="middle"><rect width="640" height="360" fill="#2b3a4a"/>'
            + body.encode() + b"</svg>")


# --------------------------------------------------------------------------
# Validation: the website is trusted to be polite, not to be correct
# --------------------------------------------------------------------------
def check_command(body):
    name, value = body.get("name"), body.get("value")
    if name not in COMMANDS:
        raise ValueError("unknown command")
    if name == "mode" and value not in ("manual", "schedule"):
        raise ValueError("mode must be manual or schedule")
    if name == "schedule":
        if not isinstance(value, dict):
            raise ValueError("schedule must be an object")
        for k, pair in value.items():
            if k not in ("morning", "evening") or not isinstance(pair, list) or len(pair) != 2 \
                    or not all(isinstance(t, str) and HHMM.match(t) for t in pair) or pair[1] <= pair[0]:
                raise ValueError("schedule times must be HH:MM with end after start")
    if name == "retention" and (not isinstance(value, int) or not 0 <= value <= 3650):
        raise ValueError("retention must be 0–3650 days")
    return name, value


def check_line(body):
    try:
        pts = {k: {"x": float(body[k]["x"]), "y": float(body[k]["y"])} for k in ("a", "b")}
    except (KeyError, TypeError, ValueError):
        raise ValueError("ข้อมูลเส้นนับไม่ถูกต้อง")
    if not all(0 <= p[c] <= 1 for p in pts.values() for c in "xy"):
        raise ValueError("ปลายเส้นนับต้องอยู่ในภาพ")
    return pts


# --------------------------------------------------------------------------
# Accounts and sessions
#
# Passwords are stored only as salted PBKDF2-SHA256 hashes in auth.json (owner-only).
# Who is asking is decided by a signed token (JWT, HS256) and nothing else: no URL,
# host or IP checks, so the same server works on the school Wi-Fi and remotely.
#   browsers   the token sits in an HttpOnly cookie (page scripts can't read it) and is
#              tied to that browser; a copy used from another browser is refused and
#              that session is ended for good
#   apps       POST /api/token gives a 1-hour token for "Authorization: Bearer …"
# Permissions are looked up fresh on every request, so changes apply at once. Each
# account has a key inside its tokens: a new password or deleting the account
# changes it, which ends every session of that account.
# --------------------------------------------------------------------------
class Auth:
    ITERATIONS = 600_000
    IDLE = 2 * 3600            # signed out after 2 h without using the site
    DAY_MAX = 12 * 3600        # ... and after 12 h in any case
    REMEMBER = 30 * 86400      # "จดจำเครื่องนี้": 30 days, still tied to this browser
    API_TOKEN = 3600           # bearer tokens for apps: 1 hour
    REFRESH = 600              # browser cookies are re-signed after 10 min of use
    FAIL_WINDOW = 15 * 60
    FREE_TRIES = 5

    def __init__(self, path):
        self.path = Path(path)
        self.lock = threading.Lock()
        try:
            data = json.loads(self.path.read_text("utf-8"))
        except FileNotFoundError:
            data = {}
        self.users = data.get("users", {})
        self.secret = bytes.fromhex(data["secret"]) if data.get("secret") else secrets.token_bytes(32)
        self.revoked = {k: v for k, v in data.get("revoked", {}).items() if v > time.time()}
        upgraded = not data.get("secret") or any("key" not in r for r in self.users.values())
        for rec in self.users.values():
            rec.setdefault("key", secrets.token_hex(8))
        self.access = {"loginRequired": True, "guestPermissions": ["dashboard", "view"], **data.get("access", {})}
        if upgraded and self.users:
            self._save()   # keep the signing key, or every restart would sign everyone out
        self.sessions = {}     # sha256(token) -> session
        self.fails = {}        # ip -> [failure times]
        self.locked = {}       # ip -> unlock time
        # verifying against this for unknown names keeps "no such user" as slow as "wrong password"
        self._dummy = {"salt": os.urandom(16).hex(), "iterations": self.ITERATIONS,
                       "hash": hashlib.pbkdf2_hmac("sha256", b"x", b"y" * 16, self.ITERATIONS).hex()}

    # ---- accounts ----
    def _save(self):
        tmp = self.path.with_suffix(".tmp")
        now = time.time()
        self.revoked = {k: v for k, v in self.revoked.items() if v > now}
        tmp.write_text(json.dumps({"users": self.users, "access": self.access, "secret": self.secret.hex(),
                                   "revoked": self.revoked}, indent=2), "utf-8")
        os.chmod(tmp, 0o600)
        tmp.replace(self.path)

    def _hash(self, password):
        if len(password) < 8:
            raise ValueError("รหัสผ่านต้องยาวอย่างน้อย 8 ตัวอักษร")
        salt = os.urandom(16)
        digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, self.ITERATIONS)
        return {"salt": salt.hex(), "hash": digest.hex(), "iterations": self.ITERATIONS}

    def set_password(self, user, password, permissions=None):
        """Create or reset an account. New accounts made here (the command line) are admins."""
        rec = self._hash(password)
        with self.lock:
            old = self.users.get(user, {})
            rec["permissions"] = list(permissions or old.get("permissions") or PERMISSIONS)
            rec["key"] = secrets.token_hex(8)   # new password: every old token of this account stops working
            self.users[user] = rec
            self._save()

    # ---- permissions ----
    def permissions(self, user):
        """What a signed-in user may do; accounts from before permissions existed are admins."""
        rec = self.users.get(user)
        if not rec:
            return set()
        return set(rec.get("permissions", PERMISSIONS)) & set(PERMISSIONS)

    def guest_permissions(self):
        if self.access.get("loginRequired", True):
            return set()
        return set(self.access.get("guestPermissions", [])) & set(GUEST_PERMISSIONS)

    def list_users(self):
        with self.lock:
            return [{"username": u, "permissions": sorted(self.permissions(u), key=PERMISSIONS.index)}
                    for u in sorted(self.users)]

    def _admins_after(self, users):
        return [u for u, r in users.items() if "users" in r.get("permissions", PERMISSIONS)]

    def save_user(self, name, permissions, password=None, create=False):
        perms = [p for p in PERMISSIONS if p in set(permissions)]
        if not perms:
            raise ValueError("เลือกสิทธิ์อย่างน้อย 1 อย่าง")
        rec_new = self._hash(password) if password else None
        with self.lock:
            if create and name in self.users:
                raise ValueError("มีชื่อผู้ใช้นี้อยู่แล้ว")
            if not create and name not in self.users:
                raise ValueError("ไม่พบผู้ใช้นี้")
            if create and not rec_new:
                raise ValueError("ตั้งรหัสผ่านให้ผู้ใช้ใหม่")
            after = dict(self.users)
            rec = dict(rec_new or after[name])
            rec["permissions"] = perms
            rec["key"] = secrets.token_hex(8) if rec_new else after[name]["key"] if name in after else secrets.token_hex(8)
            after[name] = rec
            if not self._admins_after(after):
                raise ValueError("ต้องมีผู้ใช้ที่จัดการผู้ใช้ได้อย่างน้อย 1 คน")
            self.users = after
            self._save()
        if rec_new and not create:
            self.end_all(name)   # a reset password signs that person out everywhere

    def delete_user(self, name):
        with self.lock:
            if name not in self.users:
                raise ValueError("ไม่พบผู้ใช้นี้")
            after = {u: r for u, r in self.users.items() if u != name}
            if not self._admins_after(after):
                raise ValueError("ลบไม่ได้ ต้องมีผู้ใช้ที่จัดการผู้ใช้ได้อย่างน้อย 1 คน")
            self.users = after
            self._save()
        self.end_all(name)

    def set_access(self, login_required, guest_permissions):
        guest = [p for p in GUEST_PERMISSIONS if p in set(guest_permissions or [])]
        if not login_required and not guest:
            raise ValueError("เลือกสิ่งที่ผู้เยี่ยมชมเห็นได้อย่างน้อย 1 อย่าง")
        with self.lock:
            self.access = {"loginRequired": bool(login_required), "guestPermissions": guest}
            self._save()

    def _verify(self, user, password):
        rec = self.users.get(user, self._dummy)
        digest = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(rec["salt"]), rec["iterations"])
        return hmac.compare_digest(digest.hex(), rec["hash"]) and user in self.users

    # ---- throttling: 5 free tries per device, then 30 s, 60 s, 2 min … up to 15 min ----
    def wait_left(self, ip):
        with self.lock:
            return max(0, int(self.locked.get(ip, 0) - time.time() + 0.999))

    def _failed(self, ip):
        now = time.time()
        with self.lock:
            recent = [t for t in self.fails.get(ip, []) if now - t < self.FAIL_WINDOW] + [now]
            self.fails[ip] = recent
            over = len(recent) - self.FREE_TRIES
            if over >= 0:
                self.locked[ip] = now + min(900, 30 * 2 ** over)

    def check_password(self, user, password, ip):
        """None when correct, otherwise seconds to wait (0 = just wrong)."""
        if self.wait_left(ip):
            return self.wait_left(ip)
        if self._verify(user, password):
            with self.lock:
                self.fails.pop(ip, None)
                self.locked.pop(ip, None)
            return None
        self._failed(ip)
        return self.wait_left(ip)

    # ---- tokens (JWT, HS256) ----
    @staticmethod
    def _b64(raw):
        return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()

    @staticmethod
    def _unb64(text):
        return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))

    @staticmethod
    def _agent_tag(agent):
        return hashlib.sha256((agent or "").encode()).hexdigest()[:16]

    def _sign(self, claims):
        head = self._b64(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
        body = self._b64(json.dumps(claims, separators=(",", ":")).encode())
        sig = hmac.new(self.secret, f"{head}.{body}".encode(), hashlib.sha256).digest()
        return f"{head}.{body}.{self._b64(sig)}"

    def claims(self, token):
        """The token's claims if it is genuine, unexpired and not revoked; otherwise None."""
        try:
            head, body, sig = (token or "").split(".")
            good = hmac.new(self.secret, f"{head}.{body}".encode(), hashlib.sha256).digest()
            if not hmac.compare_digest(good, self._unb64(sig)):
                return None
            if json.loads(self._unb64(head)).get("alg") != "HS256":
                return None
            c = json.loads(self._unb64(body))
        except (ValueError, TypeError, json.JSONDecodeError):
            return None
        if c.get("exp", 0) < time.time() or c.get("jti") in self.revoked:
            return None
        return c

    def start(self, user, agent, remember):
        """A browser session: (token, cookie max-age or None for 'until the browser closes')."""
        now = int(time.time())
        c = {"sub": user, "key": self.users[user]["key"], "jti": secrets.token_urlsafe(12),
             "ua": self._agent_tag(agent), "rem": bool(remember), "start": now, "iat": now,
             "exp": now + (self.REMEMBER if remember else self.DAY_MAX)}
        return self._sign(c), (self.REMEMBER if remember else None)

    def api_token(self, user):
        now = int(time.time())
        c = {"sub": user, "key": self.users[user]["key"], "jti": secrets.token_urlsafe(12),
             "api": True, "iat": now, "exp": now + self.API_TOKEN}
        return self._sign(c), self.API_TOKEN

    def user_for(self, token, agent):
        """(username, re-signed cookie token or None). (None, None) when the token is no good."""
        c = self.claims(token)
        if not c:
            return None, None
        rec = self.users.get(c.get("sub"))
        if not rec or not hmac.compare_digest(rec.get("key", ""), c.get("key", "")):
            return None, None   # password changed or account removed
        now = int(time.time())
        if c.get("api"):
            return c["sub"], None
        if c.get("ua") != self._agent_tag(agent):
            self.revoke(c)      # a cookie copied into another browser burns that session
            return None, None
        if not c.get("rem") and now - c["iat"] > self.IDLE:
            return None, None
        fresh = None
        if now - c["iat"] > self.REFRESH:
            c = {**c, "iat": now}
            fresh = self._sign(c)
        return c["sub"], fresh

    def revoke(self, c):
        with self.lock:
            self.revoked[c["jti"]] = c["exp"]
            self._save()

    def end(self, token):
        c = self.claims(token)
        if c:
            self.revoke(c)

    def end_all(self, user):
        """Sign this account out everywhere (new key; every existing token stops working)."""
        with self.lock:
            if user in self.users:
                self.users[user]["key"] = secrets.token_hex(8)
                self._save()


# --------------------------------------------------------------------------
# Settings › นักพัฒนา: AI performance and the rear plate camera, kept in detector.json
# (owner-only: it holds the plate camera's password). The detector reads it from there.
# --------------------------------------------------------------------------
DEV_PRESETS = {
    "accuracy": {"runtime": "pytorch", "imageSize": 1280, "frameSkip": 0},   # graphics card
    "lowspec": {"runtime": "onnx", "imageSize": 640, "frameSkip": 2},        # no graphics card
}
DEV_DEFAULTS = {
    "preset": "accuracy", "model": "", "runtime": "pytorch", "confidence": 0.5, "cooldown": 2.0,
    "imageSize": 960, "frameSkip": 0, "aiLog": "",
    # the address people use from outside the school (shown as a QR code); "" = none
    "publicUrl": "https://jumble-thinness-ditch.ngrok-free.dev/dashboard.html",
    "plate": {"enabled": False, "ip": "", "port": 554, "path": "", "username": "", "password": "",
              "windowStart": 0.5, "windowEnd": 5.5, "roi": None},
}
MODEL_FILE = re.compile(r"^[\w.-]{1,120}\.(pt|onnx)$")


class DevStore:
    def __init__(self, path, models_dir):
        self.path = Path(path)
        self.models_dir = Path(models_dir)
        self.lock = threading.Lock()
        try:
            saved = json.loads(self.path.read_text("utf-8"))
        except FileNotFoundError:
            saved = {}
        self.settings = {**DEV_DEFAULTS, **saved, "plate": {**DEV_DEFAULTS["plate"], **saved.get("plate", {})}}
        self._hardware = None

    def _save(self):
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.settings, ensure_ascii=False, indent=2), "utf-8")
        os.chmod(tmp, 0o600)
        tmp.replace(self.path)

    def public(self):
        s = json.loads(json.dumps(self.settings))
        s["plate"]["hasPassword"] = bool(s["plate"].pop("password", ""))
        return s

    def hardware(self):
        """Is there an NVIDIA graphics card? Asked once, from nvidia-smi."""
        if self._hardware is None:
            gpu = None
            if shutil.which("nvidia-smi"):
                try:
                    out = subprocess.run(["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader"],
                                         capture_output=True, text=True, timeout=3).stdout.strip()
                    gpu = out.splitlines()[0] if out else None
                except (OSError, subprocess.SubprocessError):
                    gpu = None
            self._hardware = {"gpu": gpu, "cpus": os.cpu_count()}
        return self._hardware

    def models(self):
        if not self.models_dir.is_dir():
            return []
        return sorted(({"name": f.name, "mb": round(f.stat().st_size / 1e6, 1)}
                       for f in self.models_dir.iterdir() if f.is_file() and MODEL_FILE.match(f.name)),
                      key=lambda m: m["name"])

    def update(self, body):
        cur = self.settings
        out = dict(cur)
        preset = body.get("preset", cur["preset"])
        if preset not in ("accuracy", "lowspec", "custom"):
            raise ValueError("รูปแบบประสิทธิภาพไม่ถูกต้อง")
        out["preset"] = preset
        model = str(body.get("model", cur["model"]) or "")
        if model and not MODEL_FILE.match(model):
            raise ValueError("ชื่อไฟล์โมเดลต้องลงท้ายด้วย .pt หรือ .onnx")
        if model and model not in {m["name"] for m in self.models()}:
            raise ValueError(f"ไม่พบไฟล์ {model} ในโฟลเดอร์โมเดล")
        out["model"] = model
        runtime = body.get("runtime", cur["runtime"])
        if runtime not in ("pytorch", "onnx"):
            raise ValueError("รูปแบบการรันต้องเป็น PyTorch หรือ ONNX")
        out["runtime"] = runtime

        names = {"confidence": "ความมั่นใจขั้นต่ำ", "cooldown": "เวลากันนับซ้ำ",
                 "imageSize": "ขนาดภาพ", "frameSkip": "การข้ามเฟรม"}

        def num(key, lo, hi, cast=float):
            try:
                v = cast(body.get(key, cur[key]))
            except (TypeError, ValueError):
                raise ValueError(f"{names[key]}ต้องเป็นตัวเลข")
            if not lo <= v <= hi:
                raise ValueError(f"{names[key]}ต้องอยู่ระหว่าง {lo}–{hi}")
            return v
        out["confidence"] = round(num("confidence", 0.05, 0.95), 2)
        out["cooldown"] = round(num("cooldown", 0, 30), 1)
        out["imageSize"] = num("imageSize", 320, 1280, int)
        if out["imageSize"] % 32:
            raise ValueError("ขนาดภาพต้องหารด้วย 32 ลงตัว")
        out["frameSkip"] = num("frameSkip", 0, 2, int)
        if preset in DEV_PRESETS:
            out.update(DEV_PRESETS[preset])   # a preset wins over the individual values
        log = str(body.get("aiLog", cur.get("aiLog", "")) or "").strip()
        if log and not Path(log).is_absolute():
            raise ValueError("ที่อยู่ไฟล์บันทึก AI ต้องเป็นแบบเต็ม เช่น /home/…/ai.log")
        out["aiLog"] = log
        url = str(body.get("publicUrl", cur.get("publicUrl", "")) or "").strip()
        if url:
            u = urlparse(url)
            if u.scheme not in ("http", "https") or not u.netloc or any(ch in url for ch in " <>\"'"):
                raise ValueError("ที่อยู่ต้องขึ้นต้นด้วย https:// หรือ http:// เช่น https://ชื่อ.ngrok-free.dev/dashboard.html")
            if len(url) > 200:
                raise ValueError("ที่อยู่ยาวเกินไปสำหรับคิวอาร์โค้ด")
        out["publicUrl"] = url

        if "plate" in body:
            p, old = body["plate"] or {}, cur["plate"]
            plate = {"enabled": bool(p.get("enabled", old["enabled"]))}
            if p.get("ip") or plate["enabled"]:
                cam = check_camera({"name": "plate", **{k: p.get(k, old.get(k)) for k in ("ip", "port", "path", "username")},
                                    **({"password": p["password"]} if p.get("password") else {})})
                plate.update({k: cam[k] for k in ("ip", "port", "path", "username")})
                plate["password"] = cam.get("password", old.get("password", ""))
            else:
                plate.update({"ip": "", "port": 554, "path": "", "username": "", "password": ""})
            try:
                ws, we = float(p.get("windowStart", old["windowStart"])), float(p.get("windowEnd", old["windowEnd"]))
            except (TypeError, ValueError):
                raise ValueError("ช่วงเวลาถ่ายต้องเป็นตัวเลข")
            if not 0 <= ws < we <= 15:
                raise ValueError("ช่วงเวลาถ่าย: เริ่มต้องน้อยกว่าสิ้นสุด และไม่เกิน 15 วินาที")
            plate["windowStart"], plate["windowEnd"] = round(ws, 1), round(we, 1)
            roi = p.get("roi", old.get("roi"))
            if roi is not None:
                try:
                    roi = {k: round(float(roi[k]), 4) for k in ("x", "y", "w", "h")}
                except (KeyError, TypeError, ValueError):
                    raise ValueError("กรอบตรวจจับไม่ถูกต้อง")
                if not (0 <= roi["x"] < 1 and 0 <= roi["y"] < 1 and roi["w"] >= 0.03 and roi["h"] >= 0.03
                        and roi["x"] + roi["w"] <= 1.0001 and roi["y"] + roi["h"] <= 1.0001):
                    raise ValueError("กรอบตรวจจับต้องอยู่ในภาพ")
            plate["roi"] = roi
            out["plate"] = plate
        with self.lock:
            self.settings = out
            self._save()

    def ai_log(self, lines=80):
        path = self.settings.get("aiLog")
        if not path:
            raise ValueError("ยังไม่ได้ตั้งที่อยู่ไฟล์บันทึกของ AI")
        try:
            with open(path, "rb") as f:
                f.seek(0, os.SEEK_END)
                f.seek(max(0, f.tell() - 64_000))
                tail = f.read().decode("utf-8", "replace").splitlines()[-lines:]
        except OSError:
            raise ValueError("เปิดไฟล์บันทึกของ AI ไม่ได้")
        return tail


# --------------------------------------------------------------------------
# HTTP
# --------------------------------------------------------------------------
def make_handler(system, cameras, auth, dev, trust_proxy=False):
    class Handler(BaseHTTPRequestHandler):
        server_version = "HelmetServer/1"

        def log_message(self, fmt, *args):
            print(f"{datetime.now():%H:%M:%S} {self.command} {self.path} {args[1] if len(args) > 1 else ''}")

        extra = None

        def header_later(self, name, value):
            if self.extra is None:
                self.extra = []
            self.extra.append((name, value))

        def send(self, code, body=b"", ctype="application/json; charset=utf-8", cache="no-store"):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", cache)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Cross-Origin-Opener-Policy", "same-origin")
            if ctype.startswith("text/html"):
                self.send_header("Content-Security-Policy", CSP)
            for name, value in self.extra or []:
                self.send_header(name, value)
            self.extra = None
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def json(self, obj, code=200):
            self.send(code, json.dumps(obj, ensure_ascii=False).encode())

        def body(self):
            n = int(self.headers.get("Content-Length") or 0)
            if n > 64_000:
                raise ValueError("body too large")
            data = json.loads(self.rfile.read(n) or b"{}")
            if not isinstance(data, dict):
                raise ValueError("body must be a JSON object")
            return data

        def redirect(self, to):
            self.header_later("Location", to)
            self.send(303, b"", "text/plain; charset=utf-8")

        # ---- who is asking ----
        def ip(self):
            # behind a reverse proxy (remote access), the real address is in X-Forwarded-For
            if trust_proxy and self.headers.get("X-Forwarded-For"):
                return self.headers["X-Forwarded-For"].split(",")[0].strip()
            return self.client_address[0]

        def https(self):
            return trust_proxy and self.headers.get("X-Forwarded-Proto", "").lower() == "https"

        def agent(self):
            return (self.headers.get("User-Agent") or "")[:300]

        def bearer(self):
            h = self.headers.get("Authorization") or ""
            return h[7:].strip() if h[:7].lower() == "bearer " else None

        def token(self):
            if self.bearer():
                return self.bearer()
            jar = SimpleCookie()
            try:
                jar.load(self.headers.get("Cookie") or "")
            except Exception:
                return None
            return jar[COOKIE].value if COOKIE in jar else None

        def user(self):
            if not hasattr(self, "_user"):
                user, fresh = auth.user_for(self.token(), self.agent())
                if fresh and not self.bearer():
                    c = auth.claims(fresh)
                    self.set_cookie(fresh, max(0, c["exp"] - int(time.time())) if c.get("rem") else None)
                self._user = user
            return self._user

        def set_cookie(self, token, max_age):
            parts = [f"{COOKIE}={token}", "Path=/", "HttpOnly", "SameSite=Lax"]
            if self.https():
                parts.append("Secure")
            if max_age is not None:
                parts.append(f"Max-Age={max_age}")
            self.header_later("Set-Cookie", "; ".join(parts))

        def clear_cookie(self):
            self.header_later("Set-Cookie", f"{COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0")

        def same_origin(self):
            """Changes need a bearer token, or a cookie plus a JSON body (which a form on
            another site can't send). No URL, host or origin checks."""
            if self.bearer():
                return True
            return (self.headers.get("Content-Type") or "").split(";")[0].strip() == "application/json" \
                or self.command == "DELETE"

        def who(self):
            """(username or None, permissions). A guest has permissions only while login is off."""
            if not hasattr(self, "_who"):
                user = self.user()
                self._who = (user, auth.permissions(user)) if user else (None, auth.guest_permissions())
            return self._who

        def needs(self, path):
            """The permission a request needs: None = public, "" = anyone allowed in at all."""
            m = self.command
            if path in PUBLIC_FILES or path.startswith(PUBLIC_PREFIXES) or path in ("/api/login", "/api/token"):
                return None
            if not path.startswith("/api/"):
                return ""
            if path in ("/api/me", "/api/logout", "/api/status", "/api/share"):
                return ""
            if path == "/api/password":
                return "signed-in"
            if path == "/api/dashboard":
                return "dashboard"
            if path in ("/api/stream", "/api/frame", "/api/plate-frame"):
                return "view"
            if path == "/api/evidence" or path.startswith("/api/photo/"):
                return "history"
            if path.startswith("/api/dev"):
                return "developer"
            if path.startswith("/api/users") or path == "/api/access":
                return "users"
            if path.startswith("/api/cameras") or path in ("/api/command", "/api/line", "/api/place"):
                return "config"
            return "config" if m != "GET" else ""

        def gate(self, path):
            """True when the request may go on; otherwise the answer has been sent."""
            self.__dict__.pop("_who", None)   # fresh answer for every request
            self.__dict__.pop("_user", None)
            if self.command in ("POST", "PUT", "DELETE") and not self.same_origin():
                self.json({"error": "คำขอนี้ไม่ได้มาจากหน้าเว็บของระบบ"}, 403)
                return False
            need = self.needs(path)
            if need is None:
                return True
            user, perms = self.who()
            if not user and not perms:
                # nobody yet: sign in first, then come back
                if path.startswith("/api/"):
                    self.json({"error": "กรุณาเข้าสู่ระบบ", "login": True}, 401)
                else:
                    url = urlparse(self.path)
                    back = url.path + (f"?{url.query}" if url.query else "")
                    self.redirect("/login.html" + ("" if back in ("/", "/dashboard.html") else f"?next={quote(back, safe='')}"))
                return False
            if need == "" or need in perms or (need == "signed-in" and user):
                return True
            self.json({"error": "บัญชีนี้ไม่มีสิทธิ์ทำสิ่งนี้", "forbidden": need}, 403)
            return False

        # ---- account endpoints ----
        def login(self):
            body = self.body()
            user = str(body.get("username", "")).strip()[:64]
            password = str(body.get("password", ""))[:256]
            wait = auth.check_password(user, password, self.ip())
            if wait is None:
                token, max_age = auth.start(user, self.agent(), bool(body.get("remember")))
                self.set_cookie(token, max_age)
                return self.json({"username": user})
            if wait:
                self.header_later("Retry-After", str(wait))
                return self.json({"error": f"ลองผิดหลายครั้ง รอ {wait} วินาทีแล้วลองใหม่", "retryAfter": wait}, 429)
            return self.json({"error": "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง"}, 401)

        def change_password(self, user):
            body = self.body()
            wait = auth.check_password(user, str(body.get("current", ""))[:256], self.ip())
            if wait is not None:
                if wait:
                    return self.json({"error": f"ลองผิดหลายครั้ง รอ {wait} วินาทีแล้วลองใหม่", "retryAfter": wait}, 429)
                return self.json({"error": "รหัสผ่านปัจจุบันไม่ถูกต้อง"}, 400)
            old = auth.claims(self.token()) or {}
            auth.set_password(user, str(body.get("new", ""))[:256])   # new key: every device signed out
            if not self.bearer():
                token, max_age = auth.start(user, self.agent(), bool(old.get("rem")))
                self.set_cookie(token, max_age)                        # ... except this one
            return self.send(204)

        def api_token(self):
            """For remote apps: username + password → a 1-hour bearer token."""
            body = self.body()
            user = str(body.get("username", "")).strip()[:64]
            wait = auth.check_password(user, str(body.get("password", ""))[:256], self.ip())
            if wait is None:
                token, ttl = auth.api_token(user)
                return self.json({"token": token, "tokenType": "Bearer", "expiresIn": ttl})
            if wait:
                self.header_later("Retry-After", str(wait))
                return self.json({"error": f"ลองผิดหลายครั้ง รอ {wait} วินาทีแล้วลองใหม่", "retryAfter": wait}, 429)
            return self.json({"error": "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง"}, 401)

        def static(self, path):
            if path == "/login.html" and self.user():
                return self.redirect("/")
            rel = unquote(path).lstrip("/") or "dashboard.html"
            target = (ROOT / rel).resolve()
            if ROOT not in target.parents or target.suffix.lower() not in STATIC_TYPES or not target.is_file():
                return self.send(404, b"not found", "text/plain; charset=utf-8")
            ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
            if ctype.startswith("text/") or ctype in ("application/javascript", "text/javascript"):
                ctype += "; charset=utf-8"
            return self.send(200, target.read_bytes(), ctype, "no-cache")

        def dev_state(self):
            return {"settings": dev.public(), "hardware": dev.hardware(), "models": dev.models(),
                    "modelsDir": str(dev.models_dir), "presets": DEV_PRESETS}

        def cams_public(self):
            return [CameraStore.public(c, system.camera_status(c)) for c in cameras.list()]

        def guarded(self, fn):
            try:
                return fn()
            except (ValueError, json.JSONDecodeError) as e:
                return self.json({"error": str(e)}, 400)
            except NotImplementedError as e:
                return self.json({"error": f"ส่วนนี้ยังไม่ได้เชื่อมกับระบบตรวจจับ ({e})"}, 501)

        def do_HEAD(self):
            self.do_GET()

        def do_GET(self):
            url = urlparse(self.path)
            if not self.gate(url.path):
                return
            if not url.path.startswith("/api/"):
                return self.static(url.path)

            def run():
                if url.path == "/api/me":
                    user, perms = self.who()
                    return self.json({
                        "username": user,
                        "permissions": [p for p in PERMISSIONS if p in perms],
                        "loginRequired": auth.access["loginRequired"],
                    })
                if url.path == "/api/users":
                    return self.json({"items": auth.list_users(), "access": auth.access,
                                      "permissions": PERMISSIONS, "guestPermissions": GUEST_PERMISSIONS})
                if url.path == "/api/status":
                    st = system.status()
                    cam = cameras.active()
                    if cam:
                        st["cameraId"] = cam["id"]
                        st["cameraName"] = cam["name"]
                        st["place"] = cam.get("location") or cam["name"]
                        if cam.get("line"):
                            st["line"] = cam["line"]
                    # the rear plate camera, for its own card on the live view
                    p = dev.settings.get("plate", {})
                    st["plate"] = {"enabled": bool(p.get("enabled") and p.get("ip")),
                                   "frame": "/api/plate-frame", "roi": p.get("roi"),
                                   "window": [p.get("windowStart"), p.get("windowEnd")]}
                    return self.json(st)
                if url.path == "/api/dashboard":
                    d = system.dashboard()
                    if "history" not in self.who()[1]:
                        # today only: no past days, no all-time totals
                        t = d.get("today", {})
                        d = {"updatedAt": d.get("updatedAt"), "hourly": d.get("hourly", []), "today": t,
                             "daily": d.get("daily", [])[-1:], "scope": "today",
                             "people": {"helmet": t.get("helmet", 0), "noHelmet": t.get("noHelmet", 0)},
                             "vehicles": t.get("vehicles", 0), "photos": None}
                    return self.json(d)
                if url.path == "/api/evidence":
                    days = int(parse_qs(url.query).get("days", ["30"])[0])
                    return self.json({"items": system.evidence(max(1, min(days, 400)))})
                if url.path.startswith("/api/photo/"):
                    got = system.photo(url.path.rsplit("/", 1)[1])
                    return self.send(200, *got) if got else self.json({"error": "not found"}, 404)
                if url.path in ("/api/stream", "/api/frame"):
                    return self.send(200, *system.frame())
                if url.path == "/api/plate-frame":
                    if not dev.settings.get("plate", {}).get("enabled"):
                        return self.json({"error": "กล้องหลังปิดอยู่"}, 404)
                    return self.send(200, *system.plate_frame())
                if url.path == "/api/share":
                    # QR codes: this computer on the school network, and the outside address
                    lan = lan_address()
                    port = self.server.server_address[1]
                    return self.json({"local": f"http://{lan}:{port}/" if lan else None,
                                      "public": dev.settings.get("publicUrl") or None})
                if url.path == "/api/dev":
                    return self.json(self.dev_state())
                if url.path == "/api/dev/log":
                    if not dev.settings.get("aiLog") and hasattr(system, "demo_log"):
                        return self.json({"lines": system.demo_log(), "demo": True})
                    return self.json({"lines": dev.ai_log()})
                if url.path == "/api/dev/plate-frame":
                    return self.send(200, *system.plate_frame())
                if url.path == "/api/cameras":
                    return self.json({"items": self.cams_public()})
                return self.json({"error": "not found"}, 404)
            return self.guarded(run)

        def do_POST(self):
            path = urlparse(self.path).path
            if not self.gate(path):
                return

            def run():
                if path == "/api/login":
                    return self.login()
                if path == "/api/token":
                    return self.api_token()
                if path == "/api/logout":
                    auth.end(self.token())
                    self.clear_cookie()
                    return self.send(204)
                if path == "/api/password":
                    return self.change_password(self.user())
                body = self.body()
                if path == "/api/users":
                    name = str(body.get("username", "")).strip()
                    if not USERNAME.match(name):
                        raise ValueError("ชื่อผู้ใช้ใช้ได้เฉพาะ a–z, 0–9, จุด ขีด และขีดล่าง ไม่เกิน 32 ตัว")
                    auth.save_user(name, body.get("permissions") or [], str(body.get("password") or ""), create=True)
                    return self.json({"items": auth.list_users()}, 201)
                if path == "/api/access":
                    auth.set_access(bool(body.get("loginRequired", True)), body.get("guestPermissions") or [])
                    return self.json({"access": auth.access})
                if path == "/api/command":
                    return self.json(system.command(*check_command(body)) or system.status())
                if path in ("/api/line", "/api/place"):
                    # both belong to the camera in use, saved in cameras.json
                    cam = cameras.active()
                    if not cam:
                        raise ValueError("ยังไม่มีกล้องที่ใช้ตรวจจับ เพิ่มกล้องในหน้าตั้งค่าก่อน")
                    if path == "/api/line":
                        cameras.patch(cam["id"], {"line": check_line(body)})
                    else:
                        place = str(body.get("place", "")).strip()[:60]
                        if not place:
                            raise ValueError("ใส่ชื่อสถานที่")
                        cameras.patch(cam["id"], {"location": place})
                    return self.send(204)
                if path == "/api/cameras":
                    cam = cameras.add(check_camera(body))
                    return self.json(CameraStore.public(cam, system.camera_status(cam)), 201)
                if path == "/api/dev/test-plate":
                    p = dev.settings["plate"]
                    if not p.get("ip"):
                        raise ValueError("ยังไม่ได้ตั้งที่อยู่ IP ของกล้องหลัง")
                    return self.json(rtsp_test(p))
                if path == "/api/dev/action":
                    name = body.get("name")
                    if name not in ("convert-onnx", "delete-old-photos", "reset-data", "shutdown-ai"):
                        raise ValueError("ไม่รู้จักคำสั่งนี้")
                    if name == "reset-data" and body.get("confirm") != "รีเซ็ต":
                        raise ValueError("พิมพ์คำว่า รีเซ็ต เพื่อยืนยัน")
                    if name == "convert-onnx" and not str(dev.settings.get("model", "")).endswith(".pt"):
                        raise ValueError("เลือกไฟล์โมเดล .pt ก่อนแปลง")
                    print(f"{datetime.now():%H:%M:%S} developer action {name} by {self.who()[0]}", flush=True)
                    return self.json({"message": system.dev_action(name, dev)})
                if path == "/api/cameras/test":
                    cam = check_camera({**body, "name": body.get("name") or "test"})
                    if "password" not in cam and body.get("id"):
                        saved = cameras.get(str(body["id"]))
                        if saved:
                            cam["password"] = saved.get("password", "")
                    return self.json(rtsp_test(cam))
                return self.json({"error": "not found"}, 404)
            return self.guarded(run)

        def do_PUT(self):
            path = urlparse(self.path).path
            if not self.gate(path):
                return

            def run():
                if path == "/api/dev":
                    dev.update(self.body())
                    return self.json(self.dev_state())
                u = re.fullmatch(r"/api/users/([A-Za-z0-9._-]{1,32})", path)
                if u:
                    body = self.body()
                    pw = str(body.get("password") or "")
                    auth.save_user(u[1], body.get("permissions") or [], pw or None)
                    return self.json({"items": auth.list_users()})
                m = re.fullmatch(r"/api/cameras/([\w-]+)", path)
                if not m:
                    return self.json({"error": "not found"}, 404)
                cam = cameras.update(m[1], check_camera(self.body()))
                if not cam:
                    return self.json({"error": "ไม่พบกล้องนี้"}, 404)
                return self.json(CameraStore.public(cam, system.camera_status(cam)))
            return self.guarded(run)

        def do_DELETE(self):
            path = urlparse(self.path).path
            if not self.gate(path):
                return
            u = re.fullmatch(r"/api/users/([A-Za-z0-9._-]{1,32})", path)
            if u:
                if u[1] == self.who()[0]:
                    return self.json({"error": "ลบบัญชีที่กำลังใช้อยู่ไม่ได้"}, 400)
                return self.guarded(lambda: (auth.delete_user(u[1]), self.send(204))[1])
            m = re.fullmatch(r"/api/cameras/([\w-]+)", urlparse(self.path).path)
            if not m:
                return self.json({"error": "not found"}, 404)
            return self.send(204) if cameras.delete(m[1]) else self.json({"error": "ไม่พบกล้องนี้"}, 404)

    return Handler


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--demo", action="store_true", help="fake detection data instead of the real system")
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--port", type=int, default=None, help="default 8080, or the next free one up to 8099")
    ap.add_argument("--cameras", default=str(ROOT / "cameras.json"), help="where the camera list is kept")
    ap.add_argument("--detector", default=str(ROOT / "detector.json"), help="where AI and plate-camera settings are kept")
    ap.add_argument("--models", default=str(ROOT / "models"), help="folder with the AI model files (.pt / .onnx)")
    ap.add_argument("--auth", default=str(ROOT / "auth.json"), help="where account password hashes are kept")
    ap.add_argument("--trust-proxy", action="store_true",
                    help="behind a reverse proxy for remote access: use X-Forwarded-For/-Proto")
    ap.add_argument("--add-user", metavar="NAME", help="create an account (or reset its password) and exit")
    args = ap.parse_args()
    auth = Auth(args.auth)

    def ask_password(name):
        while True:
            pw = getpass.getpass(f"รหัสผ่านใหม่สำหรับ {name} (อย่างน้อย 8 ตัว): ")
            if pw != getpass.getpass("พิมพ์อีกครั้ง: "):
                print("รหัสผ่านไม่ตรงกัน ลองใหม่")
                continue
            try:
                auth.set_password(name, pw)
                return
            except ValueError as e:
                print(e)

    if args.add_user:
        ask_password(args.add_user.strip())
        print(f"บันทึกบัญชี {args.add_user.strip()} แล้ว")
        return
    if not auth.users:
        if not sys.stdin.isatty():
            sys.exit("ยังไม่มีบัญชีผู้ใช้ สร้างก่อนด้วย: python3 server.py --add-user admin")
        print("ยังไม่มีบัญชีผู้ใช้ สร้างบัญชีแรก")
        name = input("ชื่อผู้ใช้ [admin]: ").strip() or "admin"
        ask_password(name)

    system = DemoSystem() if args.demo else RealSystem()
    cameras = CameraStore(args.cameras)
    dev = DevStore(args.detector, args.models)
    handler = make_handler(system, cameras, auth, dev, args.trust_proxy)
    ports = [args.port] if args.port else range(8080, 8100)
    srv = None
    for port in ports:
        try:
            srv = ThreadingHTTPServer((args.host, port), handler)
            break
        except OSError as e:
            if e.errno != errno.EADDRINUSE:
                raise
            print(f"พอร์ต {port} ถูกโปรแกรมอื่นใช้อยู่ (port {port} is in use)", flush=True)
    if not srv:
        sys.exit(f"เปิดเซิร์ฟเวอร์ไม่ได้: พอร์ต {args.port} ถูกใช้อยู่ ลองพอร์ตอื่น เช่น --port {args.port + 1}"
                 if args.port else "เปิดเซิร์ฟเวอร์ไม่ได้: พอร์ต 8080–8099 ถูกใช้หมด ระบุเองด้วย --port")
    port = srv.server_address[1]
    print(f"\nระบบตรวจจับหมวกกันน็อค ({'ข้อมูลทดสอบ' if args.demo else 'ข้อมูลจริง'}) เปิดแล้ว", flush=True)
    print(f"  เครื่องนี้:        http://localhost:{port}/", flush=True)
    if args.host in ("0.0.0.0", "::", ""):
        lan = lan_address()
        if lan:
            print(f"  มือถือ/เครื่องอื่น: http://{lan}:{port}/   (Wi-Fi เดียวกัน)", flush=True)
    print("  กด Ctrl+C เพื่อปิด\n", flush=True)

    # SIGTERM (plain `kill`, `pkill`, some task managers) does not stop the server, so the
    # gate keeps working; it is noted and ignored. Ctrl+C (SIGINT) still stops it.
    def ignore_term(signum, frame):
        print(f"{datetime.now():%H:%M:%S} ได้รับ SIGTERM แต่ไม่ปิด (กด Ctrl+C เพื่อปิด)", flush=True)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, ignore_term)
    # Ctrl+C always stops it, even when started from a script that ignores Ctrl+C
    signal.signal(signal.SIGINT, signal.default_int_handler)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nปิดเซิร์ฟเวอร์แล้ว")


def lan_address():
    """This computer's address on the local network (no packets are sent)."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1))
            ip = s.getsockname()[0]
            return None if ip.startswith("127.") else ip
    except OSError:
        return None


if __name__ == "__main__":
    main()
