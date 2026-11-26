# Server and API

The website is served by `server.py`, which runs on the control-centre computer. Phones and
laptops on the school Wi-Fi open `http://<that computer>:8080/`. The pages call the same
server under `/api/`, so there is no address to set anywhere.

```
phone / laptop ──HTTP──▶ server.py :8080 ──▶ website files (dashboard.html, *.js, *.css)
                                          ├─▶ /api/…  detector state, counts, photos, live view
                                          └─▶ cameras.json  (Settings › กล้อง)
```

```bash
python3 server.py --add-user admin   # first account (also resets a forgotten password)
python3 server.py --demo             # fake detection data: try everything anywhere
python3 server.py                    # real system, once the TODOs in RealSystem are filled in
```

The first time it runs in a terminal with no account yet, it asks for one.

Options:
- `--port` (default 8080)
- `--host` (default all interfaces)
- `--cameras <file>`: where the camera list is kept (default `cameras.json` next to the script)

It needs only the Python standard library.

**What is real today.** The camera list is real in both modes:
- Add, edit and delete are saved to `cameras.json`, which is readable only by its owner because
  it holds camera passwords.
- "ทดสอบการเชื่อมต่อ" (test connection) really asks the camera over RTSP.

Everything about detection (status, counts, photos, live view, commands) goes to
`RealSystem`. Until its TODOs are filled in, those endpoints answer `501`, and the pages fall back
to sample data.

**Without the server.** If the page is opened as a file, or from a host with no `/api`, it shows
sample data, and cameras are kept in that browser only, never their passwords.

The server only hands out the website's own file types. It never serves `server.py` or
`cameras.json`.

## Signing in and permissions

**Who is asking.** The server decides this from a signed token and nothing else. It checks no
URL, host, origin or IP address, so the same server works on the school Wi-Fi and remotely,
including behind a reverse proxy.

- **Browsers:** the token is a JWT (HS256) in the `helmet_session` cookie.
  - The cookie is `HttpOnly`: page scripts and the DevTools console can't read it.
  - It is `SameSite=Lax`, and also `Secure` when served over https behind `--trust-proxy`.
  - The token is tied to the browser it was issued to. A copy used from another browser is
    refused, and that session is ended for good.
- **Apps and remote tools:** `POST /api/token` with `{ username, password }` returns
  `{ token, expiresIn: 3600 }`. Send it as `Authorization: Bearer <token>`.
- **Server side:**
  - The signing key and password hashes (salted PBKDF2-SHA256, 600,000 rounds) live in
    `auth.json`, which only its owner can read and which is never served.
  - Tokens survive a server restart.
- **Session length:**
  - Signed out after 2 hours idle, or 12 hours at most.
  - "จดจำเครื่องนี้" (remember this device) keeps the session for 30 days.
  - The cookie is re-signed after every 10 minutes of use.
- **Ending sessions:**
  - Signing out revokes that token; the revocation list is saved, so it holds across restarts.
  - A new password or a deleted account changes the account's key, which ends all of that
    account's sessions and tokens at once.
- **Guessing:** 5 wrong tries per device in 15 minutes, then a wait of 30 s that doubles up to
  15 minutes. Behind a proxy, start with `--trust-proxy` so the real client address is used.
- **Requests from other sites:** a change (`POST`, `PUT` or `DELETE`) needs either a bearer token
  or the cookie plus a JSON body. A form on another site can't send that.
- **Response headers:** pages carry a Content-Security-Policy that allows no inline or outside
  scripts, plus `X-Frame-Options: DENY` and `Referrer-Policy: no-referrer`.

**Permissions.** They are checked by the server on every request and looked up fresh each
time, so a change applies at once. The page hides what you can't use (`access.js`,
`data-needs="…"`), but that is only display; the server is the lock.

