"""Persistent local chat rooms. Private room access requires a scoped bearer token."""
import hashlib
import base64
import json
import hmac
import os
import re
import secrets
import sqlite3
import threading
import time
import uuid
from collections import defaultdict, deque
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from flask import Blueprint, jsonify, request, send_file
try:
    from . import chat_speech
except ImportError:
    import chat_speech

from werkzeug.security import check_password_hash, generate_password_hash

MAX_FILE = 50 * 1024 * 1024
MAX_FILES = 5
MAX_BODY = 8000
SESSION_SECONDS = 90 * 86400
REACTIONS = ("👍", "❤️", "😂", "🎉", "👀")
PUBLIC = "public"


class ChatError(ValueError):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def _json():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise ChatError("Expected a JSON object.")
    return data


def _crypto_config(value):
    if not isinstance(value, dict) or value.get("version") != 1:
        raise ChatError("Invalid encryption configuration.")
    try:
        salt = base64.b64decode(value["salt"], validate=True)
        envelope = base64.b64decode(value["envelope"], validate=True)
    except (KeyError, ValueError, TypeError) as exc:
        raise ChatError("Invalid encryption configuration.") from exc
    if len(salt) != 16 or not 28 <= len(envelope) <= 32768:
        raise ChatError("Invalid encryption configuration.")
    return json.dumps({"version": 1, "salt": value["salt"], "envelope": value["envelope"]}, separators=(",", ":"))


def _encrypted_body(body):
    return isinstance(body, str) and len(body) <= 100000 and re.fullmatch(r"enc1:[a-f0-9]{32}:[A-Za-z0-9+/]+={0,2}", body) is not None


def _now():
    return datetime.now(timezone.utc).isoformat()


def _hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def _name(value):
    value = str(value or "").strip()
    if not 1 <= len(value) <= 32 or any(ord(c) < 32 for c in value):
        raise ChatError("Display names must contain 1 to 32 characters.")
    return value


def _filename(value):
    value = (value or "file").replace("\\", "/").split("/")[-1]
    value = "".join(c for c in value if ord(c) >= 32 and c != "\x7f").strip()
    return value[:180] or "file"


def _media_type(head, name):
    """Only serve recognized raster images and media inline. Everything else downloads."""
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if head.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if head.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "image/webp"
    if head[4:8] == b"ftyp" and Path(name).suffix.lower() in (".mp4", ".m4v", ".mov", ".m4a"):
        return "audio/mp4" if Path(name).suffix.lower() == ".m4a" else "video/mp4"
    if head.startswith(b"\x1aE\xdf\xa3") and Path(name).suffix.lower() == ".webm":
        return "video/webm"
    if head[:4] == b"RIFF" and head[8:12] == b"WAVE":
        return "audio/wav"
    if head.startswith(b"OggS") and Path(name).suffix.lower() in (".ogg", ".oga", ".ogv", ".opus"):
        return "video/ogg" if name.lower().endswith(".ogv") else "audio/ogg"
    if Path(name).suffix.lower() == ".mp3" and (head.startswith(b"ID3") or (len(head) >= 2 and head[0] == 255 and head[1] & 224 == 224)):
        return "audio/mpeg"
    return "application/octet-stream"


SCHEMA = """
CREATE TABLE IF NOT EXISTS identities (
 id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
 avatar_file TEXT, avatar_mime TEXT, avatar_version TEXT
);
CREATE TABLE IF NOT EXISTS rooms (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, password_hash TEXT NOT NULL,
 invite TEXT UNIQUE NOT NULL, created_at TEXT NOT NULL, owner_id TEXT NOT NULL REFERENCES identities(id), crypto_json TEXT,
 description TEXT NOT NULL DEFAULT '', avatar_file TEXT, avatar_mime TEXT, avatar_version TEXT,
 visibility TEXT NOT NULL DEFAULT 'private'
);
CREATE TABLE IF NOT EXISTS sessions (
 token_hash TEXT PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms(id), expires REAL NOT NULL,
 identity_id TEXT REFERENCES identities(id)
);
CREATE TABLE IF NOT EXISTS room_members (
 room_id TEXT NOT NULL REFERENCES rooms(id), identity_id TEXT NOT NULL REFERENCES identities(id),
 joined_at TEXT NOT NULL, PRIMARY KEY(room_id, identity_id)
);
CREATE TABLE IF NOT EXISTS messages (
 id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL, author_id TEXT NOT NULL REFERENCES identities(id),
 author_name TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL, edited_at TEXT,
 deleted INTEGER NOT NULL DEFAULT 0, reply_to INTEGER REFERENCES messages(id)
);
CREATE INDEX IF NOT EXISTS messages_room_id ON messages(room_id, id);
CREATE TABLE IF NOT EXISTS attachments (
 id TEXT PRIMARY KEY, message_id INTEGER NOT NULL REFERENCES messages(id), name TEXT NOT NULL,
 mime TEXT NOT NULL, size INTEGER NOT NULL, storage_name TEXT NOT NULL,
 kind TEXT, duration REAL, waveform TEXT
);
CREATE TABLE IF NOT EXISTS reactions (
 message_id INTEGER NOT NULL REFERENCES messages(id), identity_id TEXT NOT NULL REFERENCES identities(id),
 emoji TEXT NOT NULL, PRIMARY KEY(message_id, identity_id, emoji)
);
"""


