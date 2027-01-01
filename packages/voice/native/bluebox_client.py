"""What the Bluebox voice scripts share: requests to the voice API, WAV reading, sound devices and clean JSON output."""

from __future__ import annotations

import io
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import wave
from typing import Any, NamedTuple

CARTESIA_VERSION = "2026-08-14"
MAX_RESPONSE_BYTES = 20 * 1024 * 1024
MAX_ERROR_BYTES = 1024 * 1024

_OUTPUT_LOCK = threading.Lock()
_json_output: Any = None


class Answer(NamedTuple):
    status: int
    headers: dict[str, str]
    body: bytes
    ms: float


class Speech(NamedTuple):
    wav: bytes
    engine: str
    server_ms: float
    client_ms: float


class Heard(NamedTuple):
    text: str
    engine: str
    server_ms: float
    client_ms: float


class _NoRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_args: Any) -> None:
        return None


_opener = urllib.request.build_opener(_NoRedirects())


def _require(module: str) -> Any:
    try:
        return __import__(module)
    except ImportError as exc:
        raise RuntimeError(
            f"{module} is required ({exc}). Run with Bluebox's Python venv (~/.bluebox/venv/bin/python)."
        ) from exc


def require_numpy() -> Any:
    return _require("numpy")


def require_sounddevice() -> Any:
    try:
        return _require("sounddevice")
    except OSError as exc:
        raise RuntimeError(
            "Bluebox cannot use your microphone and loudspeaker, because PortAudio is missing. "
            "On Debian or Ubuntu run: sudo apt install libportaudio2"
        ) from exc


def isolate_json_output() -> None:
    """Keep fd 1 for JSON only and send what C libraries such as PortAudio print to stderr."""
    global _json_output
    if _json_output is not None:
        return
    try:
        own_fd = os.dup(1)
        os.dup2(2, 1)
        _json_output = os.fdopen(own_fd, "w", encoding="utf-8", buffering=1)
    except OSError:
        _json_output = sys.stdout


def emit_json(payload: dict[str, Any]) -> None:
    target = _json_output if _json_output is not None else sys.stdout
    with _OUTPUT_LOCK:
        target.write(json.dumps(payload, separators=(",", ":"), ensure_ascii=False) + "\n")
        target.flush()


def _read_bounded(stream: Any, max_bytes: int) -> bytes:
    body = stream.read(max_bytes + 1)
    if len(body) > max_bytes:
        raise RuntimeError(f"HTTP response exceeded maximum size ({max_bytes} bytes)")
    return body


def request(
    url: str,
    body: bytes | None = None,
    headers: dict[str, str] | None = None,
    *,
    method: str = "POST",
    timeout: float = 45.0,
) -> Answer:
    if urllib.parse.urlparse(url).scheme not in {"http", "https"}:
        raise ValueError(f"Unsupported URL: {url!r}")
    started = time.perf_counter()
    try:
        res = _opener.open(urllib.request.Request(url, data=body, headers=headers or {}, method=method), timeout=timeout)
        max_bytes = MAX_RESPONSE_BYTES
    except urllib.error.HTTPError as err:
        res, max_bytes = err, MAX_ERROR_BYTES
    with res:
        raw = _read_bounded(res, max_bytes)
        return Answer(
            int(res.status),
            {key.lower(): value for key, value in res.headers.items()},
            raw,
            (time.perf_counter() - started) * 1000.0,
        )


def _ask_voice(what: str, url: str, body: bytes, headers: dict[str, str], api_key: str | None) -> Answer:
    if api_key and api_key.strip():
        headers = {**headers, "X-API-Key": api_key.strip()}
    answer = request(url, body, headers)
    if answer.status != 200:
        detail = answer.body[:300].decode("utf-8", errors="replace").strip()
        try:
            said = json.loads(answer.body.decode("utf-8")).get("message")
        except (ValueError, AttributeError):
            said = None
        if isinstance(said, str) and said.strip():
            raise RuntimeError(said.strip())
        raise RuntimeError(f"{what} request failed HTTP {answer.status}: {detail or 'no error body'}")
    return answer


def synthesize(
    base_url: str,
    text: str,
    *,
    voice_id: str,
    model_id: str | None = None,
    sample_rate: int = 24000,
    api_key: str | None = None,
) -> Speech:
    payload: dict[str, Any] = {
        "transcript": text,
        "voice": {"mode": "id", "id": voice_id},
        "output_format": {"container": "wav", "encoding": "pcm_s16le", "sample_rate": sample_rate},
    }
    if model_id and model_id.strip():
        payload["model_id"] = model_id.strip()
    answer = _ask_voice(
        "TTS",
        f"{base_url.rstrip('/')}/tts/bytes",
        json.dumps(payload).encode("utf-8"),
        {"Content-Type": "application/json", "Cartesia-Version": CARTESIA_VERSION},
        api_key,
    )
    server_ms = float(answer.headers.get("x-bluebox-latency-ms", answer.ms))
    return Speech(answer.body, answer.headers.get("x-bluebox-engine", model_id or "unknown"), server_ms, answer.ms)


