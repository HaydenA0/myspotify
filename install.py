#!/usr/bin/env python3
"""Builds myspotify, runs its server as a systemd user service that starts at
login, and adds "myspotify" to the app launcher (it opens as its own window).

  python3 install.py              install, or reinstall after changes
  python3 install.py --uninstall  remove the service and the launcher entry

The server runs from this folder, so .env and cache/ (audio cache, lyrics,
sign-ins) stay where they are."""

import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

SERVICE = "myspotify"
HOST = "127.0.0.1"
# Fixed: it's the address registered as the Spotify app's redirect URI.
PORT = 4321
URL = f"http://{HOST}:{PORT}"
REQUIRED_TOOLS = ("cargo", "npm", "systemctl", "chromium")

ROOT = Path(__file__).resolve().parent
BINARY = ROOT / "target" / "release" / "myspotify"
UNIT_PATH = Path.home() / ".config" / "systemd" / "user" / f"{SERVICE}.service"
DESKTOP_PATH = Path.home() / ".local" / "share" / "applications" / f"{SERVICE}.desktop"
ICON_PATH = Path.home() / ".local" / "share" / "icons" / "hicolor" / "scalable" / "apps" / f"{SERVICE}.svg"


def run(*command, check=True):
    subprocess.run(command, cwd=ROOT, check=check)


def service_active():
    return subprocess.run(["systemctl", "--user", "is-active", "--quiet", SERVICE]).returncode == 0


def port_busy():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            probe.bind((HOST, PORT))
        except OSError:
            return True
    return False


def dependencies_stale():
    installed = ROOT / "web" / "node_modules" / ".package-lock.json"
    if not installed.exists():
        return True
    return (ROOT / "web" / "package-lock.json").stat().st_mtime > installed.stat().st_mtime


def build():
    # The server reads web/dist live, so the UI is built last: a Rust error leaves it untouched.
    run("cargo", "build", "--release")
    if dependencies_stale():
        run("npm", "install", "--prefix", "web")
    run("npm", "run", "build", "--prefix", "web", "--silent")


def unit_text():
    # systemd treats % as a specifier, so paths need it doubled.
    root = str(ROOT).replace("%", "%%")
    binary = str(BINARY).replace("%", "%%")
    return f"""[Unit]
Description=myspotify server (and its Soloist player)
After=pipewire.service pipewire-pulse.service

[Service]
WorkingDirectory={root}
Environment=PORT={PORT}
# Signing in to Spotify needs the network: wait (up to a minute) until
# Spotify's address resolves. User services can't wait on network-online.target.
ExecStartPre=/bin/sh -c 'for i in $$(seq 30); do getent hosts accounts.spotify.com >/dev/null && exit 0; sleep 2; done; exit 0'
ExecStart="{binary}"
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
"""


def desktop_text():
    launcher = str(ROOT / "launch.py")
    return f"""[Desktop Entry]
Type=Application
Name=myspotify
Comment=Your Spotify, your way
Exec=python3 "{launcher}"
Icon={SERVICE}
Terminal=false
Categories=AudioVideo;Audio;Player;
Keywords=spotify;music;player;
StartupWMClass=chrome-{HOST}__-Default
"""


def wait_until_up():
    for _ in range(75):
        try:
            with urllib.request.urlopen(f"{URL}/api/hello", timeout=1):
                return True
        except (urllib.error.URLError, OSError):
            time.sleep(0.2)
    return False


def uninstall():
    run("systemctl", "--user", "disable", "--now", SERVICE, check=False)
    for path in (UNIT_PATH, DESKTOP_PATH, ICON_PATH):
        path.unlink(missing_ok=True)
    run("systemctl", "--user", "daemon-reload", check=False)
    print("myspotify's service and launcher entry are removed (this folder, .env and cache/ are kept).")


def main():
    if "--uninstall" in sys.argv[1:]:
        return uninstall()

    missing = [tool for tool in REQUIRED_TOOLS if shutil.which(tool) is None]
    if missing:
        sys.exit(f"Missing required tools: {', '.join(missing)}")
    env = ROOT / ".env"
    if not env.exists() or "VITE_SPOTIFY_CLIENT_ID=" not in env.read_text():
        sys.exit("No .env with VITE_SPOTIFY_CLIENT_ID. Copy .env.example to .env and fill it in.")
    if port_busy() and not service_active():
        sys.exit(f"Port {PORT} is in use. Is `make run` still running? Stop it (Ctrl+C), then run this again.")

    build()

    UNIT_PATH.parent.mkdir(parents=True, exist_ok=True)
    UNIT_PATH.write_text(unit_text())
    ICON_PATH.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(ROOT / "assets" / "myspotify.svg", ICON_PATH)
    DESKTOP_PATH.parent.mkdir(parents=True, exist_ok=True)
    DESKTOP_PATH.write_text(desktop_text())
    run("update-desktop-database", str(DESKTOP_PATH.parent), check=False)

    run("systemctl", "--user", "daemon-reload")
    run("systemctl", "--user", "enable", SERVICE)
    # Restart rather than start, so a reinstall picks up the new build.
    run("systemctl", "--user", "restart", SERVICE)

    if not wait_until_up():
        sys.exit(f"myspotify did not start. Check: journalctl --user -u {SERVICE} -n 50")

    print(f"""
myspotify is installed and running at {URL}
Open your launcher and type "myspotify".

  Update:    python3 update.py
  Status:    systemctl --user status {SERVICE}
  Logs:      journalctl --user -u {SERVICE} -f
  Restart:   systemctl --user restart {SERVICE}
  Stop:      systemctl --user stop {SERVICE}
  Uninstall: python3 install.py --uninstall""")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        sys.exit(f"Command failed: {' '.join(error.cmd)}")
