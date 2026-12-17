"""Smoke-test a local browser build; never send requests to an existing server."""

import argparse
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TARGET = Path(os.environ.get("CARGO_TARGET_DIR", ROOT / "target")).resolve()
BINARY = TARGET / "debug" / ("ren-rs-desktop.exe" if os.name == "nt" else "ren-rs-desktop")
BASE = "http://127.0.0.1:8899"
# Even with HTTP_PROXY set, never send a local package name or a shutdown to a proxy.
CLIENT = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def request(path, method="GET", data=None):
    req = urllib.request.Request(BASE + path, data=data, method=method)
    try:
        response = CLIENT.open(req, timeout=5)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        return response.status, response.headers.get("Content-Type"), response.read()


def wait_for_bind(child, log):
    # A successful GET isn't proof of ownership: a user may already be playing.
    # The backend logs this marker only after this child's bind has succeeded.
    for _ in range(200):
        if child.poll() is not None:
            raise RuntimeError("Test backend exited before binding:\n" + log.read_text(errors="replace"))
        if f"Browser backend listening at {BASE}" in log.read_text(errors="replace"):
            return
        time.sleep(0.05)
    raise TimeoutError("Test backend did not bind:\n" + log.read_text(errors="replace"))


def exercise(child):
    status, _, page = request("/")
    assert status == 200 and "灯塔来信".encode() in page
    status, mime, icon = request("/icon.png")
    assert status == 200 and mime == "image/png" and icon.startswith(b"\x89PNG")
    for path in ("/index.js", "/index.css", "/backend.js", "/util.js"):
        assert request(path)[0] == 200, path
    assert request("/api/init_backend", "POST", b"absent.rrs")[0] == 400
    status, mime, events = request("/api/test_receive_stream", "POST", b"OK")
    assert status == 200 and mime.startswith("text/event-stream")
    assert b"data: O" in events and b"data: K" in events
    assert request("/api/exit")[0] == 405
    if child.poll() is not None:
        raise RuntimeError("Test backend stopped unexpectedly; not issuing shutdown")
    assert request("/api/exit", "PUT")[0] == 200
    assert child.wait(timeout=5) == 0
    print("Browser backend: start, UI assets, missing package, streaming, and graceful exit passed.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ui", action="store_true", help="Also exercise the reader in Chromium")
    args = parser.parse_args()
    if not __debug__:
        raise RuntimeError("Run without -O so all smoke checks execute")
    with tempfile.TemporaryDirectory() as scratch:
        env = dict(os.environ, RENRS_NO_OPEN="1", XDG_DATA_HOME=scratch, HOME=scratch)
        log = Path(scratch) / "backend.log"
        with log.open("wb") as output:
            child = subprocess.Popen(
                [str(BINARY)], cwd=scratch, env=env, stdout=output, stderr=output
            )
            try:
                wait_for_bind(child, log)
                if args.ui:
                    subprocess.run(
                        [sys.executable, str(ROOT / "tests/browser-ui.py")],
                        check=True,
                        env=dict(os.environ, RENRS_BASE_URL=BASE),
                        timeout=120,
                    )
                exercise(child)
            finally:
                if child.poll() is None:
                    child.terminate()
                    try:
                        child.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        child.kill()
                        child.wait()


if __name__ == "__main__":
    main()