def transcribe(
    base_url: str,
    wav: bytes,
    *,
    model: str,
    language: str = "en",
    api_key: str | None = None,
) -> Heard:
    query = urllib.parse.urlencode({"model": model, "language": language})
    answer = _ask_voice(
        "STT", f"{base_url.rstrip('/')}/stt/transcribe?{query}", wav, {"Content-Type": "audio/wav"}, api_key
    )
    data = json.loads(answer.body.decode("utf-8"))
    if not isinstance(data, dict):
        raise RuntimeError("Invalid JSON object returned by STT endpoint.")
    server_ms = float(data.get("latencyMs", data.get("latency_ms", answer.ms)))
    return Heard(str(data.get("text", "")).strip(), str(data.get("engine", model)), server_ms, answer.ms)


def transcribe_hosted(base_url: str, wav: bytes, *, language: str = "en", api_key: str | None = None) -> Heard:
    edge = f"bluebox{os.urandom(12).hex()}"
    head = (
        f'--{edge}\r\nContent-Disposition: form-data; name="language"\r\n\r\n{language}\r\n'
        f'--{edge}\r\nContent-Disposition: form-data; name="file"; filename="said.wav"\r\nContent-Type: audio/wav\r\n\r\n'
    )
    answer = _ask_voice(
        "Listening",
        f"{base_url.rstrip('/')}/v1/audio/transcriptions",
        head.encode("ascii") + wav + f"\r\n--{edge}--\r\n".encode("ascii"),
        {"Content-Type": f"multipart/form-data; boundary={edge}"},
        api_key,
    )
    return Heard(str(json.loads(answer.body.decode("utf-8")).get("text", "")).strip(), "hosted", answer.ms, answer.ms)


def decode_wav(raw: bytes) -> tuple[Any, int]:
    """Read a sound file as mono float32 samples and their rate."""
    np = require_numpy()
    if raw[:4] == b"RIFF":
        try:
            with wave.open(io.BytesIO(raw), "rb") as wf:
                rate = int(wf.getframerate())
                channels = int(wf.getnchannels())
                width = int(wf.getsampwidth())
                frames = wf.readframes(wf.getnframes())
            if width == 2:
                samples = np.frombuffer(frames, dtype="<i2").astype(np.float32) / 32768.0
            elif width == 4:
                samples = np.frombuffer(frames, dtype="<i4").astype(np.float32) / 2147483648.0
            elif width == 1:
                samples = (np.frombuffer(frames, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
            else:
                raise ValueError(f"Unsupported WAV sample width: {width}")
            if channels > 1:
                samples = samples.reshape(-1, channels).mean(axis=1)
            return np.asarray(samples, dtype=np.float32), rate
        except Exception:
            pass
    try:
        import soundfile as sf

        samples, rate = sf.read(io.BytesIO(raw), dtype="float32", always_2d=False)
        if samples.ndim > 1:
            samples = samples.mean(axis=1)
        return np.asarray(samples, dtype=np.float32), int(rate)
    except Exception as exc:
        raise RuntimeError(f"Failed to decode audio WAV bytes: {exc}") from exc


def resolve_device(query: str, *, need_input: bool = False, need_output: bool = False) -> tuple[int, dict[str, Any]]:
    audio = require_sounddevice()
    target = query.strip()
    if target.lower() == "default":
        info = audio.query_devices(kind="input" if need_input else "output")
        return int(info["index"]), info
    usable = [
        (idx, dev)
        for idx, dev in enumerate(audio.query_devices())
        if (not need_input or int(dev.get("max_input_channels", 0)) > 0)
        and (not need_output or int(dev.get("max_output_channels", 0)) > 0)
    ]
    low = target.lower()
    for matches in (
        lambda idx, name: str(idx) == target,
        lambda _idx, name: name == target,
        lambda _idx, name: name.lower() == low,
        lambda _idx, name: low in name.lower(),
    ):
        for idx, dev in usable:
            if matches(idx, str(dev.get("name", ""))):
                return idx, dev
    available = ", ".join(
        f"{idx}:{dev.get('name')} (in={dev.get('max_input_channels')},out={dev.get('max_output_channels')})"
        for idx, dev in usable
    )
    kind = "input" if need_input else "output" if need_output else "audio"
    raise RuntimeError(f"CoreAudio {kind} device not found: {query!r}. Available: {available or 'none'}")