def make_blueprint(data_dir=None):
    bp = Blueprint("chat", __name__, url_prefix="/api/chat")
    root = Path(data_dir or os.environ.get("RKHS_CHAT_DIR") or Path(__file__).resolve().parents[1] / ".local" / "chat")
    uploads = root / "files"
    initialized = False
    init_lock = threading.Lock()
    limits = defaultdict(deque)
    limit_lock = threading.Lock()

    @contextmanager
    def database():
        nonlocal initialized
        if not initialized:
            with init_lock:
                if not initialized:
                    root.mkdir(parents=True, exist_ok=True, mode=0o700)
                    uploads.mkdir(exist_ok=True, mode=0o700)
                    conn = sqlite3.connect(root / "chat.sqlite3", timeout=15)
                    try:
                        conn.execute("PRAGMA journal_mode=WAL")
                        conn.executescript(SCHEMA)
                        columns = {r[1] for r in conn.execute("PRAGMA table_info(identities)")}
                        for column in ("avatar_file", "avatar_mime", "avatar_version"):
                            if column not in columns:
                                conn.execute(f"ALTER TABLE identities ADD COLUMN {column} TEXT")
                        attachment_columns = {r[1] for r in conn.execute("PRAGMA table_info(attachments)")}
                        for column, sql_type in (("kind", "TEXT"), ("duration", "REAL"), ("waveform", "TEXT")):
                            if column not in attachment_columns:
                                conn.execute(f"ALTER TABLE attachments ADD COLUMN {column} {sql_type}")
                        if "crypto_json" not in {r[1] for r in conn.execute("PRAGMA table_info(rooms)")}:
                            conn.execute("ALTER TABLE rooms ADD COLUMN crypto_json TEXT")
                        room_columns = {r[1] for r in conn.execute("PRAGMA table_info(rooms)")}
                        for column, definition in (("description", "TEXT NOT NULL DEFAULT ''"), ("avatar_file", "TEXT"),
                                                   ("avatar_mime", "TEXT"), ("avatar_version", "TEXT"), ("visibility", "TEXT NOT NULL DEFAULT 'private'")):
                            if column not in room_columns:
                                conn.execute(f"ALTER TABLE rooms ADD COLUMN {column} {definition}")
                        if "identity_id" not in {r[1] for r in conn.execute("PRAGMA table_info(sessions)")}:
                            conn.execute("ALTER TABLE sessions ADD COLUMN identity_id TEXT REFERENCES identities(id)")
                        conn.execute("""INSERT OR IGNORE INTO room_members(room_id,identity_id,joined_at)
                                        SELECT id,owner_id,created_at FROM rooms""")
                        (root / "group-avatars").mkdir(exist_ok=True, mode=0o700)
                        (root / "avatars").mkdir(exist_ok=True, mode=0o700)
                        # Remove legacy tombstones and their reply previews.
                        conn.execute("UPDATE messages SET reply_to=NULL WHERE reply_to IN (SELECT id FROM messages WHERE deleted=1)")
                        conn.execute("DELETE FROM reactions WHERE message_id IN (SELECT id FROM messages WHERE deleted=1)")
                        conn.execute("DELETE FROM attachments WHERE message_id IN (SELECT id FROM messages WHERE deleted=1)")
                        conn.execute("DELETE FROM messages WHERE deleted=1")
                        conn.commit()
                        (root / "chat.sqlite3").chmod(0o600)
                    finally:
                        conn.close()
                    admin_token()
                    initialized = True
        conn = sqlite3.connect(root / "chat.sqlite3", timeout=15)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("PRAGMA secure_delete=ON")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def admin_token():
        configured = os.environ.get("RKHS_CHAT_ADMIN_TOKEN")
        if configured:
            return configured
        path = root / "admin-token"
        try:
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            return path.read_text().strip()
        with os.fdopen(fd, "w") as out:
            token = secrets.token_urlsafe(32)
            out.write(token + "\n")
        return token

    def rate(action, count, seconds=60):
        key = (action, request.remote_addr or "unknown")
        now = time.monotonic()
        with limit_lock:
            if len(limits) > 10000:
                for k in list(limits):
                    if not limits[k] or limits[k][-1] < now - 120:
                        del limits[k]
            q = limits[key]
            while q and q[0] <= now - seconds:
                q.popleft()
            if len(q) >= count:
                raise ChatError("Too many requests. Try again shortly.", 429)
            q.append(now)

    def identity(conn):
        token = request.headers.get("X-Chat-Identity", "")
        if not token or len(token) > 128:
            raise ChatError("Set up your chat identity first.", 401)
        row = conn.execute("SELECT * FROM identities WHERE token_hash=?", (_hash(token),)).fetchone()
        if not row:
            raise ChatError("Chat identity expired. Create a new identity.", 401)
        return row

    def room_info(row, viewer=None):
        return {"id": row["id"], "name": row["name"], "private": row["visibility"] == "private",
                "invite": row["invite"] if row["visibility"] == "private" else None,
                "owner": row["owner_id"] == viewer, "description": row["description"],
                "avatarVersion": row["avatar_version"],
                "crypto": json.loads(row["crypto_json"]) if row["crypto_json"] else None}

    def add_member(conn, room_id, user_id):
        conn.execute("INSERT OR IGNORE INTO room_members VALUES (?,?,?)", (room_id, user_id, _now()))

    def room_access(conn, room_id):
        if room_id == PUBLIC:
            return {"id": PUBLIC, "name": "Public chat", "private": False}
        token = request.headers.get("X-Chat-Token", "")
        if not token or len(token) > 128:
            raise ChatError("Private room access required.", 403)
        row = conn.execute("""SELECT r.*, s.identity_id AS session_user FROM rooms r JOIN sessions s ON s.room_id=r.id
                           WHERE r.id=? AND s.token_hash=? AND s.expires>?""",
                           (room_id, _hash(token), time.time())).fetchone()
        if not row:
            raise ChatError("Private room access expired or is invalid.", 403)
        viewer = viewer_id(conn)
        if viewer and row["session_user"] and viewer != row["session_user"]:
            raise ChatError("This room session belongs to another identity.", 403)
        # Bind pre-profile sessions the first time their authenticated owner uses them.
        if viewer and not row["session_user"]:
            conn.execute("UPDATE sessions SET identity_id=? WHERE token_hash=?", (viewer, _hash(token)))
        if viewer and not conn.execute("SELECT 1 FROM room_members WHERE room_id=? AND identity_id=?",
                                       (room_id, viewer)).fetchone():
            add_member(conn, room_id, viewer)
        return room_info(row, viewer)

    def session(conn, room_id, user_id):
        token = secrets.token_urlsafe(32)
        conn.execute("INSERT INTO sessions(token_hash,room_id,expires,identity_id) VALUES (?,?,?,?)",
                     (_hash(token), room_id, time.time() + SESSION_SECONDS, user_id))
        add_member(conn, room_id, user_id)
        return token

    def serialize(conn, row, viewer=None):
        attachments = [dict(a) for a in conn.execute(
            "SELECT id,name,mime,size,kind,duration,waveform FROM attachments WHERE message_id=? ORDER BY rowid", (row["id"],))]
        for attachment in attachments:
            attachment["waveform"] = json.loads(attachment["waveform"]) if attachment["waveform"] else None
        reactions = []
        for r in conn.execute("""SELECT emoji, COUNT(*) AS count,
                                MAX(CASE WHEN identity_id=? THEN 1 ELSE 0 END) AS mine
                                FROM reactions WHERE message_id=? GROUP BY emoji""", (viewer, row["id"])):
            reactions.append({"emoji": r["emoji"], "count": r["count"], "mine": bool(r["mine"])})
        reply = None
        if row["reply_to"]:
            parent = conn.execute("SELECT id,author_name,body,deleted FROM messages WHERE id=? AND room_id=?",
                                  (row["reply_to"], row["room_id"])).fetchone()
            if parent:
                reply = {"id": parent["id"], "author": parent["author_name"],
                         "body": "Message deleted" if parent["deleted"] else parent["body"][:160]}
        author = conn.execute("SELECT id,avatar_version FROM identities WHERE id=?", (row["author_id"],)).fetchone()
        avatar = f"/api/chat/profiles/{author['id']}/avatar?v={author['avatar_version']}" if author and author["avatar_version"] else None
        return {"id": row["id"], "author": row["author_name"], "avatar": avatar, "body": row["body"],
                "mine": row["author_id"] == viewer, "createdAt": row["created_at"],
                "editedAt": row["edited_at"], "deleted": bool(row["deleted"]),
                "attachments": attachments, "reactions": reactions, "reply": reply}

    def viewer_id(conn):
        try:
            return identity(conn)["id"]
        except ChatError:
            return None

    @bp.errorhandler(ChatError)
    def handle_error(error):
        return jsonify(error=str(error)), error.status

    @bp.after_request
    def response_headers(response):
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Content-Security-Policy"] = "default-src 'none'; sandbox"
        return response

    @bp.post("/identity")
    def create_identity():
        rate("identity", 40)
        name = _name(_json().get("name"))
        token, ident = secrets.token_urlsafe(32), uuid.uuid4().hex
        with database() as conn:
            conn.execute("INSERT INTO identities(id,token_hash,name) VALUES (?,?,?)", (ident, _hash(token), name))
        return jsonify(token=token, name=name), 201

    @bp.errorhandler(chat_speech.SpeechError)
    def speech_error(error):
        return jsonify(error=str(error)), error.status

    @bp.get("/speech/capabilities")
    def speech_capabilities():
        return jsonify(chat_speech.capabilities())

    @bp.post("/speech/transcribe")
    def speech_transcribe():
        rate("speech-transcribe", 30)
        with database() as conn:
            identity(conn)
        if request.content_length and request.content_length > chat_speech.MAX_BYTES + 1024 * 1024:
            raise ChatError("Audio must be at most 20 MB.", 413)
        file = request.files.get("file")
        if not file:
            raise ChatError("Choose an audio file.")
        data = file.stream.read(chat_speech.MAX_BYTES + 1)
        return jsonify(chat_speech.transcribe(data, request.form.get("language")))

    @bp.post("/speech/streams")
    def speech_open():
        rate("speech-open", 20)
        with database() as conn:
            user = identity(conn)
        return jsonify(chat_speech.stream_open(user["id"], _json().get("language"))), 201

    @bp.post("/speech/streams/<sid>/<action>")
    def speech_stream(sid, action):
        if action not in ("push", "finish", "close"):
            raise ChatError("Unknown speech action.")
        with database() as conn:
            user = identity(conn)
        data = _json()
        return jsonify(chat_speech.stream_action(user["id"], sid, action, data.get("samples")))

    @bp.get("/identity")
    def get_identity():
        with database() as conn:
            user = identity(conn)
            avatar = f"/api/chat/profiles/{user['id']}/avatar?v={user['avatar_version']}" if user["avatar_version"] else None
            return jsonify(name=user["name"], avatar=avatar)

    @bp.post("/identity/avatar")
    def upload_avatar():
        if request.content_length and request.content_length > 3 * 1024 * 1024:
            raise ChatError("Profile images must be at most 2 MB.", 413)
        file = request.files.get("file")
        if not file:
            raise ChatError("Choose a profile image.")
        data = file.stream.read(2 * 1024 * 1024 + 1)
        if len(data) > 2 * 1024 * 1024:
            raise ChatError("Profile images must be at most 2 MB.", 413)
        mime = _media_type(data[:32], "")
        if mime not in ("image/png", "image/jpeg", "image/webp", "image/gif"):
            raise ChatError("Use a PNG, JPEG, WebP or GIF image.")
        filename, version = uuid.uuid4().hex, uuid.uuid4().hex
        path = root / "avatars" / filename
        with database() as conn:
            user = identity(conn)
            old = user["avatar_file"]
            try:
                path.write_bytes(data)
                conn.execute("UPDATE identities SET avatar_file=?,avatar_mime=?,avatar_version=? WHERE id=?",
                             (filename, mime, version, user["id"]))
                conn.commit()
            except Exception:
                path.unlink(missing_ok=True)
                raise
            if old:
                (root / "avatars" / old).unlink(missing_ok=True)
            return jsonify(avatar=f"/api/chat/profiles/{user['id']}/avatar?v={version}")

    @bp.delete("/identity/avatar")
    def delete_avatar():
        with database() as conn:
            user = identity(conn)
            conn.execute("UPDATE identities SET avatar_file=NULL,avatar_mime=NULL,avatar_version=NULL WHERE id=?", (user["id"],))
            conn.commit()
            if user["avatar_file"]:
                (root / "avatars" / user["avatar_file"]).unlink(missing_ok=True)
        return jsonify(avatar=None)

    @bp.get("/profiles/<profile_id>/avatar")
    def profile_avatar(profile_id):
        with database() as conn:
            row = conn.execute("SELECT avatar_file,avatar_mime FROM identities WHERE id=?", (profile_id,)).fetchone()
            if not row or not row["avatar_file"]:
                raise ChatError("Profile image not found.", 404)
            return send_file(root / "avatars" / row["avatar_file"], mimetype=row["avatar_mime"])

    @bp.put("/identity")
    def update_identity():
        name = _name(_json().get("name"))
        with database() as conn:
            user = identity(conn)
            conn.execute("UPDATE identities SET name=? WHERE id=?", (name, user["id"]))
        return jsonify(name=name)

    @bp.get("/rooms/<room_id>")
    def get_room(room_id):
        with database() as conn:
            return jsonify(room_access(conn, room_id))

    @bp.post("/groups")
    def create_group():
        rate("create-group", 10)
        data = _json()
        name = str(data.get("name", "")).strip()
        password = data.get("password", "")
        visibility = data.get("visibility", "private")
        if visibility not in ("private", "public"):
            raise ChatError("Choose a public or private group.")
        if not 1 <= len(name) <= 64 or any(ord(c) < 32 for c in name):
            raise ChatError("Group names must contain 1 to 64 characters.")
        if visibility == "private" and (not isinstance(password, str) or not 8 <= len(password) <= 128):
            raise ChatError("Use a group password of 8 to 128 characters.")
        if visibility == "public" and data.get("crypto"):
            raise ChatError("Public groups cannot use private room encryption.")
        crypto = _crypto_config(data["crypto"]) if data.get("crypto") else None
        room_id, invite = uuid.uuid4().hex, secrets.token_urlsafe(24)
        password_hash = generate_password_hash(password) if visibility == "private" else ""
        with database() as conn:
            user = identity(conn)
            conn.execute("INSERT INTO rooms(id,name,password_hash,invite,created_at,owner_id,crypto_json,visibility) VALUES (?,?,?,?,?,?,?,?)",
                         (room_id, name, password_hash, invite, _now(), user["id"], crypto, visibility))
            token = session(conn, room_id, user["id"])
            room = conn.execute("SELECT * FROM rooms WHERE id=?", (room_id,)).fetchone()
            info = room_info(room, user["id"])
        return jsonify(room=info, token=token), 201

    @bp.get("/groups/public")
    def list_public_groups():
        with database() as conn:
            viewer = viewer_id(conn)
            rows = conn.execute("SELECT * FROM rooms WHERE visibility='public' ORDER BY created_at DESC LIMIT 200").fetchall()
            return jsonify(rooms=[room_info(row, viewer) for row in rows])

    @bp.post("/groups/join-public")
    def join_public_group():
        rate("join-public-group", 60)
        room_id = _json().get("id")
        if not isinstance(room_id, str) or not re.fullmatch(r"[a-f0-9]{32}", room_id):
            raise ChatError("Invalid public group.")
        with database() as conn:
            user = identity(conn)
            room = conn.execute("SELECT * FROM rooms WHERE id=? AND visibility='public'", (room_id,)).fetchone()
            if not room:
                raise ChatError("Public group not found.", 404)
            token = session(conn, room_id, user["id"])
            return jsonify(room=room_info(room, user["id"]), token=token)

    @bp.post("/groups/challenge")
    def group_challenge():
        rate("group-challenge", 60)
        invite = _json().get("invite")
        if not isinstance(invite, str) or len(invite) > 128:
            raise ChatError("Invalid invite.", 403)
        with database() as conn:
            row = conn.execute("SELECT crypto_json FROM rooms WHERE invite=? AND visibility='private'", (invite.strip(),)).fetchone()
            if not row:
                raise ChatError("Invalid invite or password.", 403)
            config = json.loads(row["crypto_json"]) if row["crypto_json"] else None
            return jsonify(encrypted=bool(config), salt=config["salt"] if config else None)

    @bp.post("/groups/join")
    def join_group():
        rate("join-group", 15)
        data = _json()
        invite, password = data.get("invite", ""), data.get("password", "")
        if not isinstance(invite, str) or len(invite) > 128 or not isinstance(password, str) or len(password) > 128:
            raise ChatError("Invalid invite or password.", 403)
        with database() as conn:
            user = identity(conn)
            room = conn.execute("SELECT * FROM rooms WHERE invite=? AND visibility='private'", (invite.strip(),)).fetchone()
            if not room or not check_password_hash(room["password_hash"], password):
                raise ChatError("Invalid invite or password.", 403)
            token = session(conn, room["id"], user["id"])
            info = room_info(room, user["id"])
        return jsonify(room=info, token=token)

    @bp.post("/rooms/<room_id>/password")
    def rotate_password(room_id):
        rate("rotate-password", 10)
        data = _json()
        password = data.get("password")
        if not isinstance(password, str) or not 8 <= len(password) <= 128:
            raise ChatError("Use a group password of 8 to 128 characters.")
        if room_id == PUBLIC:
            raise ChatError("The public room has no password.")
        with database() as conn:
            room_access(conn, room_id)
            user = identity(conn)
            room = conn.execute("SELECT * FROM rooms WHERE id=?", (room_id,)).fetchone()
            if room["visibility"] == "public":
                raise ChatError("Public groups do not have passwords.")
            if room["owner_id"] != user["id"]:
                raise ChatError("Only the group creator can change its password.", 403)
            crypto = _crypto_config(data.get("crypto")) if room["crypto_json"] or data.get("crypto") else None
            invite = secrets.token_urlsafe(24)
            conn.execute("UPDATE rooms SET password_hash=?, invite=?, crypto_json=? WHERE id=?",
                         (generate_password_hash(password), invite, crypto, room_id))
            conn.execute("DELETE FROM sessions WHERE room_id=? AND token_hash<>?",
                         (room_id, _hash(request.headers.get("X-Chat-Token", ""))))
            conn.execute("DELETE FROM room_members WHERE room_id=? AND identity_id<>?", (room_id, user["id"]))
            updated = conn.execute("SELECT * FROM rooms WHERE id=?", (room_id,)).fetchone()
            return jsonify(room=room_info(updated, user["id"]))

    def group_owner(conn, room_id):
        if room_id == PUBLIC:
            raise ChatError("The public room has no editable profile.")
        info = room_access(conn, room_id)
        user = identity(conn)
        if not info["owner"]:
            raise ChatError("Only the group creator can edit its profile.", 403)
        return user

    @bp.patch("/rooms/<room_id>/profile")
    def update_group_profile(room_id):
        data = _json()
        name = data.get("name")
        description = data.get("description", "")
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 64 or any(ord(c) < 32 for c in name):
            raise ChatError("Group names must contain 1 to 64 characters.")
        if not isinstance(description, str) or len(description) > 500 or any(ord(c) < 32 and c not in "\n\t" for c in description):
            raise ChatError("Descriptions must be at most 500 characters.")
        with database() as conn:
            group_owner(conn, room_id)
            conn.execute("UPDATE rooms SET name=?,description=? WHERE id=?", (name.strip(), description.strip(), room_id))
            row = conn.execute("SELECT * FROM rooms WHERE id=?", (room_id,)).fetchone()
            return jsonify(room=room_info(row, viewer_id(conn)))

    @bp.post("/rooms/<room_id>/avatar")
    def upload_group_avatar(room_id):
        if request.content_length and request.content_length > 3 * 1024 * 1024:
            raise ChatError("Group images must be at most 2 MB.", 413)
        file = request.files.get("file")
        if not file:
            raise ChatError("Choose a group image.")
        data = file.stream.read(2 * 1024 * 1024 + 1)
        if len(data) > 2 * 1024 * 1024:
            raise ChatError("Group images must be at most 2 MB.", 413)
        mime = _media_type(data[:32], "")
        if mime not in ("image/png", "image/jpeg", "image/webp", "image/gif"):
            raise ChatError("Use a PNG, JPEG, WebP or GIF image.")
        filename, version = uuid.uuid4().hex, uuid.uuid4().hex
        path = root / "group-avatars" / filename
        with database() as conn:
            group_owner(conn, room_id)
            old = conn.execute("SELECT avatar_file FROM rooms WHERE id=?", (room_id,)).fetchone()[0]
            try:
                path.write_bytes(data)
                conn.execute("UPDATE rooms SET avatar_file=?,avatar_mime=?,avatar_version=? WHERE id=?",
                             (filename, mime, version, room_id))
                conn.commit()
            except Exception:
                path.unlink(missing_ok=True)
                raise
            if old:
                (root / "group-avatars" / old).unlink(missing_ok=True)
        return jsonify(avatarVersion=version)

    @bp.delete("/rooms/<room_id>/avatar")
    def delete_group_avatar(room_id):
        with database() as conn:
            group_owner(conn, room_id)
            old = conn.execute("SELECT avatar_file FROM rooms WHERE id=?", (room_id,)).fetchone()[0]
            conn.execute("UPDATE rooms SET avatar_file=NULL,avatar_mime=NULL,avatar_version=NULL WHERE id=?", (room_id,))
            conn.commit()
            if old:
                (root / "group-avatars" / old).unlink(missing_ok=True)
        return jsonify(avatarVersion=None)

    @bp.get("/rooms/<room_id>/avatar")
    def group_avatar(room_id):
        if room_id == PUBLIC:
            raise ChatError("Group image not found.", 404)
        with database() as conn:
            row = conn.execute("SELECT avatar_file,avatar_mime,visibility FROM rooms WHERE id=?", (room_id,)).fetchone()
            if not row:
                raise ChatError("Group image not found.", 404)
            if row["visibility"] != "public":
                room_access(conn, room_id)
            if not row["avatar_file"]:
                raise ChatError("Group image not found.", 404)
            return send_file(root / "group-avatars" / row["avatar_file"], mimetype=row["avatar_mime"])

    @bp.get("/rooms/<room_id>/members")
    def group_members(room_id):
        if room_id == PUBLIC:
            raise ChatError("The public room has no member list.")
        with database() as conn:
            info = room_access(conn, room_id)
            owner = conn.execute("SELECT owner_id FROM rooms WHERE id=?", (room_id,)).fetchone()[0]
            rows = conn.execute("""SELECT i.id,i.name,i.avatar_version,m.joined_at FROM room_members m
                                   JOIN identities i ON i.id=m.identity_id WHERE m.room_id=? ORDER BY m.joined_at""",
                                (room_id,)).fetchall()
            return jsonify(members=[{"id": r["id"], "name": r["name"], "owner": r["id"] == owner,
                "avatar": f"/api/chat/profiles/{r['id']}/avatar?v={r['avatar_version']}" if r["avatar_version"] else None}
                for r in rows], owner=info["owner"])

    @bp.post("/rooms/<room_id>/leave")
    def leave_room(room_id):
        if room_id == PUBLIC:
            raise ChatError("The public room cannot be left.")
        with database() as conn:
            room_access(conn, room_id)
            token_hash = _hash(request.headers.get("X-Chat-Token", ""))
            row = conn.execute("SELECT identity_id FROM sessions WHERE token_hash=?", (token_hash,)).fetchone()
            conn.execute("DELETE FROM sessions WHERE room_id=? AND token_hash=?", (room_id, token_hash))
            if row and row["identity_id"] and not conn.execute(
                    "SELECT 1 FROM sessions WHERE room_id=? AND identity_id=? AND expires>? LIMIT 1",
                    (room_id, row["identity_id"], time.time())).fetchone():
                conn.execute("DELETE FROM room_members WHERE room_id=? AND identity_id=?", (room_id, row["identity_id"]))
        return jsonify(ok=True)

    @bp.get("/rooms/<room_id>/messages")
    def messages(room_id):
        with database() as conn:
            room_access(conn, room_id)
            viewer = viewer_id(conn)
            try:
                after = int(request.args["after"]) if "after" in request.args else None
                before = int(request.args["before"]) if "before" in request.args else None
            except ValueError as exc:
                raise ChatError("Invalid message cursor.") from exc
            if any(v is not None and not 0 <= v <= 9223372036854775807 for v in (after, before)):
                raise ChatError("Invalid message cursor.")
            query = request.args.get("q", "").strip()[:100]
            where, args = ["room_id=?"], [room_id]
            if after is not None:
                where.append("id>?"); args.append(after)
            if before is not None:
                where.append("id<?"); args.append(before)
            if query and room_id != PUBLIC and conn.execute("SELECT crypto_json FROM rooms WHERE id=?", (room_id,)).fetchone()[0]:
                raise ChatError("Search encrypted messages on the client.")
            if query:
                where.append("deleted=0 AND instr(lower(body), lower(?))>0"); args.append(query)
            order = "ASC" if after is not None else "DESC"
            rows = conn.execute(f"SELECT * FROM messages WHERE {' AND '.join(where)} ORDER BY id {order} LIMIT 101", args).fetchall()
            more = len(rows) > 100
            rows = rows[:100]
            if order == "DESC":
                rows.reverse()
            known = request.args.get("known", "")
            try:
                ids = {int(v) for v in known.split(",") if v} if known else set()
            except ValueError as exc:
                raise ChatError("Invalid message IDs.") from exc
            if len(ids) > 500 or any(not 0 < v <= 9223372036854775807 for v in ids):
                raise ChatError("Invalid message IDs.")
            present = set()
            if ids:
                placeholders = ",".join("?" for _ in ids)
                present = {r[0] for r in conn.execute(
                    f"SELECT id FROM messages WHERE room_id=? AND id IN ({placeholders})", [room_id, *ids])}
            return jsonify(messages=[serialize(conn, r, viewer) for r in rows], more=more, removed=sorted(ids - present))

    @bp.post("/rooms/<room_id>/messages")
    def send_message(room_id):
        rate("send", 120)
        if request.content_length and request.content_length > MAX_FILE + 1024 * 1024:
            raise ChatError("Attachments must total 50 MB or less.", 413)
        body = request.form.get("body", "").strip()
        if len(body) > 100000:
            raise ChatError("Message is too long.")
        files = [f for f in request.files.getlist("files") if f.filename]
        try:
            voice = json.loads(request.form.get("voice", "{}"))
        except (ValueError, TypeError) as exc:
            raise ChatError("Invalid voice metadata.") from exc
        if not isinstance(voice, dict):
            raise ChatError("Invalid voice metadata.")
        if len(files) > MAX_FILES or (not body and not files):
            raise ChatError("Write a message or attach up to five files.")
        saved, total = [], 0
        try:
            with database() as conn:
                room = room_access(conn, room_id)
                if room.get("crypto") and not _encrypted_body(body):
                    raise ChatError("Encrypted rooms require an encrypted message.")
                if not room.get("crypto") and len(body) > MAX_BODY:
                    raise ChatError("Messages are limited to 8000 characters.")
                user = identity(conn)
                reply = request.form.get("replyTo") or None
                if reply:
                    try:
                        reply = int(reply)
                    except ValueError as exc:
                        raise ChatError("Invalid reply.") from exc
                    if not conn.execute("SELECT 1 FROM messages WHERE id=? AND room_id=? AND deleted=0", (reply, room_id)).fetchone():
                        raise ChatError("The message being replied to was not found.")
                cursor = conn.execute("""INSERT INTO messages(room_id,author_id,author_name,body,created_at,reply_to)
                                        VALUES (?,?,?,?,?,?)""", (room_id, user["id"], user["name"], body, _now(), reply))
                mid = cursor.lastrowid
                for index, file in enumerate(files):
                    name, file_id, storage = _filename(file.filename), uuid.uuid4().hex, uuid.uuid4().hex
                    path = uploads / storage
                    size, head = 0, b""
                    saved.append(path)
                    with path.open("xb") as out:
                        while chunk := file.stream.read(64 * 1024):
                            if len(head) < 32:
                                head += chunk[:32-len(head)]
                            size += len(chunk); total += len(chunk)
                            if total > MAX_FILE:
                                raise ChatError("Attachments must total 50 MB or less.", 413)
                            out.write(chunk)
                    mime = "application/octet-stream" if room.get("crypto") else _media_type(head, name)
                    if room.get("crypto") and name != "encrypted.bin":
                        raise ChatError("Encrypted rooms require encrypted attachments.")
                    kind, duration, waveform = None, None, None
                    meta = voice.get(str(index)) if not room.get("crypto") else None
                    if meta:
                        if not isinstance(meta, dict) or not isinstance(meta.get("duration"), (int, float)) or not 0 < meta["duration"] <= 120:
                            raise ChatError("Invalid voice message duration.")
                        peaks = meta.get("waveform", [])
                        if not isinstance(peaks, list) or len(peaks) > 100 or any(not isinstance(v, (float, int)) or not 0 <= v <= 1 for v in peaks):
                            raise ChatError("Invalid voice waveform.")
                        if mime == "video/webm":
                            mime = "audio/webm"
                        if mime not in ("audio/webm", "audio/ogg", "audio/mp4", "audio/wav", "audio/mpeg"):
                            raise ChatError("Unsupported voice recording.")
                        kind, duration, waveform = "voice", meta["duration"], json.dumps(peaks)
                    conn.execute("INSERT INTO attachments(id,message_id,name,mime,size,storage_name,kind,duration,waveform) VALUES (?,?,?,?,?,?,?,?,?)",
                                 (file_id, mid, name, mime, size, storage, kind, duration, waveform))
                row = conn.execute("SELECT * FROM messages WHERE id=?", (mid,)).fetchone()
                result = serialize(conn, row, user["id"])
            return jsonify(message=result), 201
        except Exception:
            for path in saved:
                path.unlink(missing_ok=True)
            raise

    @bp.patch("/rooms/<room_id>/messages/<int:mid>")
    def edit_message(room_id, mid):
        body = _json().get("body", "")
        if not isinstance(body, str) or len(body.strip()) > 100000:
            raise ChatError("Message text must be at most 8000 characters.")
        body = body.strip()
        with database() as conn:
            room = room_access(conn, room_id)
            if room.get("crypto") and not _encrypted_body(body):
                raise ChatError("Encrypted rooms require an encrypted message.")
            if not room.get("crypto") and len(body) > MAX_BODY:
                raise ChatError("Messages are limited to 8000 characters.")
            user = identity(conn)
            row = conn.execute("SELECT * FROM messages WHERE id=? AND room_id=? AND deleted=0", (mid, room_id)).fetchone()
            if not row or row["author_id"] != user["id"]:
                raise ChatError("You can only edit your own messages.", 403)
            if room.get("crypto") and not row["body"].startswith("enc1:"):
                raise ChatError("Legacy messages cannot be edited in an encrypted room.")
            if not body and not conn.execute("SELECT 1 FROM attachments WHERE message_id=?", (mid,)).fetchone():
                raise ChatError("A message needs text or an attachment.")
            conn.execute("UPDATE messages SET body=?,edited_at=? WHERE id=?", (body, _now(), mid))
            row = conn.execute("SELECT * FROM messages WHERE id=?", (mid,)).fetchone()
            return jsonify(message=serialize(conn, row, user["id"]))

    def erase_messages(conn, room_id, mid=None):
        condition = "room_id=?" + (" AND id=?" if mid is not None else "")
        args = (room_id, mid) if mid is not None else (room_id,)
        subquery = f"SELECT id FROM messages WHERE {condition}"
        paths = [uploads / r[0] for r in conn.execute(
            f"SELECT storage_name FROM attachments WHERE message_id IN ({subquery})", args)]
        conn.execute(f"UPDATE messages SET reply_to=NULL WHERE reply_to IN ({subquery})", args)
        conn.execute(f"DELETE FROM reactions WHERE message_id IN ({subquery})", args)
        conn.execute(f"DELETE FROM attachments WHERE message_id IN ({subquery})", args)
        conn.execute(f"DELETE FROM messages WHERE {condition}", args)
        return paths

    @bp.delete("/rooms/<room_id>/messages/<int:mid>")
    def delete_message(room_id, mid):
        with database() as conn:
            room_access(conn, room_id)
            user = identity(conn)
            row = conn.execute("SELECT author_id FROM messages WHERE id=? AND room_id=?", (mid, room_id)).fetchone()
            if not row or row["author_id"] != user["id"]:
                raise ChatError("You can only delete your own messages.", 403)
            paths = erase_messages(conn, room_id, mid)
        for path in paths:
            path.unlink(missing_ok=True)
        return jsonify(deletedId=mid)

    @bp.delete("/rooms/<room_id>/history")
    def clear_history(room_id):
        rate("clear-history", 10)
        with database() as conn:
            room = room_access(conn, room_id)
            if room_id == PUBLIC:
                supplied = request.headers.get("X-Chat-Admin", "")
                if not hmac.compare_digest(supplied.encode(), admin_token().encode()):
                    raise ChatError("A valid server chat admin token is required.", 403)
            elif not room.get("owner"):
                raise ChatError("Only the group creator can clear group history.", 403)
            paths = erase_messages(conn, room_id)
        for path in paths:
            path.unlink(missing_ok=True)
        return jsonify(ok=True)

    @bp.post("/rooms/<room_id>/messages/<int:mid>/reaction")
    def react(room_id, mid):
        rate("reaction", 240)
        emoji = _json().get("emoji")
        if emoji not in REACTIONS:
            raise ChatError("Unsupported reaction.")
        with database() as conn:
            room_access(conn, room_id)
            user = identity(conn)
            row = conn.execute("SELECT * FROM messages WHERE id=? AND room_id=? AND deleted=0", (mid, room_id)).fetchone()
            if not row:
                raise ChatError("Message not found.", 404)
            existing = conn.execute("SELECT 1 FROM reactions WHERE message_id=? AND identity_id=? AND emoji=?",
                                    (mid, user["id"], emoji)).fetchone()
            if existing:
                conn.execute("DELETE FROM reactions WHERE message_id=? AND identity_id=? AND emoji=?", (mid, user["id"], emoji))
            else:
                conn.execute("INSERT INTO reactions VALUES (?,?,?)", (mid, user["id"], emoji))
            return jsonify(message=serialize(conn, row, user["id"]))

    @bp.get("/rooms/<room_id>/files/<file_id>")
    def get_file(room_id, file_id):
        with database() as conn:
            room_access(conn, room_id)
            row = conn.execute("""SELECT a.* FROM attachments a JOIN messages m ON m.id=a.message_id
                                WHERE a.id=? AND m.room_id=? AND m.deleted=0""", (file_id, room_id)).fetchone()
            if not row:
                raise ChatError("File not found.", 404)
            path = uploads / row["storage_name"]
            if not path.is_file():
                raise ChatError("File not found.", 404)
            inline = request.args.get("inline") == "1" and row["mime"] != "application/octet-stream"
            return send_file(path, mimetype=row["mime"] if inline else "application/octet-stream",
                             as_attachment=not inline, download_name=row["name"], conditional=True)

    return bp
