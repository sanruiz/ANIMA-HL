#!/usr/bin/env python3
"""Run a wp-cli (or shell) command on the mall's WordPress host over SSH.

Reads WORDPRESS_SSH_* from .env.local at the repo root and never prints them.
The remote command runs with the WordPress directory as cwd, so wp-cli finds
the site without a --path flag.

    python3 -I scripts/wp-ssh.py "wp term list event_tag --allow-root --skip-themes"

Authentication, in this order:
  - WORDPRESS_SSH_KEY: path to a private key authorised for this site in
    hPanel. Each person uses their own, so access can be revoked per person.
  - WORDPRESS_SSH_PASSWORD: the site's SSH password, via sshpass.

Note on --skip-plugins: wp-cli is usually safer with it, but the mall content
types (event, brand, deal, job_offer) and their taxonomies are registered by
sanruiz-mall-core, so any command that touches them must run with plugins
loaded. See docs/backend-ssh-access.md.
"""
import os
import re
import subprocess
import sys
from pathlib import Path

ENV_FILE = Path(__file__).resolve().parent.parent / ".env.local"
REQUIRED = (
    "WORDPRESS_SSH_HOST",
    "WORDPRESS_SSH_PORT",
    "WORDPRESS_SSH_USER",
    "WORDPRESS_SSH_WP_PATH",
)


def read_env() -> dict[str, str]:
    """Parse the WORDPRESS_SSH_* assignments out of .env.local."""
    values: dict[str, str] = {}
    with ENV_FILE.open(encoding="utf-8") as handle:
        for line in handle:
            match = re.match(r"^\s*(WORDPRESS_SSH_[A-Z_]+)\s*=\s*(.*?)\s*$", line)
            if not match:
                continue
            value = match.group(2)
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]
            values[match.group(1)] = value
    return values


def run_remote(command: str, stdin: str | None = None) -> int:
    """Run `command` in the WordPress directory; stream its output; return its exit code."""
    try:
        env_values = read_env()
    except OSError as error:
        sys.exit(f"no se pudo leer {ENV_FILE}: {error}")

    missing = [name for name in REQUIRED if not env_values.get(name)]
    if missing:
        sys.exit("faltan variables en .env.local: " + ", ".join(missing))

    key = env_values.get("WORDPRESS_SSH_KEY", "")
    password = env_values.get("WORDPRESS_SSH_PASSWORD", "")
    if not key and not password:
        sys.exit("falta WORDPRESS_SSH_KEY (o WORDPRESS_SSH_PASSWORD) en .env.local")

    remote = f"cd {env_values['WORDPRESS_SSH_WP_PATH']} && {command}"
    target = f"{env_values['WORDPRESS_SSH_USER']}@{env_values['WORDPRESS_SSH_HOST']}"
    ssh_options = [
        "-o", "StrictHostKeyChecking=no",
        "-o", "ConnectTimeout=25",
        "-p", env_values["WORDPRESS_SSH_PORT"],
    ]

    if key:
        key_path = os.path.expanduser(key)
        if not os.path.isfile(key_path):
            sys.exit(f"WORDPRESS_SSH_KEY no apunta a un archivo: {key_path}")
        # One key only: Hostinger cuts the connection after ~5 failed keys.
        # BatchMode fails fast instead of hanging on a passphrase prompt.
        argv = ["ssh", "-i", key_path, "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes",
                *ssh_options, target, remote]
        env = None
    else:
        argv = ["sshpass", "-e", "ssh", *ssh_options, target, remote]
        env = dict(os.environ, SSHPASS=password)

    try:
        proc = subprocess.run(
            argv,
            env=env,
            input=stdin if stdin is not None else "",
            capture_output=True,
            text=True,
            timeout=300,
        )
    except FileNotFoundError:
        sys.exit("falta sshpass: brew install hudochenkov/sshpass/sshpass")
    except subprocess.TimeoutExpired:
        sys.exit("el comando remoto excedió el tiempo de espera")

    sys.stdout.write(proc.stdout)
    sys.stderr.write(proc.stderr)
    return proc.returncode


def main() -> int:
    if len(sys.argv) != 2:
        sys.exit(f"uso: {sys.argv[0]} '<comando remoto>'")
    return run_remote(sys.argv[1])


if __name__ == "__main__":
    raise SystemExit(main())
