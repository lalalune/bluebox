"""The bridge between a phone line and the hosted voice, ears and brain.

The program that started it does the talking to the hosted service. This side only hands over what the other person said
and plays speech while it is still arriving, so the first word is heard before the last one is made.
"""

from __future__ import annotations

import base64
import math
from pathlib import Path
import queue
import subprocess
import threading
import time
from typing import Any, Callable

import numpy as np

from bluebox_client import emit_json, require_sounddevice

TARGET_RMS = 0.16
MAX_PEAK = 0.88
MAX_GAIN = 16.0
TOO_SOFT_TO_LEARN_FROM = 0.01
FILTER_SAMPLES = 12
PIECE_SECONDS = 0.02
MOST_AHEAD_SECONDS = 0.4
EARS_RATE = 16000
SILENCE_LEFT_MS = 150.0
MOST_WAIT_FOR_QUIET_SECONDS = 8.0
THEIR_WORDS_GO_FIRST_SECONDS = 0.05


class SteadyLevel:
    """Makes a voice as loud as a phone call needs. It learns how loud the voice is while it plays and keeps that for the call."""

    def __init__(self) -> None:
        self.energy = 0.0
        self.count = 0
        self.gain: float | None = None

    def __call__(self, sound: np.ndarray) -> np.ndarray:
        peak = float(np.max(np.abs(sound))) if sound.size else 0.0
        if peak >= TOO_SOFT_TO_LEARN_FROM:
            loud = sound[np.abs(sound) > peak * 0.08]
            self.energy += float(np.sum(loud * loud))
            self.count += int(loud.size)
        if self.count == 0:
            return sound
        gain = min(MAX_GAIN, TARGET_RMS / math.sqrt(self.energy / self.count))
        if peak * gain > MAX_PEAK:
            gain = MAX_PEAK / peak
        ramp = np.linspace(gain if self.gain is None else self.gain, gain, sound.size, dtype=np.float32)
        self.gain = gain
        return np.clip(sound * ramp, -MAX_PEAK, MAX_PEAK).astype(np.float32)


class SteadyRate:
    """Changes the sample rate piece by piece. The joins between the pieces are not heard."""

    def __init__(self, source: int, target: int) -> None:
        self.step = source / target
        self.times = target // source if target % source == 0 else 0
        reach = FILTER_SAMPLES * self.times
        self.shape = np.sinc(np.arange(-reach, reach + 1) / max(self.times, 1)) * np.hanning(2 * reach + 3)[1:-1]
        self.rest = np.zeros(0)
        self.at = 0.0

    def __call__(self, sound: np.ndarray) -> np.ndarray:
        if self.times == 1 or sound.size == 0:
            return sound
        if self.times > 1:
            wide = np.zeros(sound.size * self.times)
            wide[:: self.times] = sound
            whole = np.convolve(wide, self.shape)
            whole[: self.rest.size] += self.rest
            self.rest = whole[wide.size :]
            return whole[: wide.size].astype(np.float32)
        line = np.concatenate([self.rest, sound])
        count = max(0, math.floor((line.size - 1 - self.at) / self.step) + 1)
        out = np.interp(self.at + np.arange(count) * self.step, np.arange(line.size), line)
        after = self.at + count * self.step
        keep = min(int(after), line.size - 1)
        self.rest, self.at = line[keep:], after - keep
        return out.astype(np.float32)

    def flush(self) -> np.ndarray:
        rest, self.rest, self.at = self.rest, np.zeros(0), 0.0
        return rest.astype(np.float32) if self.times > 1 else np.zeros(0, dtype=np.float32)


class FarEndPlace:
    """The second end of BlackHole, which macOS does not turn down during a call.

    The helper plays what it is given at once. It never gets more than a moment of sound ahead, so a stop is a stop.
    """

    def __init__(self, route: Path, device: str, rate: int, stop: threading.Event) -> None:
        self.stop, self.rate = stop, rate
        self.piece = max(256, int(rate * PIECE_SECONDS))
        self.heard_until = time.monotonic()
        self.player = subprocess.Popen([str(route), "--far-end", device, str(rate)], stdin=subprocess.PIPE)

    def write(self, sound: np.ndarray) -> None:
        assert self.player.stdin is not None
        for at in range(0, sound.size, self.piece):
            while self.heard_until - time.monotonic() > MOST_AHEAD_SECONDS and not self.stop.is_set():
                time.sleep(0.01)
            if self.stop.is_set():
                return
            piece = sound[at : at + self.piece]
            self.player.stdin.write(np.clip(piece, -1.0, 1.0).astype("<f4").tobytes())
            self.player.stdin.flush()
            self.heard_until = max(self.heard_until, time.monotonic()) + piece.size / float(self.rate)

    def finish(self) -> None:
        assert self.player.stdin is not None
        try:
            self.player.stdin.close()
            while self.player.poll() is None and not self.stop.is_set():
                time.sleep(0.01)
        finally:
            if self.player.poll() is None:
                self.player.kill()
            self.player.wait()


