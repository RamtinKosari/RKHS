"""Install the pinned official draw.io static editor under .local/drawio."""
import argparse
import hashlib
import shutil
import subprocess
import tarfile
import tempfile
from pathlib import Path

VERSION = "v33.0.9"
SHA256 = "aeb17413f8f0d3e6177ef52b3be6d46d98a9b5f8f74ffcdf4e4b54ec06360732"
ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / ".local/drawio"


def configure_site(site):
    config = site / "js/PreConfig.js"
    with config.open("a", encoding="utf-8") as out:
        out.write("""
/* RKHS local editor configuration */
window.DRAWIO_BASE_URL = window.location.origin + window.location.pathname.substring(0, window.location.pathname.lastIndexOf('/'));
window.DRAWIO_SERVER_URL = window.DRAWIO_BASE_URL + '/';
window.DRAWIO_LIGHTBOX_URL = window.DRAWIO_BASE_URL;
window.EXPORT_URL = null;
""")


def install(archive):
    with archive.open("rb") as source:
        digest = hashlib.file_digest(source, "sha256").hexdigest()
    if digest != SHA256:
        raise SystemExit("Archive checksum does not match the pinned draw.io release")
    with tempfile.TemporaryDirectory(dir=DEST.parent) as temp:
        staging = Path(temp) / "site"
        staging.mkdir()
        with tarfile.open(archive, "r:gz") as tar:
            for member in tar:
                parts = Path(member.name).parts
                if len(parts) < 5 or parts[1:4] != ("src", "main", "webapp"):
                    continue
                relative = Path(*parts[4:])
                if relative.is_absolute() or ".." in relative.parts or not member.isfile():
                    continue
                dest = staging / relative
                dest.parent.mkdir(parents=True, exist_ok=True)
                with tar.extractfile(member) as src, dest.open("wb") as out:
                    shutil.copyfileobj(src, out)
            license_member = next(m for m in tar if len(Path(m.name).parts) == 2 and Path(m.name).name == "LICENSE")
            with tar.extractfile(license_member) as src, (staging / "LICENSE").open("wb") as out:
                shutil.copyfileobj(src, out)
        if not (staging / "index.html").is_file():
            raise SystemExit("Archive does not contain the editor")
        configure_site(staging)
        DEST.mkdir(parents=True, exist_ok=True)
        if (DEST / "site").exists():
            raise SystemExit("Editor already installed. Move the existing site before replacing it.")
        shutil.move(str(staging), DEST / "site")
        (DEST / "VERSION").write_text(VERSION + "\n")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--archive", type=Path)
    args = parser.parse_args()
    DEST.parent.mkdir(parents=True, exist_ok=True)
    if args.archive:
        install(args.archive)
    else:
        with tempfile.TemporaryDirectory() as temp:
            archive = Path(temp) / "drawio.tar.gz"
            with archive.open("wb") as out:
                subprocess.run(["gh", "api", f"repos/jgraph/drawio/tarball/{VERSION}"], stdout=out, check=True)
            install(archive)


if __name__ == "__main__":
    main()
