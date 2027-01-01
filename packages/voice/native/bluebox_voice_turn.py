#!/usr/bin/env python3
"""Bluebox single-turn voice helper for in-chat AI agents (`bluebox talk --once`).

Speaks an optional prompt via `/tts/bytes`, optionally captures a single user
utterance via speech-band (250-3600 Hz) adaptive VAD, has it written down, and
emits exactly one JSON object on stdout. With `--hosted` the address is the
hosted service, otherwise a voice worker on this computer.
"""

from __future__ import annotations

import argparse
import collections
import io
import ipaddress
import math
import os
import re
import signal
import sys
import time
import urllib.parse
import wave
from typing import Any

from bluebox_client import (
    decode_wav,
    emit_json,
    isolate_json_output,
    require_numpy,
    require_sounddevice,
    resolve_device,
    synthesize,
    transcribe,
    transcribe_hosted,
)

DEFAULT_VOICE_URL = os.environ.get("BLUEBOX_VOICE_URL", "http://127.0.0.1:4291")
DEFAULT_VOICE_ID = "af_heart"
DEFAULT_MODEL_ID = "kokoro"
DEFAULT_STT_MODEL = "parakeet-v3"
DEFAULT_API_KEY_ENV = "BLUEBOX_API_KEY"
SAFE_ENV_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
BLOCKED_HOSTS = frozenset({
    "0.0.0.0",
    "::",
    "fd00:ec2::254",
    "metadata.google.internal",
    "metadata.goog",
})

class ValidationError(ValueError):
    """Raised when CLI flags, URLs, or numeric parameters fail validation."""


def validate_voice_url(raw: str) -> str:
    trimmed = raw.strip()
    if not trimmed:
        raise ValidationError("Voice URL must be non-empty.")
    if any(ch in trimmed for ch in ("\r", "\n", "\x00")):
        raise ValidationError("Voice URL must not contain control characters.")
    parsed = urllib.parse.urlparse(trimmed)
    if parsed.scheme not in ("http", "https"):
        raise ValidationError(f"Voice URL must use http:// or https:// (got {parsed.scheme!r}).")
    if parsed.username or parsed.password:
        raise ValidationError("Voice URL must not contain embedded credentials.")
    hostname = (parsed.hostname or "").strip().lower().strip("[]")
    if not hostname:
        raise ValidationError(f"Voice URL must specify a host: {raw!r}.")
    try:
        _ = parsed.port
    except ValueError as exc:
        raise ValidationError(f"Voice URL has an invalid port: {raw!r}.") from exc
    if hostname in BLOCKED_HOSTS or hostname.startswith("169.254.") or hostname.startswith("fe80:"):
        raise ValidationError(f"Voice URL host {hostname!r} is blocked (link-local/metadata range).")
    try:
        ip_obj = ipaddress.ip_address(hostname)
    except ValueError:
        ip_obj = None
    if ip_obj is not None and (ip_obj.is_link_local or ip_obj.is_unspecified or ip_obj.is_multicast):
        raise ValidationError(f"Voice URL IP {hostname!r} is blocked.")
    return trimmed.rstrip("/")


def _validate_range(name: str, value: float, min_val: float, max_val: float) -> float:
    if not math.isfinite(value) or value < min_val or value > max_val:
        raise ValidationError(f"Invalid {name} ({value!r}): expected a finite number between {min_val} and {max_val}.")
    return float(value)


def _read_api_key(env_name: str | None) -> str | None:
    if not env_name:
        return None
    cleaned = env_name.strip()
    if not cleaned:
        return None
    if not SAFE_ENV_NAME_RE.fullmatch(cleaned):
        raise ValidationError(f"Invalid --api-key-env variable name {env_name!r}.")
    secret = os.environ.get(cleaned, "").strip()
    return secret or None


def _sanitize_error(message: str, api_key: str | None) -> str:
    clean = message.strip()
    if api_key:
        clean = clean.replace(api_key, "[REDACTED]")
    return clean or "Voice turn failed."


def make_chime(freqs: list[tuple[float, float]], sample_rate: int = 24000, amp: float = 0.12) -> Any:
    numpy = require_numpy()
    parts = []
    for freq, dur in freqs:
        n = int(sample_rate * dur)
        t = numpy.arange(n, dtype=numpy.float32) / sample_rate
        env = numpy.minimum(1.0, t / 0.008) * numpy.minimum(1.0, (dur - t) / 0.012)
        env = numpy.clip(env, 0.0, 1.0)
        parts.append((numpy.sin(2.0 * math.pi * freq * t) * env * amp).astype(numpy.float32))
    return numpy.concatenate(parts) if parts else numpy.zeros(0, dtype=numpy.float32)