| Permission | Thai name | Pages and calls |
|---|---|---|
| `dashboard` | แดชบอร์ด | The dashboard page and `GET /api/dashboard`. Without `history`, the dashboard is today only |
| `view` | ภาพสด | The live view page and `/api/stream`, `/api/frame` |
| `history` | ข้อมูลย้อนหลังทั้งหมด | 7- and 30-day charts, all-time totals, the บันทึก page, `/api/evidence` and `/api/photo/…` |
| `config` | ตั้งค่าระบบ | AI start/pause, mode, schedule, retention, cameras, counting line, overlay |
| `users` | จัดการผู้ใช้ | Accounts, permissions, and switching the login page on or off |
| `developer` | นักพัฒนา | Settings › นักพัฒนา (developer): AI performance, the rear plate camera, the AI log, and maintenance actions |

Presets in the user sheet: **ผู้ใช้** (user) is `dashboard` + `view`. **ผู้ดูแล** (admin) is
everything, including `developer`. Accounts made with `--add-user` are admins.

Rules the server enforces:
- At least one account must keep `users`.
- You can't delete the account you are signed in with.

**Login switched off** (Settings › ผู้ใช้และสิทธิ์):
- Visitors who aren't signed in get only the guest permissions chosen there: any of
  `dashboard`, `view` and `history`.
- `config` and `users` always need an account.
- The login page then shows "ดูโดยไม่เข้าสู่ระบบ" (view without signing in).

**Remote access later:**
- Put the server behind an https reverse proxy (or a tunnel) and start it with `--trust-proxy`.
- Remote apps use bearer tokens.
- Nothing else changes.

| Method & path | Needs | Body | Reply |
|---|---|---|---|
| `POST /api/login` | none | `{ username, password, remember }` | `{ username }` and the cookie; `401`; or `429` with `retryAfter` |
| `POST /api/token` | none | `{ username, password }` | `{ token, tokenType, expiresIn }` |
| `POST /api/logout` | none | `{}` | `204` |
| `GET /api/me` | any access | none | `{ username, permissions, loginRequired }`. `username` is `null` for a guest |
| `POST /api/password` | signed in | `{ current, new }` | `204`. Signs out every other device |
| `GET /api/users` | `users` | none | `{ items: [{ username, permissions }], access }` |
| `POST /api/users` | `users` | `{ username, password, permissions }` | The list, `201` |
| `PUT /api/users/<name>` | `users` | `{ permissions, password? }` | The list. A new password signs that account out everywhere |
| `DELETE /api/users/<name>` | `users` | none | `204` |
| `POST /api/access` | `users` | `{ loginRequired, guestPermissions }` | `{ access }` |

A request without access gets `401`. A request whose account lacks the permission gets `403`
with `{ error, forbidden: "<permission>" }`.

## Settings › นักพัฒนา (`developer`)

This tab replaces the old control centre's advanced settings. Its settings are kept in
`detector.json`, which only its owner can read because it holds the plate camera's password.
The detector should read its settings from that file.

| Method & path | Body | Reply |
|---|---|---|
| `GET /api/dev` | none | `{ settings, hardware: { gpu, cpus }, models: [{ name, mb }], modelsDir, presets }` |
| `PUT /api/dev` | Any of the settings below | The same as `GET` |
| `POST /api/dev/test-plate` | `{}` | `{ ok, message? }`: an RTSP check of the saved plate camera |
| `GET /api/dev/plate-frame` | none | A still from the plate camera, used to draw the plate box |
| `GET /api/dev/log` | none | `{ lines }`: the last lines of the file set in `aiLog` |
| `POST /api/dev/action` | `{ name, confirm? }` | `{ message }` |

**Settings:**
- **`preset`:** `accuracy`, `lowspec` or `custom`. A preset sets `runtime`, `imageSize` and
  `frameSkip` for you.
  - `accuracy` = PyTorch, 1280 px, every frame.
  - `lowspec` = ONNX, 640 px, skip 2 frames.
- **`model`:** a `.pt` or `.onnx` file in the `--models` folder (default `./models`).
- **`runtime`:** `pytorch` or `onnx`.
- **`confidence`:** 0.05 to 0.95.
- **`cooldown`:** 0 to 30 seconds.
- **`imageSize`:** 320 to 1280, a multiple of 32.
- **`frameSkip`:** 0 to 2.
- **`aiLog`:** the full path of the detector's log file.
- **`publicUrl`:** the outside address for the "จากที่อื่น" (from anywhere) QR code, e.g. the ngrok
  URL. Use `""` to hide that code.
