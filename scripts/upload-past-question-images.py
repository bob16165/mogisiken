#!/usr/bin/env python3
import shutil
import subprocess
import sys
import tempfile
import unicodedata
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "local-assets" / "past-question-images"


def main() -> int:
    arguments = sys.argv[1:]
    if arguments not in ([], ["--original"]):
        print(f"Usage: {Path(sys.argv[0]).name} [--original]", file=sys.stderr)
        return 2
    original = arguments == ["--original"]
    source = ROOT / "local-assets" / "original-question-content" / "images" if original else SOURCE
    bucket = "original-question-content" if original else "past-question-content"
    if not source.is_dir():
        raise FileNotFoundError(f"Image directory not found: {source}")
    images = sorted(source.glob("*.png"))
    if not images:
        raise FileNotFoundError(f"No PNG images found in {source}")

    with tempfile.TemporaryDirectory(prefix="past-question-storage-") as temporary_directory:
        upload_directory = Path(temporary_directory) / "images"
        upload_directory.mkdir()
        for image in images:
            name = unicodedata.normalize("NFC", image.name) if original else image.name
            encoded_name = name.encode("utf-8").hex() + ".png"
            if (upload_directory / encoded_name).exists():
                raise ValueError(f"Duplicate storage image name: {name}")
            shutil.copyfile(image, upload_directory / encoded_name)
        return subprocess.run(
            [
                "supabase",
                "storage",
                "--experimental",
                "cp",
                "--linked",
                "--recursive",
                "--jobs",
                "4",
                str(upload_directory),
                f"ss:///{bucket}",
            ],
            check=False,
        ).returncode


if __name__ == "__main__":
    raise SystemExit(main())
