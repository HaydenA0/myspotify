#!/usr/bin/env python3
"""Rebuilds myspotify and restarts the installed service with the latest code.
An open window then just needs a refresh (F5)."""

import subprocess
import sys

from install import SERVICE, UNIT_PATH, URL, build, run, wait_until_up


def main():
    if not UNIT_PATH.exists():
        sys.exit("myspotify is not installed yet. Run: python3 install.py")

    # A failed build exits here, leaving the running server as it was.
    build()
    run("systemctl", "--user", "restart", SERVICE)

    if not wait_until_up():
        sys.exit(f"myspotify did not start. Check: journalctl --user -u {SERVICE} -n 50")
    print(f"\nmyspotify is updated and running at {URL}. Refresh its window (F5).")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        sys.exit(f"Build or restart failed, command: {' '.join(error.cmd)}")
