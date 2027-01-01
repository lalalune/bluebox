import io
import re
import wave

import numpy as np

RATE = 24000
SHORTEST_SECONDS = 8
LONGEST_SECONDS = 30
QUIET_LEVEL = 0.003
PIECE_LETTERS = 300


class BadClip(Exception):
    def __init__(self, why: str):
        super().__init__(why)
        self.why = why


def to_wav(samples: np.ndarray, rate: int) -> bytes:
    out = io.BytesIO()
    with wave.open(out, "wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(rate)
        file.writeframes(samples.astype("<i2").tobytes())
    return out.getvalue()


def from_wav(data: bytes) -> tuple[np.ndarray, int]:
    with wave.open(io.BytesIO(data)) as file:
        if file.getsampwidth() != 2 or file.getnchannels() not in (1, 2):
            raise BadClip("format")
        channels, rate = file.getnchannels(), file.getframerate()
        raw = file.readframes(file.getnframes())
    samples = np.frombuffer(raw[: len(raw) // (2 * channels) * 2 * channels], dtype="<i2")
    if channels == 2:
        samples = samples.reshape(-1, 2).astype(np.int32).mean(axis=1).astype("<i2")
    return samples, rate


def clean_clip(data: bytes) -> bytes:
    try:
        samples, rate = from_wav(data)
    except (wave.Error, EOFError, ValueError, RuntimeError) as error:
        raise BadClip("format") from error
    if not 8000 <= rate <= 48000:
        raise BadClip("format")
    if len(samples) < SHORTEST_SECONDS * rate:
        raise BadClip("short")
    if len(samples) > LONGEST_SECONDS * rate:
        raise BadClip("long")
    if np.sqrt(np.mean((samples / 32768.0) ** 2)) < QUIET_LEVEL:
        raise BadClip("quiet")
    return to_wav(samples, rate)


def reference(clip: bytes) -> bytes:
    samples, rate = from_wav(clip)
    return to_wav(samples[: LONGEST_SECONDS * rate], rate)


def to_pcm(sound: np.ndarray) -> bytes:
    return (np.clip(sound, -1.0, 1.0) * 32767).astype("<i2").tobytes()


def pieces(text: str) -> list[str]:
    left = re.sub(r"\s+", " ", re.sub(r"<\|[^|>]*\|>", " ", text)).strip()
    found = []
    while len(left) > PIECE_LETTERS:
        window = left[: PIECE_LETTERS + 1]
        ends = [m.end() for m in re.finditer(r"[.!?;:](?=\s)|[。！？；]", window)]
        cut = ends[-1] if ends else window.rfind(" ")
        cut = min(cut, PIECE_LETTERS) if cut > 0 else PIECE_LETTERS
        found.append(left[:cut].strip())
        left = left[cut:].strip()
    return [piece for piece in [*found, left] if re.search(r"\w", piece)]


class Halver:
    TAPS = 95

    def __init__(self):
        n = np.arange(self.TAPS) - self.TAPS // 2
        kernel = 0.46 * np.sinc(0.46 * n) * np.kaiser(self.TAPS, 8.0)
        self.kernel = (kernel / kernel.sum()).astype(np.float32)
        self.buffer = np.zeros(self.TAPS // 2, dtype=np.float32)

    def feed(self, sound: np.ndarray) -> np.ndarray:
        self.buffer = np.concatenate([self.buffer, np.asarray(sound, dtype=np.float32).reshape(-1)])
        if len(self.buffer) < self.TAPS:
            return np.zeros(0, dtype=np.float32)
        out = np.convolve(self.buffer, self.kernel, "valid")[::2]
        self.buffer = self.buffer[2 * len(out) :]
        return out

    def end(self) -> np.ndarray:
        return self.feed(np.zeros(self.TAPS // 2, dtype=np.float32))