class DevicePlace:
    def __init__(self, index: int, info: dict[str, Any], rate: int, stop: threading.Event) -> None:
        self.stop = stop
        self.piece = max(256, int(rate * PIECE_SECONDS))
        self.channels = min(2, max(1, int(info.get("max_output_channels", 1))))
        self.stream = require_sounddevice().OutputStream(device=index, samplerate=rate, channels=self.channels, dtype="float32")
        self.stream.__enter__()

    def write(self, sound: np.ndarray) -> None:
        wide = np.repeat(np.clip(sound, -1.0, 1.0).astype(np.float32)[:, None], self.channels, axis=1)
        for at in range(0, len(wide), self.piece):
            if self.stop.is_set():
                return
            self.stream.write(wide[at : at + self.piece])

    def finish(self) -> None:
        self.stream.__exit__(None, None, None)


class SharedPlace:
    """For a device that listens and plays through one stream."""

    def __init__(self, line: "queue.Queue[tuple[np.ndarray, threading.Event]]", channels: int, stop: threading.Event) -> None:
        self.line, self.channels, self.stop = line, channels, stop
        self.last: threading.Event | None = None

    def write(self, sound: np.ndarray) -> None:
        self.last = threading.Event()
        self.line.put((np.repeat(np.clip(sound, -1.0, 1.0).astype(np.float32)[:, None], self.channels, axis=1), self.last))

    def finish(self) -> None:
        while self.last is not None and not self.stop.is_set() and not self.last.wait(timeout=0.05):
            pass


class WithMonitor:
    """Plays the same sound on a second device too, without letting that one slow down the call."""

    def __init__(self, place: Any, open_monitor: Callable[[], Any]) -> None:
        self.place = place
        self.pieces: queue.Queue[np.ndarray | None] = queue.Queue()

        def play() -> None:
            monitor = open_monitor()
            while (piece := self.pieces.get()) is not None:
                monitor.write(piece)
            monitor.finish()

        self.thread = threading.Thread(target=play, name="bluebox-monitor-out", daemon=True)
        self.thread.start()

    def write(self, sound: np.ndarray) -> None:
        self.pieces.put(sound)
        self.place.write(sound)

    def finish(self) -> None:
        self.pieces.put(None)
        self.place.finish()


class Speech:
    def __init__(self, order: dict[str, Any]) -> None:
        self.id = str(order.get("id", ""))
        self.text = str(order.get("text", ""))
        self.rate = int(order.get("rate", 24000))
        self.only_if_quiet = order.get("onlyIfQuiet") is True
        self.waits_for_quiet = order.get("waitForQuiet") is True
        self.dropped = False
        self.parts: queue.Queue[np.ndarray | None] = queue.Queue()

    def next_part(self, stop: threading.Event) -> np.ndarray | None:
        while not stop.is_set() and not self.dropped:
            try:
                return self.parts.get(timeout=0.05)
            except queue.Empty:
                continue
        return None


