"""Rebuild both downloads with python3 apps/web/scripts/build-bio-skill.py, or add --check to verify."""

import argparse
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile, ZipInfo

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--check", action="store_true")
args = parser.parse_args()

web = Path(__file__).resolve().parents[1]
for name in ("builtiz-bios", "builtiz-repurpose"):
    target = web / "public/site/downloads" / f"{name}.zip"
    entry = ZipInfo(f"{name}/SKILL.md")  # Fixed 1980 timestamp, stored without compression.
    entry.create_system = 3  # Unix, regardless of the build host.
    entry.external_attr = 0o100644 << 16
    source = (web / "skills" / entry.filename).read_text(encoding="utf-8")
    buffer = BytesIO()
    with ZipFile(buffer, "w") as archive:
        archive.writestr(entry, source)

    if args.check:
        if not target.is_file() or target.read_bytes() != buffer.getvalue():
            raise SystemExit(f"Missing or stale {target.name}. Run python3 apps/web/scripts/build-bio-skill.py")
    else:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(buffer.getvalue())
