"""Rebuild the skill downloads and the text the launch page copies with python3 apps/web/scripts/build-bio-skill.py, or add --check to verify."""

import argparse
import json
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile, ZipInfo

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--check", action="store_true")
args = parser.parse_args()

web = Path(__file__).resolve().parents[1]
for name in ("builtiz-bios", "builtiz-repurpose", "builtiz-launch-posts"):
    target = web / "public/site/downloads" / f"{name}.zip"
    entry = ZipInfo(f"{name}/SKILL.md")  # Fixed 1980 timestamp, stored without compression.
    entry.create_system = 3  # Unix, regardless of the build host.
    entry.external_attr = 0o100644 << 16
    source = (web / "skills" / entry.filename).read_text(encoding="utf-8")
    buffer = BytesIO()
    with ZipFile(buffer, "w") as archive:
        archive.writestr(entry, source)

    outputs = {target: buffer.getvalue()}
    if name == "builtiz-launch-posts":
        # What "Copy the instructions" copies: the skill without its header, which only Claude reads.
        body = source.split("---\n", 2)[2].strip()
        outputs[web / "lib/site-launch-instructions.json"] = (json.dumps({"instructions": body}, ensure_ascii=False, indent=2) + "\n").encode()

    for path, data in outputs.items():
        if args.check:
            if not path.is_file() or path.read_bytes() != data:
                raise SystemExit(f"Missing or stale {path.name}. Run python3 apps/web/scripts/build-bio-skill.py")
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