- **`plate`:** the rear plate camera, `{ enabled, ip, port, path, username, password, windowStart,
  windowEnd, roi }`.
  - Replies carry `hasPassword` instead of the password.
  - The capture window runs from 0 to 15 seconds after the crossing.
  - `roi` is `{ x, y, w, h }` in 0–1 of the frame, or `null` for the whole frame.

**Hardware:** `hardware.gpu` comes from `nvidia-smi`. It is `null` when there is no NVIDIA card,
and the tab then recommends the low-spec preset.

**Actions:**
- `convert-onnx`
- `delete-old-photos`, which applies the retention period now
- `shutdown-ai`
- `reset-data`, which needs `confirm: "รีเซ็ต"`

Each action is logged on the server console with the username. In `RealSystem` they are TODOs
(`dev_action`, `plate_frame`). In demo mode they only pretend.

## QR codes (`GET /api/share`, any access)

`{ local: "http://<this computer's LAN IP>:<port>/", public: "<publicUrl>" | null }`.

The QR card shows two tabs: "Wi-Fi โรงเรียน" (school Wi-Fi) and "จากที่อื่น" (from anywhere). The
codes are drawn by `qr.js`, the site's own encoder (byte mode, level M, versions 1–10, up to 213
bytes), because the page doesn't load outside scripts. Every version was checked by decoding
it with `zbarimg`.

## Polling (`api.js`)

| What | How often |
|---|---|
| `GET /api/status` | every 5 s (doubles as the heartbeat) |
| `GET /api/dashboard` | every 30 s |
| `GET /api/evidence?days=30` | every 60 s |
| `GET /api/cameras` | every 15 s, while Settings is open |
| Camera | MJPEG `stream`, or a still `frame` re-fetched every 1 s |

- Polling pauses while the tab is hidden.
- A request that takes more than 4 s counts as a failure.
- After a failure it retries after 3, 5, 10, 20, then 30 s.

## Endpoints

JSON is UTF-8. Times are ISO 8601, local time. Errors reply `4xx` or `5xx` with
`{ "error": "…" }` in Thai; the page shows it in a toast.

### Detector

| Method & path | Body | Reply |
|---|---|---|
| `GET /api/status` | none | Status (below) |
| `GET /api/dashboard` | none | Dashboard (below) |
| `GET /api/evidence?days=30` | none | `{ items: [Evidence] }`, newest first |
| `GET /api/photo/<id>` | none | The image |
| `GET /api/stream` or `GET /api/frame` | none | MJPEG stream or one JPEG |
| `GET /api/plate-frame` | none | One still from the rear plate camera (`view`). `404` while that camera is off |
| `POST /api/command` | `{ name, value }` | New status |
| `POST /api/line` | `{ a: {x,y}, b: {x,y} }`, each 0–1 | `204`. Saved to the camera in use in `cameras.json` |
| `POST /api/place` | `{ place }` | `204`. Saved as that camera's `location` |

Status:

```json
{
  "ai": "running", "camera": "connected", "mode": "manual",
  "schedule": { "morning": ["06:00", "09:00"], "evening": ["15:30", "17:30"] },
  "retentionDays": 30, "photoCount": 1234, "photoMB": 431.9, "overlay": true,
  "source": "กล้องหน้าประตู",
  "cameraId": "cam-1a2b3c4d", "cameraName": "กล้อง 1", "place": "ประตูหน้าโรงเรียน",
  "line": { "a": { "x": 0.1, "y": 0.65 }, "b": { "x": 0.9, "y": 0.65 } },
  "stream": "/api/stream"
}
```

Field values:
- `plate` is added by the server: `{ enabled, frame, roi, window }` for the rear plate camera.
  While `enabled` is true, the live view shows that camera in its own card beside the main one.
- `cameraId`, `cameraName`, `place` and `line` are added by the server from the camera in use:
  the first enabled camera in `cameras.json`. `place` is its `location`, or its name when no
  location is set
