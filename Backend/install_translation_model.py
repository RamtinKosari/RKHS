"""Install a trusted Argos model archive, or explicitly download a language pair."""
import argparse
import json
import shutil
import stat
import tempfile
import zipfile
from pathlib import Path


def install_archive(archive_path, destination):
    destination = Path(destination)
    destination.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(archive_path) as archive:
        entries = archive.infolist()
        roots = set()
        for entry in entries:
            path = Path(entry.filename)
            if (path.is_absolute() or ".." in path.parts or "\\" in entry.filename
                    or not path.parts or stat.S_ISLNK(entry.external_attr >> 16)):
                raise ValueError("Unsafe model archive")
            roots.add(path.parts[0])
        if len(roots) != 1:
            raise ValueError("Expected one model directory")
        root = roots.pop()
        names = {entry.filename for entry in entries}
        if (f"{root}/metadata.json" not in names or f"{root}/model/model.bin" not in names
                or not ({f"{root}/sentencepiece.model", f"{root}/bpe.model"} & names)):
            raise ValueError("Archive is missing model files")
        metadata = json.loads(archive.read(f"{root}/metadata.json"))
        if metadata.get("type", "translate") != "translate":
            raise ValueError("Expected a translation model")
        final = destination / root
        if final.exists():
            raise FileExistsError(f"Model already installed at {final}")
        with tempfile.TemporaryDirectory(dir=destination) as tmp:
            archive.extractall(tmp)
            shutil.move(str(Path(tmp) / root), str(final))
    return final


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--file", type=Path, help="Local .argosmodel archive")
    source.add_argument("--download", nargs=2, metavar=("SOURCE", "TARGET"), help="Download from the Argos index")
    args = parser.parse_args()
    from argostranslate import package, settings
    if args.download:
        package.update_package_index()
        source_code, target_code = args.download
        model = next((p for p in package.get_available_packages()
                      if p.type == "translate" and p.from_code == source_code and p.to_code == target_code), None)
        if model is None:
            parser.error("No such direction in the Argos package index")
        archive = model.download()
    else:
        archive = args.file
    print(f"Installed {install_archive(archive, settings.package_data_dir)}")


if __name__ == "__main__":
    main()
