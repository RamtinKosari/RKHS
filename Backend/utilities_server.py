"""Read-only server diagnostics with administrator-configured targets and logs."""
import heapq
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
from urllib.parse import urlsplit

from flask import Blueprint, jsonify, request
if __package__:
    from .utilities_developer import PinnedConnection, parse_target, resolve_addresses
else:
    from utilities_developer import PinnedConnection, parse_target, resolve_addresses

_local = Path(__file__).resolve().parents[1] / ".local" / "server" / "python"
if _local.is_dir() and str(_local) not in sys.path:
    sys.path.append(str(_local))
try:
    import psutil
except ImportError:
    psutil = None

_process_lock = threading.Lock()
_previous_processes = {}
_previous_time = 0.0
SERVICE_RE = re.compile(r"[A-Za-z0-9_.@:-]+\.service")


def _entries(name, default=""):
    return [s.strip() for s in os.environ.get(name, default).split(",") if s.strip()]


def network_targets():
    targets = []
    for entry in _entries("RKHS_NETWORK_TARGETS", "127.0.0.1:5000,127.0.0.1:3000")[:20]:
        try:
            url = urlsplit("//" + entry)
            host, port = url.hostname, url.port
            if not host or not port or url.username or url.password or url.path or url.query or url.fragment:
                continue
            if len(host) > 253 or host.startswith("-") or not re.fullmatch(r"[A-Za-z0-9.:-]+", host):
                continue
            targets.append({"host": host, "port": port, "name": entry})
        except ValueError:
            continue
    return targets


def service_units():
    return [s for s in _entries("RKHS_SERVICE_UNITS", "rkhs-backend.service,rkhs-frontend.service")[:20]
            if SERVICE_RE.fullmatch(s) and not s.startswith("-")]


def log_files():
    return [os.path.abspath(p) for p in _entries("RKHS_LOG_FILES")[:20] if os.path.isabs(p)]


def disk_roots(upload_root):
    roots = _entries("RKHS_DISK_ROOTS", str(upload_root))
    return list(dict.fromkeys(os.path.realpath(p) for p in roots[:20] if os.path.isabs(p)))


def system_snapshot(upload_root):
    if psutil is None:
        raise RuntimeError("Install the Server Tools Python requirements to enable system monitoring.")
    cpu = psutil.cpu_percent(interval=0.1)
    memory, swap = psutil.virtual_memory(), psutil.swap_memory()
    disk = psutil.disk_usage(str(upload_root))
    io = psutil.disk_io_counters()
    net = psutil.net_io_counters()
    return {
        "time": time.time(), "cpu": cpu, "cores": psutil.cpu_count() or 1,
        "memory": {"total": memory.total, "used": memory.used, "available": memory.available, "percent": memory.percent},
        "swap": {"total": swap.total, "used": swap.used, "percent": swap.percent},
        "disk": {"total": disk.total, "used": disk.used, "free": disk.free, "percent": disk.percent},
        "diskIO": {"read": io.read_bytes, "write": io.write_bytes} if io else None,
        "networkIO": {"received": net.bytes_recv, "sent": net.bytes_sent} if net else None,
    }


def process_snapshot(query="", sort="cpu"):
    global _previous_processes, _previous_time
    if psutil is None:
        raise RuntimeError("Install the Server Tools Python requirements to enable process monitoring.")
    with _process_lock:
        now = time.monotonic()
        elapsed = now - _previous_time
        current, rows = {}, []
        for proc in psutil.process_iter(["pid", "name", "status", "create_time", "cpu_times", "memory_info"]):
            try:
                info = proc.info
                key = (info["pid"], info["create_time"])
                times = info["cpu_times"]
                total = times.user + times.system if times else 0
                current[key] = total
                prior = _previous_processes.get(key, total)
                cpu = max(0, (total - prior) / elapsed * 100) if elapsed > 0 else 0
                memory = info["memory_info"].rss if info["memory_info"] else 0
                rows.append({"pid": info["pid"], "name": (info["name"] or "Unknown")[:128],
                             "status": info["status"] or "unknown", "cpu": round(cpu, 1), "memory": memory})
            except (psutil.Error, OSError, KeyError):
                continue
        _previous_processes, _previous_time = current, now
    if query:
        rows = [r for r in rows if query.lower() in r["name"].lower() or query in str(r["pid"])]
    rows.sort(key=lambda r: r[sort] if sort in ("cpu", "memory", "pid") else r["cpu"], reverse=True)
    return {"items": rows[:500], "total": len(rows)}