- `ai`: `running`, `paused` or `stopped`
- `camera`: `connected`, `reconnecting` or `offline`
- `mode`: `manual` or `schedule`
- `retentionDays`: 0 means keep forever
- `stream`: use `"frame": "/api/frame"` instead when there is no MJPEG stream

Dashboard:

```json
{
  "updatedAt": "2026-11-25T13:05:00",
  "people": { "helmet": 5120, "noHelmet": 310 }, "vehicles": 4180, "photos": 1234,
  "daily":  [{ "date": "2026-11-25", "vehicles": 70, "helmet": 88, "noHelmet": 4 }],
  "hourly": [{ "hour": 7, "vehicles": 30, "helmet": 38, "noHelmet": 2 }],
  "today":  { "vehicles": 70, "riders": 92, "helmet": 88, "noHelmet": 4 }
}
```

- `daily` covers the last 60 days, oldest first.
- `hourly` covers today, 06:00 to 18:00.

Evidence:

```json
{ "id": "…", "time": "2026-11-25T07:12:31", "status": "noHelmet", "vehicleId": "V-0042",
  "plate": "1กข 2345", "riders": 2, "confidence": 0.78, "photo": "/api/photo/…" }
```

`confidence` is how sure the AI was about that result, from 0 to 1. The page shows it as a word
and the exact percent:
- **มั่นใจมาก** (very confident): 85% and up.
- **มั่นใจ** (confident): 65–84%, for example "มั่นใจ (78%)".
- **ไม่ค่อยแน่ใจ** (not very sure): below 65%, in orange, with "ควรตรวจด้วยตา" (check by eye) in
  the viewer.

Excel downloads get both columns. Leave `confidence` out and nothing is shown.

`status` is `noHelmet` or `helmet`. `plate` may be `null`.

Commands:

| name | value |
|---|---|
| `start` | none |
| `pause` | none |
| `mode` | `"manual"` or `"schedule"` |
| `schedule` | `{ "morning": ["06:00","09:00"] }`, one or both windows. End must be after start |
| `retention` | Days, 0 to 3650. 0 means keep forever |
| `overlay` | `true` or `false` |

### Cameras (Settings › กล้อง)

| Method & path | Body | Reply |
|---|---|---|
| `GET /api/cameras` | none | `{ items: [Camera] }` |
| `POST /api/cameras` | Camera fields | The new camera, `201` |
| `PUT /api/cameras/<id>` | Camera fields. Leave out `password` to keep the saved one | The camera |
| `DELETE /api/cameras/<id>` | none | `204` |
| `POST /api/cameras/test` | Camera fields, plus `id` to reuse a saved password | `{ ok, message? }` |

Camera fields:

```json
{ "name": "กล้อง 1", "location": "ประตูหน้าโรงเรียน", "ip": "192.168.1.64", "port": 554,
  "path": "/Streaming/Channels/101", "username": "admin", "password": "…", "enabled": true,
  "line": { "a": { "x": 0.1, "y": 0.65 }, "b": { "x": 0.9, "y": 0.65 } } }
```

Notes on the fields:
- `location` is optional, up to 60 characters. It is the label on the live view.
- `line` is optional. The live view sets it through `POST /api/line`. A `PUT` without `line`
  keeps the saved one.

What the server sends back:
- **Replies never contain `password`.** They carry `hasPassword` and `status` instead.
- **`status`** is `online`, `offline`, `connecting`, `disabled` or `unknown`. It comes from
  `RealSystem.camera_status()`, which is a TODO, so a real server reports `unknown` until the
  detector reports it.
- **The detector opens** `rtsp://username:password@ip:port/path` for every enabled camera.

The server checks every request:
- `ip` must be a valid IPv4 address or host name.
- `port` must be between 1 and 65535.
- No two cameras may share the same `ip` + `port` + `path`.
- Line breaks are rejected in every field.

## Still to do on the real computer

1. Fill in `RealSystem` in `server.py` against the detection program: status, counts, photos,
   frames, commands and camera status.
2. Make the detector read its cameras from `cameras.json` (or call into `CameraStore`) instead
   of the Streamlit settings, including each camera's counting `line`.
3. Allow port 8080 through the firewall. Optionally start `server.py` at boot.
