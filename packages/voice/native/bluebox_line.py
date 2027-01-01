"""Hands every bit of sound on the phone line to the program that started the bridge.

That program tells music, recordings and people apart, so it needs the whole line and not only what sounds like words.
"""

from __future__ import annotations

import base64
from typing import Any, Callable

PIECE_SECONDS = 0.1
BYTES_A_SAMPLE = 4


class LineSound:
    """Collects the frames of the line, 32-bit floats, and gives them out ten times a second."""

    def __init__(self, call_id: str, emit: Callable[[dict[str, Any]], None]) -> None:
        self.call_id, self.emit = call_id, emit
        self.waiting = bytearray()

    def push(self, frame: Any, rate: int) -> None:
        self.waiting += frame.tobytes()
        if len(self.waiting) < int(rate * PIECE_SECONDS) * BYTES_A_SAMPLE:
            return
        sound, self.waiting = bytes(self.waiting), bytearray()
        self.emit({"type": "line", "callId": self.call_id, "rate": rate, "sound": base64.b64encode(sound).decode("ascii")})
