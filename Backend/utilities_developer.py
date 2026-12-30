"""Developer utility endpoints. HTTP requests require an explicit origin allowlist."""
import base64
import hashlib
import http.client
import ipaddress
import os
import re
import socket
import ssl
import zlib
from urllib.parse import urlsplit

from flask import Blueprint, jsonify, request

MAX_BODY = 64 * 1024
MAX_RESPONSE = 512 * 1024
MAX_HASH = 40 * 1024 * 1024
METHODS = {"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"}
BLOCKED_HEADERS = {"host", "connection", "content-length", "transfer-encoding", "upgrade",
                   "proxy-authorization", "proxy-connection", "te", "trailer", "expect"}


def parse_target(value):
    if not isinstance(value, str) or len(value) > 4096 or re.search(r"[\x00-\x20\x7f]", value):
        raise ValueError("Enter a valid HTTP or HTTPS URL.")
    try:
        url = urlsplit(value)
        if url.scheme not in ("http", "https") or not url.hostname or url.username is not None or url.password is not None or url.fragment:
            raise ValueError()
        host = url.hostname.encode("idna").decode("ascii").lower()
        if "%" in host:
            raise ValueError()
        port = url.port if url.port is not None else (443 if url.scheme == "https" else 80)
        if not 1 <= port <= 65535:
            raise ValueError()
        display_host = "[" + host + "]" if ":" in host else host
        origin = url.scheme + "://" + display_host + (":" + str(port) if port != (443 if url.scheme == "https" else 80) else "")
        path = (url.path or "/") + ("?" + url.query if url.query else "")
        path.encode("ascii")
        return url.scheme, host, port, origin, path
    except (ValueError, UnicodeError) as exc:
        raise ValueError("Use an HTTP or HTTPS URL without credentials or fragments. Percent-encode non-ASCII paths.") from exc


def allowed_origins():
    origins = set()
    for entry in os.environ.get("RKHS_HTTP_ALLOWED_ORIGINS", "").split(","):
        entry = entry.strip()
        if not entry:
            continue
        try:
            _, _, _, origin, path = parse_target(entry)
            if path == "/":
                origins.add(origin)
        except ValueError:
            continue
    return origins


def resolve_addresses(host, port):
    results = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    addresses = list(dict.fromkeys(item[4][0] for item in results))
    if not addresses:
        raise ValueError("The destination could not be resolved.")
    for address in addresses:
        ip = ipaddress.ip_address(address)
        if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        # Explicitly allowed origins may resolve to LAN or loopback addresses.
        if ip.is_link_local or ip.is_multicast or ip.is_unspecified:
            raise ValueError("Link-local, multicast and unspecified addresses are blocked.")
    return addresses


class PinnedConnection(http.client.HTTPConnection):
    def __init__(self, host, port, address, secure):
        super().__init__(host, port, timeout=15)
        self.address, self.secure = address, secure

    def connect(self):
        sock = socket.create_connection((self.address, self.port), self.timeout)
        if self.secure:
            try:
                sock = ssl.create_default_context().wrap_socket(sock, server_hostname=self.host)
            except Exception:
                sock.close()
                raise
        self.sock = sock


def run_http(data):
    if not isinstance(data, dict):
        raise ValueError("Invalid request.")
    scheme, host, port, origin, path = parse_target(data.get("url"))
    if origin not in allowed_origins():
        raise PermissionError("This origin is not in RKHS_HTTP_ALLOWED_ORIGINS.")
    method = data.get("method", "GET")
    if not isinstance(method, str) or method not in METHODS:
        raise ValueError("Unsupported HTTP method.")
    body = data.get("body", "")
    if not isinstance(body, str) or len(body.encode("utf-8")) > MAX_BODY:
        raise ValueError("Request body must be text of at most 64 KB.")
    if body and method in ("GET", "HEAD"):
        raise ValueError("GET and HEAD requests cannot have a body.")
    raw_headers = data.get("headers", {})
    if not isinstance(raw_headers, dict) or len(raw_headers) > 30:
        raise ValueError("Use at most 30 request headers.")
    headers = {"Accept-Encoding": "identity"}
    for key, value in raw_headers.items():
        if (not isinstance(key, str) or not re.fullmatch(r"[!#$%&'*+.^_\x60|~0-9A-Za-z-]+", key)
                or key.lower() in BLOCKED_HEADERS or not isinstance(value, str)
                or len(value) > 4096 or re.search(r"[\x00-\x1f\x7f]", value)):
            raise ValueError("A request header is invalid or controlled by RKHS.")
        try:
            value.encode("latin-1")
        except UnicodeError as exc:
            raise ValueError("Header values must be Latin-1 compatible.") from exc
        headers[key] = value
    addresses = resolve_addresses(host, port)
    connection = PinnedConnection(host, port, addresses[0], scheme == "https")
    try:
        connection.request(method, path, body=body.encode("utf-8") if body else None, headers=headers)
        response = connection.getresponse()
        content = response.read(MAX_RESPONSE + 1)
        truncated = len(content) > MAX_RESPONSE
        content = content[:MAX_RESPONSE]
        content_type = response.getheader("Content-Type", "")
        binary = bool(content_type and not any(t in content_type.lower() for t in ("text/", "json", "xml", "javascript", "yaml", "form-urlencoded")))
        if binary:
            output = base64.b64encode(content).decode("ascii")
        else:
            output = content.decode("utf-8", errors="replace")
        return {"status": response.status, "reason": response.reason, "headers": response.getheaders(),
                "body": output, "base64": binary, "truncated": truncated}
    finally:
        connection.close()


def make_blueprint():
    bp = Blueprint("utilities_developer", __name__, url_prefix="/api/utilities/developer")

    @bp.get("/http-config")
    def http_config():
        return jsonify({"origins": sorted(allowed_origins())})

    @bp.post("/http")
    def http_request():
        try:
            if request.headers.get("Sec-Fetch-Site") not in (None, "same-origin", "none"):
                return jsonify({"error": "Cross-site browser requests are blocked."}), 403
            if request.content_length and request.content_length > 128 * 1024:
                return jsonify({"error": "Request is too large."}), 413
            return jsonify(run_http(request.get_json(silent=True)))
        except PermissionError as exc:
            return jsonify({"error": str(exc)}), 403
        except (ValueError, UnicodeError) as exc:
            return jsonify({"error": str(exc)}), 400
        except (OSError, http.client.HTTPException):
            return jsonify({"error": "Could not connect to the allowed destination."}), 502

    @bp.post("/hash")
    def hash_data():
        if request.content_length and request.content_length > MAX_HASH + 1024 * 1024:
            return jsonify({"error": "Hash input is limited to 40 MB."}), 413
        if request.files:
            data = request.files["file"].stream.read(MAX_HASH + 1)
        else:
            payload = request.get_json(silent=True) or {}
            if not isinstance(payload, dict) or not isinstance(payload.get("text"), str):
                return jsonify({"error": "Provide text or a file."}), 400
            data = payload["text"].encode("utf-8")
        if len(data) > MAX_HASH:
            return jsonify({"error": "Hash input is limited to 40 MB."}), 413
        hashes = {name: hashlib.new(name, data).hexdigest() for name in ("md5", "sha1", "sha256", "sha512")}
        hashes["crc32"] = format(zlib.crc32(data) & 0xffffffff, "08x")
        return jsonify({"hashes": hashes, "bytes": len(data)})

    return bp