def analyze_disk(root, max_entries=50000, seconds=2):
    started = time.monotonic()
    stack = [(root, None)]
    folders, largest = {}, []
    count = errors = total = 0
    partial = False
    while stack:
        if count >= max_entries or time.monotonic() - started > seconds:
            partial = True
            break
        folder, top = stack.pop()
        try:
            with os.scandir(folder) as entries:
                for entry in entries:
                    if count >= max_entries or time.monotonic() - started > seconds:
                        partial = True
                        break
                    count += 1
                    try:
                        if entry.is_symlink():
                            continue
                        branch = top or entry.name
                        if entry.is_dir(follow_symlinks=False):
                            if top is None:
                                folders.setdefault(branch, 0)
                            stack.append((entry.path, branch))
                        elif entry.is_file(follow_symlinks=False):
                            size = entry.stat(follow_symlinks=False).st_size
                            total += size
                            if top is not None:
                                folders[branch] = folders.get(branch, 0) + size
                            else:
                                folders["(files in root)"] = folders.get("(files in root)", 0) + size
                            item = (size, os.path.relpath(entry.path, root))
                            if len(largest) < 30:
                                heapq.heappush(largest, item)
                            elif item > largest[0]:
                                heapq.heapreplace(largest, item)
                    except OSError:
                        errors += 1
        except OSError:
            errors += 1
        if partial:
            break
    try:
        usage = shutil.disk_usage(root)
        capacity = {"total": usage.total, "used": usage.used, "free": usage.free}
    except OSError:
        capacity = None
    return {"bytes": total, "entries": count, "errors": errors, "partial": partial, "capacity": capacity,
            "folders": [{"name": n, "bytes": s} for n, s in sorted(folders.items(), key=lambda x: -x[1])[:30]],
            "files": [{"name": n, "bytes": s} for s, n in sorted(largest, reverse=True)]}


def check_network(target, mode):
    host, port = target["host"], target["port"]
    start = time.monotonic()
    if mode == "dns":
        addresses = list(dict.fromkeys(x[4][0] for x in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)))
        return {"addresses": addresses, "elapsedMs": round((time.monotonic() - start) * 1000, 1)}
    if mode == "tcp":
        with socket.create_connection((host, port), timeout=3):
            return {"connected": True, "elapsedMs": round((time.monotonic() - start) * 1000, 1)}
    if mode == "ping":
        binary = shutil.which("ping")
        if not binary:
            raise RuntimeError("The ping command is unavailable on this server.")
        proc = subprocess.run([binary, "-n", "-c", "1", "-W", "2", host], capture_output=True, text=True, timeout=4)
        return {"connected": proc.returncode == 0, "output": (proc.stdout + proc.stderr)[:2000],
                "elapsedMs": round((time.monotonic() - start) * 1000, 1)}
    raise ValueError("Choose DNS, TCP or ping.")


def health_urls():
    urls = []
    for url in _entries("RKHS_HEALTH_URLS", "http://127.0.0.1:5000/api/utilities/documents/capabilities,http://127.0.0.1:3000")[:8]:
        try:
            parse_target(url)
            urls.append(url)
        except ValueError:
            continue
    return urls


def check_health(url):
    start = time.monotonic()
    scheme, host, port, _, path = parse_target(url)
    addresses = resolve_addresses(host, port)
    connection = PinnedConnection(host, port, addresses[0], scheme == "https")
    connection.timeout = 3
    try:
        connection.request("GET", path, headers={"Accept-Encoding": "identity"})
        response = connection.getresponse()
        return {"url": url, "ok": 200 <= response.status < 300, "status": response.status,
                "elapsedMs": round((time.monotonic() - start) * 1000, 1)}
    finally:
        connection.close()


def run_command(args):
    return subprocess.run(args, capture_output=True, text=True, timeout=4, check=False)


def service_status(unit):
    if not shutil.which("systemctl"):
        return {"unit": unit, "available": False, "detail": "systemctl is unavailable."}
    try:
        proc = run_command(["systemctl", "show", unit, "--property=LoadState,ActiveState,SubState,MainPID", "--no-pager"])
        fields = dict(line.split("=", 1) for line in proc.stdout.splitlines() if "=" in line)
        return {"unit": unit, "available": proc.returncode == 0 and fields.get("LoadState") == "loaded",
                "active": fields.get("ActiveState", "unknown"), "sub": fields.get("SubState", "unknown"),
                "pid": fields.get("MainPID", "0")}
    except (OSError, subprocess.SubprocessError):
        return {"unit": unit, "available": False, "detail": "Could not query systemd."}


