"""Speaks who, what, go like the program on this Mac. What it did lies in its data folder, so a new start finds it, and it dies when told to."""

import json
import os
import signal
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

port = int(sys.argv[sys.argv.index("--port") + 1])
folder = Path(sys.argv[sys.argv.index("--data-dir") + 1])
kept = folder / "kept.json"
LUIGI = {"name": "Luigi's Pretty Good Pizza", "number": "+16155550142"}
state = json.loads(kept.read_text()) if kept.exists() else {"calls": [], "errands": [], "ends": {}, "saved": [], "yeses": 0, "wishes": 0}
wish_id = ""


def keep() -> None:
    kept.write_text(json.dumps(state))


for call in state["calls"]:
    if call["status"] == "CallLive":
        state["ends"][call["callId"]] = "MaybeOnTheLine"
for errand in state["errands"]:
    if errand["ending"] is None:
        errand["places"][0]["state"] = "done"
        errand.update(ending="NobodyCouldSay", answer="Bluebox was closed before the answer was there.")
keep()


def snapshot() -> dict:
    live = {c["callId"]: c for c in state["calls"]}
    return {
        "mode": "live",
        "call": {"calls": state["calls"]},
        "metadata": {
            "names": {LUIGI["number"]: LUIGI["name"]},
            "callEnds": state["ends"],
            "errands": state["errands"],
            "callNotes": {i: {"startedAt": 1798700000000, "task": "", "ending": None, "answer": None, "proof": None, "isWritingAnswer": False} for i in live},
            "callLines": {i: "On hold for 2 minutes" for i, c in live.items() if c["status"] == "CallLive"},
            "transcripts": {i: [{"turnId": "turn-1", "callId": i, "speaker": "TurnAgent", "text": "Hi, I'm an AI, calling for Rose.", "timestamp": "2026-12-31T08:41:46.123Z"}] for i in live},
        },
    }


def close(call_id: str) -> None:
    for call in state["calls"]:
        if call["callId"] == call_id:
            call["status"] = "CallKilled"
            state["ends"][call_id] = "YouHungUp"
    for errand in state["errands"]:
        if errand["ending"] is None:
            errand["places"][0].update(state="done", ending="NobodyCouldSay", answer="You hung up.")
            errand.update(ending="NobodyCouldSay", answer="You hung up.")


def act(name: str, body: dict) -> tuple[int, dict]:
    global wish_id
    if name == "POST wish":
        state["wishes"] += 1
        wish_id = f"wish-{os.getpid()}-{state['wishes']}"
        return 200, {"state": "ready", "wishId": wish_id, "places": [{**LUIGI, "street": None}], "task": body["what"], "says": "Hi, I'm an AI, calling for Rose.", "mayTell": [], "calledFor": "Rose"}
    if name == "POST go":
        state["yeses"] += 1
        keep()
        if (folder / "dies-at-go").exists():
            (folder / "dies-at-go").unlink()
            os._exit(9)
        if body["wishId"] != wish_id:
            return 409, {"ok": False, "error": "wish_changed", "message": "This is not the newest one any more."}
        call_id = f"call-{state['yeses']}"
        state["calls"].append({"callId": call_id, "destination": LUIGI["number"], "mode": "MacContinuity", "status": "CallLive"})
        state["errands"].insert(0, {"errandId": f"errand-{state['yeses']}", "startedAt": int(time.time() * 1000), "task": "A table", "places": [{**LUIGI, "state": "calling", "callId": call_id, "ending": None, "answer": None}], "ending": None, "answer": None, "proof": None, "isWritingAnswer": False})
        return 200, {"errandId": state["errands"][0]["errandId"]}
    if name == "POST action":
        close(body["payload"]["callId"])
        return 200, snapshot()
    if name == "POST saved":
        state["saved"].insert(0, {"savedId": f"saved-{len(state['saved'])}", **body})
    if name == "DELETE saved":
        state["saved"] = [one for one in state["saved"] if one["savedId"] != body["savedId"]]
    if name.endswith(" saved"):
        return 200, {"saved": state["saved"]}
    if name == "GET snapshot":
        return 200, snapshot()
    return 404, {"error": "not_found"}


class Answers(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def answer(self) -> None:
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        if self.headers.get("X-Bluebox-Console") != "a-key":
            status, said = 401, {"ok": False}
        else:
            status, said = act(f"{self.command} {self.path.removeprefix('/api/console/')}", body)
            keep()
        data = json.dumps(said).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    do_GET = do_POST = do_DELETE = answer

    def log_message(self, *_: object) -> None:
        pass


def leave(*_: object) -> None:
    (folder / "relay.json").unlink(missing_ok=True)
    os._exit(0)


signal.signal(signal.SIGTERM, leave)
server = ThreadingHTTPServer(("127.0.0.1", port), Answers)
(folder / "console-key").write_text("a-key\n")
(folder / "relay.json").write_text(json.dumps({"url": f"http://127.0.0.1:{port}"}))
server.serve_forever()
