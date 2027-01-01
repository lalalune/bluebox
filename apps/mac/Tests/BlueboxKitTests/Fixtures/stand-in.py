"""Answers like the program on this Mac. What it says comes from say.json in its data folder, and it dies when told to."""

import json
import os
import signal
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

port = int(sys.argv[sys.argv.index("--port") + 1])
folder = Path(sys.argv[sys.argv.index("--data-dir") + 1])
quiet = {"mode": "live", "call": {"calls": []}, "metadata": {"names": {}, "callEnds": {}}}


def said() -> dict:
    try:
        return json.loads((folder / "say.json").read_text())
    except (OSError, ValueError):
        return quiet


if (folder / "broken").exists():
    sys.exit(3)


class Answers(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        self.answer(200 if self.headers.get("X-Bluebox-Console") == "a-key" else 401, said())

    def answer(self, status: int, body: dict) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *_: object) -> None:
        pass


def leave(*_: object) -> None:
    def wait_for_the_call() -> None:
        while said()["call"]["calls"]:
            time.sleep(0.05)
        (folder / "relay.json").unlink(missing_ok=True)
        os._exit(0)

    threading.Thread(target=wait_for_the_call).start()


signal.signal(signal.SIGTERM, leave)
server = ThreadingHTTPServer(("127.0.0.1", port), Answers)
(folder / "console-key").write_text("a-key\n")
(folder / "relay.json").write_text(json.dumps({"url": f"http://127.0.0.1:{port}"}))
server.serve_forever()
