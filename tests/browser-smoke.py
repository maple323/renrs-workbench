"""Exercise the real local browser backend after cargo build --features enable-webbrowser."""

import os
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BASE = "http://127.0.0.1:8899"


def request(path, method="GET", data=None):
    req = urllib.request.Request(BASE + path, data=data, method=method)
    try:
        response = urllib.request.urlopen(req, timeout=5)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        return response.status, response.headers.get("Content-Type"), response.read()


with tempfile.TemporaryDirectory() as scratch:
    env = dict(os.environ, RENRS_NO_OPEN="1", XDG_DATA_HOME=scratch)
    with tempfile.TemporaryFile(mode="w+") as log:
        child = subprocess.Popen(
            [str(ROOT / "target/debug/ren-rs-desktop")],
            cwd=scratch,
            env=env,
            stdout=log,
            stderr=log,
        )
        try:
            for _ in range(100):
                if child.poll() is not None:
                    log.seek(0)
                    raise RuntimeError(log.read())
                try:
                    status, _, page = request("/")
                    break
                except urllib.error.URLError:
                    time.sleep(0.05)
            else:
                raise AssertionError("browser backend did not start")
            assert status == 200 and '灯塔来信'.encode() in page
            status, mime, icon = request("/icon.png")
            assert status == 200 and mime == "image/png" and icon.startswith(b"\x89PNG")
            assert request("/index.js")[0] == 200
            assert request("/api/init_backend", "POST", b"absent.rrs")[0] == 400
            status, mime, events = request("/api/test_receive_stream", "POST", b"OK")
            assert status == 200 and mime.startswith("text/event-stream")
            assert b"data: O" in events and b"data: K" in events
            assert request("/api/exit")[0] == 405
            assert request("/api/exit", "PUT")[0] == 200
            assert child.wait(timeout=5) == 0
            print("Browser backend: start, UI assets, missing package, streaming, and graceful exit passed.")
        finally:
            if child.poll() is None:
                child.terminate()
                child.wait(timeout=5)
