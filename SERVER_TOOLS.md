# Utilities: Server Tools

Open **Utilities → Server Tools**. Categorized view groups System monitoring
and Server diagnostics. **Show all tools** lists the six individual tools.
Favorites, recents and search are available.

## Setup

From the repository root, install the optional monitoring dependency and
restart the backend.

```bash
python3 -m pip install --target .local/server/python -r Backend/requirements-server-tools.txt
```

The backend and installation must use the same Python environment. Installing
into the backend virtual environment also works. Network ping requires the
system `ping` command. Systemd status and journal logs require `systemctl`,
`journalctl` and the appropriate read permissions.

## Tools

- **System monitor** samples CPU, RAM, swap, RKHS storage volume, disk I/O and
  network I/O every three seconds while open. Graph history is browser-local.
- **Process viewer** lists process names, PIDs, status, CPU and memory. It
  supports search and sorting. CPU readings need two samples. Command lines
  are omitted.
- **Disk analyzer** scans a configured root for large files and top-level
  folders. It skips symbolic links and stops after 50,000 entries or two
  seconds of scanning. Partial results are marked.
- **Network diagnostics** shows interface addresses and runs DNS, TCP and
  ping checks against configured targets.
- **Services and logs** shows the current RKHS backend, frontend reachability,
  configured systemd units and the last 64 KB of configured logs. Log refresh
  can be enabled in the viewer.
- **Health checks** send GET requests to configured URLs. Redirects are
  reported without following them. Optional checks run every 30 seconds
  while the page is visible.

## Configuration

Set environment variables when starting the backend, then restart it after
changes. Values are comma-separated. Use only trusted destinations and paths.

```bash
export RKHS_DISK_ROOTS="/absolute/path/to/RKHS/Backend/uploads"
export RKHS_NETWORK_TARGETS="127.0.0.1:5000,127.0.0.1:3000"
export RKHS_FRONTEND_URL="http://127.0.0.1:3000"
export RKHS_HEALTH_URLS="http://127.0.0.1:5000/api/utilities/documents/capabilities,http://127.0.0.1:3000"
export RKHS_SERVICE_UNITS="rkhs-backend.service,rkhs-frontend.service"
export RKHS_LOG_FILES="/absolute/path/to/backend.log,/absolute/path/to/frontend.log"
```

The default disk root is RKHS storage. Network and health checks default to
the local RKHS ports. Set a variable to an empty string to disable its list.
IPv6 network targets use bracket notation such as `[::1]:5000`.
Set `RKHS_FRONTEND_URL` to an empty string to disable the frontend check.

For tmux deployments, configure `RKHS_LOG_FILES` with existing log files
that your backend account can read. The viewer can read configured files and
systemd journals. It does not retrieve tmux pane history.

These endpoints expose operational information and logs. RKHS is intended for
trusted local networks. Restrict network access and log permissions, and
avoid configuring logs or URLs containing secrets. Service control and shell
commands are unavailable.

## Verification

```bash
python3 -m unittest discover -s Backend/tests -q
cd Frontend
node --experimental-strip-types tests/server-tools.test.mjs
```