def rkhs_services():
    items = [{"unit": "RKHS backend", "available": True, "active": "running",
              "sub": "Current process", "pid": str(os.getpid())}]
    frontend = os.environ.get("RKHS_FRONTEND_URL", "http://127.0.0.1:3000").strip()
    if frontend:
        try:
            result = check_health(frontend)
            items.append({"unit": "RKHS frontend", "available": result["ok"],
                          "active": "reachable" if result["ok"] else "unhealthy",
                          "detail": "HTTP " + str(result["status"])})
        except Exception:
            items.append({"unit": "RKHS frontend", "available": False, "detail": "Could not reach the configured frontend."})
    return items + [service_status(u) for u in service_units()]


def read_log(key):
    units, files = service_units(), log_files()
    if key.startswith("journal:") and key[8:] in units:
        if not shutil.which("journalctl"):
            raise RuntimeError("journalctl is unavailable.")
        proc = run_command(["journalctl", "--no-pager", "-u", key[8:], "-n", "200", "-o", "short-iso"])
        if proc.returncode:
            raise RuntimeError("Could not read the journal with this account.")
        return proc.stdout[-65536:]
    if key.startswith("file:") and key[5:].isdigit() and int(key[5:]) < len(files):
        path = files[int(key[5:])]
        if not os.path.isfile(path):
            raise RuntimeError("The configured log file is unavailable.")
        with open(path, "rb") as stream:
            stream.seek(0, os.SEEK_END)
            stream.seek(max(0, stream.tell() - 65536))
            return stream.read(65536).decode("utf-8", errors="replace")
    raise ValueError("Choose a configured log source.")


def make_blueprint(upload_root):
    bp = Blueprint("utilities_server", __name__, url_prefix="/api/utilities/server")

    @bp.before_request
    def same_origin():
        site = request.headers.get("Sec-Fetch-Site")
        if site not in (None, "same-origin", "none") or (site is None and request.headers.get("Origin")):
            return jsonify({"error": "Cross-site browser requests are blocked."}), 403

    @bp.get("/config")
    def config():
        return jsonify({"monitoring": psutil is not None, "targets": network_targets(), "roots": disk_roots(upload_root()),
                        "units": service_units(), "logs": [{"key": "journal:" + u, "name": u} for u in service_units()] +
                        [{"key": "file:" + str(i), "name": p} for i, p in enumerate(log_files())],
                        "healthUrls": health_urls()})

    @bp.get("/system")
    def system():
        try:
            return jsonify(system_snapshot(upload_root()))
        except (RuntimeError, OSError, PermissionError) as exc:
            return jsonify({"error": str(exc)}), 503

    @bp.get("/processes")
    def processes():
        try:
            return jsonify(process_snapshot(request.args.get("query", "")[:100], request.args.get("sort", "cpu")))
        except RuntimeError as exc:
            return jsonify({"error": str(exc)}), 503

    @bp.get("/interfaces")
    def interfaces():
        if psutil is None:
            return jsonify({"error": "Install Server Tools requirements to view network interfaces."}), 503
        stats = psutil.net_if_stats()
        items = []
        for name, addresses in psutil.net_if_addrs().items():
            items.append({"name": name, "up": bool(stats.get(name) and stats[name].isup),
                          "addresses": [{"address": a.address, "netmask": a.netmask}
                                        for a in addresses if a.family in (socket.AF_INET, socket.AF_INET6)]})
        return jsonify({"items": items})

    @bp.get("/disk")
    def disk():
        try:
            index = int(request.args.get("root", "-1"))
            roots = disk_roots(upload_root())
            if not 0 <= index < len(roots):
                raise ValueError("Choose a configured disk root.")
            return jsonify(analyze_disk(roots[index]))
        except (ValueError, OSError) as exc:
            return jsonify({"error": str(exc)}), 400

    @bp.post("/network")
    def network():
        data = request.get_json(silent=True) or {}
        try:
            if not isinstance(data, dict):
                raise ValueError("Invalid request.")
            index = data.get("target")
            targets = network_targets()
            if type(index) is not int or not 0 <= index < len(targets):
                raise ValueError("Choose a configured network target.")
            return jsonify(check_network(targets[index], data.get("mode")))
        except (ValueError, RuntimeError, OSError, subprocess.SubprocessError) as exc:
            return jsonify({"error": str(exc)}), 400

    @bp.get("/services")
    def services():
        return jsonify({"items": rkhs_services()})

    @bp.get("/logs")
    def logs():
        try:
            return jsonify({"text": read_log(request.args.get("source", ""))})
        except (ValueError, RuntimeError, OSError, subprocess.SubprocessError) as exc:
            return jsonify({"error": str(exc)}), 400

    @bp.post("/health")
    def health():
        results = []
        for url in health_urls():
            try:
                results.append(check_health(url))
            except Exception as exc:
                results.append({"url": url, "ok": False, "error": str(exc)[:200]})
        return jsonify({"items": results})

    return bp
