#!/usr/bin/env python3
"""Opens myspotify as an app: starts the server if needed, then shows its
window (Chromium in app mode: no tabs, no address bar), or brings an open one
to the front. The launcher entry runs this; see install.py."""

import json
import subprocess
import sys
import time
import urllib.error
import urllib.request

from install import SERVICE, URL

# Chromium names app-mode windows after the address (e.g. "chrome-127.0.0.1__-Default").
WINDOW_HINT = "127.0.0.1"


def server_up():
    try:
        with urllib.request.urlopen(f"{URL}/api/hello", timeout=1):
            return True
    except (urllib.error.URLError, OSError):
        return False


def tell(message):
    subprocess.run(["notify-send", "myspotify", message], check=False)


def open_window():
    """The id of an already open myspotify window in Sway, if any."""
    try:
        tree = json.loads(subprocess.run(["swaymsg", "-t", "get_tree"], capture_output=True, text=True, check=True).stdout)
    except (OSError, subprocess.CalledProcessError, json.JSONDecodeError):
        return None
    stack = [tree]
    while stack:
        node = stack.pop()
        names = [node.get("app_id") or "", *(node.get("window_properties") or {}).values()]
        if node.get("pid") and any(WINDOW_HINT in str(n) for n in names):
            return node["id"]
        stack += node.get("nodes", []) + node.get("floating_nodes", [])
    return None


def main():
    if not server_up():
        subprocess.run(["systemctl", "--user", "start", SERVICE], check=False)
        for _ in range(75):  # up to 15 seconds
            if server_up():
                break
            time.sleep(0.2)
        else:
            tell(f"The server didn't start. Logs: journalctl --user -u {SERVICE} -n 50")
            sys.exit(1)

    window = open_window()
    if window is not None:
        subprocess.run(["swaymsg", f"[con_id={window}]", "focus"], capture_output=True, check=False)
        return
    subprocess.Popen(
        ["chromium", f"--app={URL}"],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,  # outlives this script
    )


if __name__ == "__main__":
    main()