class BridgeSpeaker:
    """Speaks in the order in which the sentences were announced, and forgets a sentence that is dropped before it begins."""

    def __init__(
        self,
        *,
        call_id: str,
        sample_rate: int,
        tail_ms: float,
        open_place: Callable[[], Any],
        other_side_talks: Callable[[], bool],
        speaking: Callable[[bool], None],
        stop: threading.Event,
    ) -> None:
        self.call_id, self.sample_rate, self.tail_ms = call_id, sample_rate, tail_ms
        self.open_place, self.other_side_talks, self.speaking, self.stop = open_place, other_side_talks, speaking, stop
        self.level = SteadyLevel()
        self.announced: queue.Queue[Speech] = queue.Queue()
        self.arriving: dict[str, Speech] = {}
        self.not_begun: dict[str, Speech] = {}
        self.lock = threading.Lock()
        self.thread = threading.Thread(target=self._run, name="bluebox-bridge-speaker", daemon=True)
        self.thread.start()

    def close(self) -> None:
        self.stop.set()
        self.thread.join(timeout=1.0)

    def take(self, order: dict[str, Any]) -> None:
        kind = order.get("type")
        if kind == "speak":
            speech = Speech(order)
            self.arriving[speech.id] = speech
            with self.lock:
                self.not_begun[speech.id] = speech
            self.announced.put(speech)
            return
        name = str(order.get("id", ""))
        if kind == "drop":
            with self.lock:
                if name in self.not_begun:
                    self.not_begun[name].dropped = True
            return
        speech = self.arriving.get(name)
        if speech is None:
            return
        if kind == "sound":
            pcm = base64.b64decode(str(order.get("pcm", "")))
            speech.parts.put(np.frombuffer(pcm[: len(pcm) - len(pcm) % 2], dtype="<i2").astype(np.float32) / 32768.0)
        elif kind == "said":
            del self.arriving[speech.id]
            speech.parts.put(None)

    def _tell(self, kind: str, speech: Speech, **more: Any) -> None:
        emit_json({"type": kind, "callId": self.call_id, "id": speech.id, "text": speech.text, **more})

    def _run(self) -> None:
        while not self.stop.is_set():
            try:
                first = self.announced.get(timeout=0.05)
            except queue.Empty:
                continue
            self._play_from(first)

    def _is_talked_over(self, speech: Speech) -> bool:
        if not self.other_side_talks():
            return False
        if not speech.waits_for_quiet:
            return speech.only_if_quiet
        until = time.monotonic() + MOST_WAIT_FOR_QUIET_SECONDS
        while self.other_side_talks():
            if speech.dropped or self.stop.is_set():
                return True
            if time.monotonic() >= until:
                return False
            time.sleep(0.01)
        time.sleep(THEIR_WORDS_GO_FIRST_SECONDS)
        return True

    def _may_begin(self, speech: Speech) -> bool:
        is_talked_over = self._is_talked_over(speech)
        with self.lock:
            self.not_begun.pop(speech.id, None)
            return not speech.dropped and not is_talked_over

    def _next(self) -> Speech | None:
        with self.announced.mutex:
            is_ready = len(self.announced.queue) > 0 and not self.announced.queue[0].parts.empty()
        return self.announced.get_nowait() if is_ready and not self.stop.is_set() else None

    def _play_from(self, first: Speech) -> None:
        place: Any = None
        has_spoken = False
        played: list[tuple[Speech, float]] = []
        speech: Speech | None = first
        try:
            while speech is not None:
                part = speech.next_part(self.stop)
                if not self._may_begin(speech):
                    if not self.stop.is_set():
                        self._tell("unsaid", speech)
                elif part is None:
                    if not self.stop.is_set():
                        self._tell("error", speech, stage="speak", detail="No sound came for this sentence")
                else:
                    if place is None:
                        has_spoken = True
                        self.speaking(True)
                        place = self.open_place()
                    self._tell("sounding", speech)
                    played.append((speech, self._play_one(place, speech, part)))
                speech = self._next()
            if place is not None:
                place.write(np.zeros(int(self.sample_rate * self.tail_ms / 1000.0), dtype=np.float32))
                place.finish()
                place = None
        except Exception as exc:
            for unheard in [*[done for done, _ in played], *([speech] if speech is not None else [])]:
                self._tell("error", unheard, stage="speak", detail=str(exc))
            played.clear()
            if place is not None:
                try:
                    place.finish()
                except Exception:
                    pass
        finally:
            if has_spoken:
                self.speaking(False)
        for done, seconds in played:
            self._tell("spoke", done, durationMs=round(seconds * 1000.0, 1))

    def _play_one(self, place: Any, speech: Speech, part: np.ndarray | None) -> float:
        change = SteadyRate(speech.rate, self.sample_rate)
        count = 0
        while part is not None:
            sound = change(self.level(part))
            count += sound.size
            place.write(sound)
            part = speech.next_part(self.stop)
        place.write(change.flush())
        return count / float(self.sample_rate)


def for_ears(said: np.ndarray, rate: int) -> np.ndarray:
    times = rate // EARS_RATE if rate % EARS_RATE == 0 else 0
    if times == 1:
        return said
    if times == 0:
        return np.interp(np.arange(0, said.size, rate / EARS_RATE), np.arange(said.size), said).astype(np.float32)
    reach = FILTER_SAMPLES * times
    shape = np.sinc(np.arange(-reach, reach + 1) * 0.9 / times) * np.hanning(2 * reach + 3)[1:-1]
    return np.convolve(said, shape / shape.sum(), "same")[::times].astype(np.float32)


class Listener:
    """Gives what the other person said to the program that asks the hosted ears, without the long silence at its end.

    A short pause already hands over the words so far, so the ears can work while Bluebox still waits whether more comes.
    """

    def __init__(self, call_id: str, encode: Callable[[np.ndarray, int], bytes]) -> None:
        self.call_id, self.encode = call_id, encode
        self.count = 0
        self.paused_at = 0

    def _tell(self, kind: str, said: np.ndarray, rate: int, quiet_ms: float, with_sound: bool) -> None:
        event: dict[str, Any] = {
            "type": kind,
            "callId": self.call_id,
            "id": str(self.count),
            "audioMs": round(said.size / float(rate) * 1000.0, 1),
            "quietMs": quiet_ms,
        }
        if with_sound:
            spare = int(rate * max(0.0, quiet_ms - SILENCE_LEFT_MS) / 1000.0)
            words = said[: said.size - spare] if spare else said
            event["wav"] = base64.b64encode(self.encode(for_ears(words, rate), EARS_RATE)).decode("ascii")
        emit_json(event)

    def pause(self, said: np.ndarray, rate: int, quiet_ms: float) -> None:
        self.count += 1
        self.paused_at = said.size
        self._tell("pause", said, rate, quiet_ms, True)

    def end(self, said: np.ndarray, rate: int, quiet_ms: float, early_ms: float) -> None:
        nothing_new = self.paused_at > 0 and said.size - self.paused_at <= round(rate * (quiet_ms - early_ms) / 1000.0)
        if not nothing_new:
            self.count += 1
        self.paused_at = 0
        self._tell("utterance", said, rate, quiet_ms, not nothing_new)
