#!/usr/bin/env python3
"""Load events from a JSON file into the mall's WordPress.

    python3 -I scripts/wp-import-events.py eventos.json                 # simulación
    python3 -I scripts/wp-import-events.py eventos.json --only <slug> --run   # canario
    python3 -I scripts/wp-import-events.py eventos.json --run           # todo

Without --run nothing is written. Events whose slug already exists are
skipped, so running it twice is safe.

By default it runs on the production WordPress over SSH (scripts/wp-ssh.py,
credentials from .env.local). With --local <path to WordPress> it runs on a
WordPress on this machine instead, e.g. a site in Local.

The importer itself is scripts/wp/import-events.php; the JSON shape is in
.claude/skills/cargar-contenido/SKILL.md.
"""
import argparse
import base64
import importlib.util
import json
import shlex
import subprocess
import sys
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
IMPORTER = SCRIPTS / "wp" / "import-events.php"


def build_code(payload: bytes) -> str:
    """The importer, with the JSON prepended as a base64 string literal."""
    source = IMPORTER.read_text(encoding="utf-8")
    if not source.startswith("<?php"):
        sys.exit(f"{IMPORTER} debe empezar con <?php")
    encoded = base64.b64encode(payload).decode("ascii")
    return f"<?php\n$sanruiz_import_payload = '{encoded}';\n" + source[len("<?php"):]


def main() -> int:
    parser = argparse.ArgumentParser(description="Carga eventos desde un JSON a WordPress.")
    parser.add_argument("json_file", type=Path)
    parser.add_argument("--run", action="store_true", help="escribir de verdad (sin esto es simulación)")
    parser.add_argument("--only", metavar="SLUG", help="procesar solo este evento (canario)")
    parser.add_argument("--local", metavar="WP_PATH", help="WordPress local en vez de producción")
    options = parser.parse_args()

    payload = options.json_file.read_bytes()
    try:
        json.loads(payload)
    except json.JSONDecodeError as error:
        sys.exit(f"{options.json_file} no es JSON válido: {error}")

    args = []
    if options.run or options.only:
        args.append("run" if options.run else "dry")
    if options.only:
        args.append(options.only)

    code = build_code(payload)

    if options.local:
        proc = subprocess.run(
            ["wp", f"--path={options.local}", "eval-file", "-", *args, "--skip-themes"],
            input=code,
            text=True,
        )
        return proc.returncode

    spec = importlib.util.spec_from_file_location("wp_ssh", SCRIPTS / "wp-ssh.py")
    wp_ssh = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(wp_ssh)
    remote = "wp eval-file - " + " ".join(shlex.quote(a) for a in args) + " --allow-root --skip-themes"
    return wp_ssh.run_remote(remote, stdin=code)


if __name__ == "__main__":
    raise SystemExit(main())
