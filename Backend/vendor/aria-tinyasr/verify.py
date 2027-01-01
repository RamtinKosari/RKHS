"""Verify the bundled files against manifest.json."""
import hashlib
import json
from pathlib import Path

root = Path(__file__).resolve().parent
manifest = json.loads((root / "manifest.json").read_text())
for name, expected in manifest["files"].items():
    path = root / name
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    if h.hexdigest() != expected:
        raise SystemExit(f"Checksum mismatch: {name}")
print(f"Verified {len(manifest['files'])} files")