def play_float32(samples: Any, sample_rate: int, output_device: int | None = None) -> None:
    if samples.size == 0:
        return
    audio = require_sounddevice()
    audio.play(samples, samplerate=sample_rate, device=output_device, blocking=True)


def speech_band_rms(mono: Any, sample_rate: int) -> float:
    numpy = require_numpy()
    if mono.size == 0:
        return 0.0
    spec = numpy.fft.rfft(mono * numpy.hanning(mono.size))
    freqs = numpy.fft.rfftfreq(mono.size, d=1.0 / sample_rate)
    mask = (freqs >= 250.0) & (freqs <= 3600.0)
    if not numpy.any(mask):
        return 0.0
    band_power = float(numpy.sum(numpy.abs(spec[mask]) ** 2)) / (mono.size * mono.size)
    return math.sqrt(band_power * 2.0)


def listen_utterance(
    *,
    input_device: int | None = None,
    output_device: int | None = None,
    sample_rate: int = 16000,
    wait_timeout: float = 25.0,
    silence_ms: float = 1750.0,
    max_speech_sec: float = 20.0,
    chime: bool = True,
) -> tuple[bytes | None, float, bool, dict[str, float]]:
    numpy = require_numpy()
    audio_mod = require_sounddevice()
    silence_secs = silence_ms / 1000.0
    block_ms = 30
    block_size = int(sample_rate * block_ms / 1000)
    pre_roll: collections.deque[Any] = collections.deque(maxlen=max(1, int(0.45 * 1000 / block_ms)))
    frames: list[Any] = []

    if chime:
        play_float32(make_chime([(660.0, 0.045), (880.0, 0.055)]), 24000, output_device=output_device)
        time.sleep(0.14)

    ambient_samples: list[float] = []
    threshold = 0.010
    speaking = False
    consecutive_loud = 0
    speech_started_at = 0.0
    last_voice_at = 0.0
    peak_band = 0.0
    listen_started_at = time.perf_counter()

    with audio_mod.InputStream(
        samplerate=sample_rate,
        channels=1,
        dtype="float32",
        blocksize=block_size,
        device=input_device,
    ) as stream:
        while True:
            chunk, _overflow = stream.read(block_size)
            mono = chunk[:, 0].copy()
            band = speech_band_rms(mono, sample_rate)
            peak_band = max(peak_band, band)
            now = time.perf_counter()

            if not speaking:
                if len(ambient_samples) < 12:
                    ambient_samples.append(band)
                    if len(ambient_samples) == 12:
                        p85 = float(numpy.percentile(ambient_samples, 85))
                        threshold = max(0.0085, p85 * 2.2 + 0.003)
                pre_roll.append(mono)
                if len(ambient_samples) >= 12:
                    if band >= threshold:
                        consecutive_loud += 1
                    else:
                        consecutive_loud = 0
                    if consecutive_loud >= 3:
                        speaking = True
                        speech_started_at = now
                        last_voice_at = now
                        frames.extend(pre_roll)
                        pre_roll.clear()
                    elif now - listen_started_at >= wait_timeout:
                        return None, 0.0, True, {"threshold": round(threshold, 4), "peakBand": round(peak_band, 4)}
            else:
                frames.append(mono)
                if band >= threshold * 0.78:
                    last_voice_at = now
                if (now - last_voice_at >= silence_secs) or (now - speech_started_at >= max_speech_sec):
                    break

    speech_ms = round((time.perf_counter() - speech_started_at) * 1000.0, 1)
    if chime:
        play_float32(make_chime([(740.0, 0.04), (520.0, 0.045)]), 24000, output_device=output_device)

    audio = numpy.concatenate(frames)
    pcm16 = numpy.clip(audio * 32767.0, -32768.0, 32767.0).astype("<i2")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm16.tobytes())
    return buf.getvalue(), speech_ms, False, {"threshold": round(threshold, 4), "peakBand": round(peak_band, 4)}


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="bluebox_voice_turn.py",
        description="Single-turn Bluebox voice helper: says a text, listens for one answer and writes it down.",
    )
    parser.add_argument("--say", default="", help="Optional text to speak via Bluebox TTS before listening")
    parser.add_argument("--listen", action="store_true", help="Record one user utterance and write it down")
    parser.add_argument("--voice", default=DEFAULT_VOICE_ID, help=f"Voice ID (default {DEFAULT_VOICE_ID})")
    parser.add_argument("--model", default=DEFAULT_MODEL_ID, help=f"TTS model ID (default {DEFAULT_MODEL_ID})")
    parser.add_argument(
        "--voice-url",
        default=DEFAULT_VOICE_URL,
        help=f"Bluebox voice daemon URL (default {DEFAULT_VOICE_URL})",
    )
    parser.add_argument("--input", dest="input_device", default=None, help="Optional CoreAudio input device name/index")
    parser.add_argument(
        "--output",
        dest="output_device",
        default=None,
        help="Optional CoreAudio output device name/index",
    )
    parser.add_argument("--wait-timeout", type=float, default=25.0, help="Seconds to wait for speech start (default 25)")
    parser.add_argument("--silence-ms", type=float, default=1750.0, help="Trailing silence in ms to end utterance (default 1750)")
    parser.add_argument("--max-speech-sec", type=float, default=20.0, help="Maximum single utterance seconds (default 20)")
    parser.add_argument("--no-chime", action="store_true", help="Disable open/close listening chimes")
    parser.add_argument("--hosted", action="store_true", help="The voice URL is the hosted service, not a voice worker on this computer")
    parser.add_argument(
        "--api-key-env",
        nargs="?",
        const=DEFAULT_API_KEY_ENV,
        default=DEFAULT_API_KEY_ENV,
        help=f"Environment variable holding optional Bluebox API key (default {DEFAULT_API_KEY_ENV})",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    def _handle_sigterm(_signum: int, _frame: Any) -> None:
        raise KeyboardInterrupt()

    signal.signal(signal.SIGTERM, _handle_sigterm)

    parser = _build_parser()
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:
        code = int(exc.code) if isinstance(exc.code, int) else 2
        if code != 0:
            emit_json({"ok": False, "error": "Invalid command-line arguments."})
        return code

    isolate_json_output()

    api_key: str | None = None
    try:
        voice_url = validate_voice_url(args.voice_url)
        wait_timeout = _validate_range("--wait-timeout", args.wait_timeout, 0.5, 300.0)
        silence_ms = _validate_range("--silence-ms", args.silence_ms, 100.0, 30000.0)
        max_speech_sec = _validate_range("--max-speech-sec", args.max_speech_sec, 1.0, 300.0)
        api_key = _read_api_key(args.api_key_env)

        say_text = args.say.strip()
        if not say_text and not args.listen:
            raise ValidationError("Provide --say <text> and/or --listen.")

        voice_id = args.voice.strip() or DEFAULT_VOICE_ID
        model_id = args.model.strip() or DEFAULT_MODEL_ID
        out_dev = resolve_device(args.output_device, need_output=True)[0] if args.output_device else None
        in_dev = resolve_device(args.input_device, need_input=True)[0] if args.input_device else None

        result: dict[str, Any] = {"ok": True, "voice": voice_id, "model": model_id}

        if say_text:
            speech = synthesize(voice_url, say_text, voice_id=voice_id, model_id=None if args.hosted else model_id, api_key=api_key)
            play_float32(*decode_wav(speech.wav), output_device=out_dev)
            result["ttsLatencyMs"] = round(speech.client_ms, 1)
            result["ttsEngine"] = "hosted" if args.hosted else speech.engine
            if args.listen:
                time.sleep(0.18)

        if args.listen:
            wav_bytes, speech_ms, timed_out, vad_stats = listen_utterance(
                input_device=in_dev,
                output_device=out_dev,
                wait_timeout=wait_timeout,
                silence_ms=silence_ms,
                max_speech_sec=max_speech_sec,
                chime=not args.no_chime,
            )
            result["speechMs"] = speech_ms
            result["timedOut"] = timed_out
            result["vad"] = vad_stats
            if wav_bytes:
                heard = (
                    transcribe_hosted(voice_url, wav_bytes, api_key=api_key)
                    if args.hosted
                    else transcribe(voice_url, wav_bytes, model=DEFAULT_STT_MODEL, api_key=api_key)
                )
                result["heard"] = heard.text
                result["sttLatencyMs"] = round(heard.server_ms, 1)
                result["sttEngine"] = heard.engine
            else:
                result["heard"] = ""

        emit_json(result)
        return 0
    except ValidationError as exc:
        emit_json({"ok": False, "error": _sanitize_error(str(exc), api_key)})
        return 2
    except KeyboardInterrupt:
        emit_json({"ok": False, "error": "Voice turn interrupted."})
        return 130
    except Exception as exc:
        emit_json({"ok": False, "error": _sanitize_error(str(exc), api_key)})
        return 1


if __name__ == "__main__":
    sys.exit(main())
