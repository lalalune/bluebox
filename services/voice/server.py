import asyncio
import hashlib
import hmac
import logging
import os
import secrets
import sys
from collections import OrderedDict
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import aclosing, asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Annotated, Any, Literal

import numpy as np
import uvicorn
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, StringConstraints
from starlette.datastructures import UploadFile
from starlette.exceptions import HTTPException as HttpError
from starlette.formparsers import MultiPartParser

import audio
from engines import CannotStart, Pocket, Tone, VoxCpm, VoxCpmMac
from mark import TEST_SENTENCE, AudioSealMark, NoMark
from store import VOICE_ID, Store

log = logging.getLogger("bluebox.voice")

LOCAL_HOSTS = ("127.0.0.1", "::1", "localhost")
CLIP_BYTES = 10_000_000
CLONE_BODY_BYTES = CLIP_BYTES + 64_000
JSON_BODY_BYTES = 64_000
KEPT_VOICES = 32
KEY_LETTERS = 32

Language = Annotated[str, StringConstraints(pattern=r"^[a-z]{2,3}$")]


@dataclass(frozen=True)
class Settings:
    engine: str
    data: Path
    host: str = "127.0.0.1"
    port: int = 4295
    key: str = ""
    mark: str = "off"
    model: str = ""
    gpu_memory: float = 0.7
    first_sound_seconds: float = 20.0
    speech_seconds: float = 55.0
    wait_seconds: float = 10.0

    @staticmethod
    def read(env: dict[str, str]) -> "Settings":
        engine = env.get("BLUEBOX_VOICE_ENGINE", "")
        home = Path.home() / ".local" / "share" / "bluebox-voice-service"
        try:
            settings = Settings(
                engine=engine,
                data=Path(env.get("BLUEBOX_VOICE_DATA") or home).expanduser(),
                host=env.get("BLUEBOX_VOICE_HOST") or "127.0.0.1",
                port=int(env.get("BLUEBOX_VOICE_PORT") or 4295),
                key=env.get("BLUEBOX_VOICE_KEY", ""),
                mark=env.get("BLUEBOX_VOICE_MARK") or ("audioseal" if engine == "voxcpm" else "off"),
                model=env.get("BLUEBOX_VOICE_MODEL", ""),
                gpu_memory=float(env.get("BLUEBOX_VOICE_GPU_MEMORY") or 0.7),
            )
        except ValueError:
            raise CannotStart("BLUEBOX_VOICE_PORT and BLUEBOX_VOICE_GPU_MEMORY must be numbers.") from None
        settings.check()
        return settings

    def check(self) -> None:
        if self.engine not in ("voxcpm", "voxcpm-mac", "pocket", "tone"):
            raise CannotStart("Set BLUEBOX_VOICE_ENGINE to voxcpm, voxcpm-mac, pocket or tone.")
        if self.mark not in ("audioseal", "off"):
            raise CannotStart("Set BLUEBOX_VOICE_MARK to audioseal or off.")
        if self.key and (len(self.key) < KEY_LETTERS or not self.key.isascii()):
            raise CannotStart(f"BLUEBOX_VOICE_KEY needs at least {KEY_LETTERS} plain letters.")
        if self.host not in LOCAL_HOSTS and not self.key:
            raise CannotStart("Set BLUEBOX_VOICE_KEY before listening beyond this computer.")
        if self.host not in LOCAL_HOSTS and self.engine == "tone":
            raise CannotStart("The tone engine is for tests on this computer only.")


class Broken(Exception):
    pass


class VoiceRef(BaseModel):
    mode: Literal["id"]
    id: Annotated[str, StringConstraints(max_length=64)]


class OutputFormat(BaseModel):
    container: Literal["raw"]
    encoding: Literal["pcm_s16le"]
    sample_rate: Literal[24000]


class Speech(BaseModel):
    transcript: Annotated[str, StringConstraints(min_length=1, max_length=2000)]
    voice: VoiceRef
    output_format: OutputFormat
    language: Language | None = None


class Slots:
    def __init__(self, streams: int, wait_seconds: float):
        self.room = asyncio.Semaphore(streams)
        self.waiting = 0
        self.most_waiting = 2 * streams
        self.wait_seconds = wait_seconds

    @asynccontextmanager
    async def one(self) -> AsyncIterator[None]:
        if self.room.locked() and self.waiting >= self.most_waiting:
            raise HTTPException(503, "busy", {"Retry-After": "2"})
        self.waiting += 1
        try:
            await asyncio.wait_for(self.room.acquire(), self.wait_seconds)
        except TimeoutError:
            raise HTTPException(503, "busy", {"Retry-After": "2"}) from None
        finally:
            self.waiting -= 1
        try:
            yield
        finally:
            self.room.release()


class Guard:
    def __init__(self, app: Any, key: str):
        self.app = app
        self.key = hashlib.sha256(key.encode()).digest() if key else None

    def allowed(self, headers: dict[bytes, bytes]) -> bool:
        if self.key is None:
            host = headers.get(b"host", b"").decode("latin-1").rsplit(":", 1)[0].strip("[]")
            return host in LOCAL_HOSTS and b"origin" not in headers
        scheme, _, given = headers.get(b"authorization", b"").partition(b" ")
        same = hmac.compare_digest(hashlib.sha256(given.strip()).digest(), self.key)
        return same and scheme.lower() == b"bearer"

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope["type"] == "lifespan":
            return await self.app(scope, receive, send)
        if scope["type"] != "http":
            return
        headers = dict(scope["headers"])
        if not self.allowed(headers):
            return await problem(401, "unauthorized")(scope, receive, send)
        limit = CLONE_BODY_BYTES if scope["path"] == "/voices/clone" else JSON_BODY_BYTES
        length = headers.get(b"content-length", b"0")
        if not length.isdigit() or int(length) > limit:
            return await problem(413, "too big")(scope, receive, send)
        seen = 0

        async def counted() -> Any:
            nonlocal seen
            message = await receive()
            seen += len(message.get("body", b""))
            if seen > limit:
                raise HTTPException(413, "too big")
            return message

        await self.app(scope, counted, send)


class Sound(StreamingResponse):
    def __init__(self, first: bytes, rest: AsyncIterator[bytes], seconds: float):
        async def whole() -> AsyncIterator[bytes]:
            yield first
            async for part in rest:
                yield part

        super().__init__(whole(), media_type="audio/pcm", headers={"x-sample-rate": str(audio.RATE)})
        self.rest = rest
        self.seconds = seconds

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        try:
            async with asyncio.timeout(self.seconds):
                await super().__call__(scope, receive, send)
        except Exception as error:
            log.error("speech broke off (%s)", type(error).__name__)
            raise Broken from None
        finally:
            await self.body_iterator.aclose()
            await self.rest.aclose()


def problem(status: int, error: str, headers: Any = None, **more: Any) -> JSONResponse:
    return JSONResponse({"error": error, **more}, status, headers)


class Service:
    def __init__(self, settings: Settings, engine: Any, mark: Any):
        self.settings = settings
        self.engine = engine
        self.mark = mark
        self.store = Store(settings.data)
        self.slots = Slots(engine.streams, settings.wait_seconds)
        self.voices: OrderedDict[str, Any] = OrderedDict()
        self.making: set[str] = set()

    async def start(self) -> None:
        await self.mark.start(self.engine.streams)
        await self.engine.start()
        if self.mark.name != "off":
            await self.mark.prove(await self.test_sound())

    async def test_sound(self) -> np.ndarray:
        voice = None
        if self.engine.name != "voxcpm":
            seconds = np.arange(10 * audio.RATE) / audio.RATE
            voice = await self.engine.prepare(audio.to_wav(8000 * np.sin(1200 * seconds), audio.RATE))
        return np.concatenate([part async for part in self.engine.speak(TEST_SENTENCE, voice)])

    def keep(self, voice_id: str, voice: Any) -> None:
        self.voices[voice_id] = voice
        self.voices.move_to_end(voice_id)
        while len(self.voices) > KEPT_VOICES:
            self.voices.popitem(last=False)

    async def voice(self, voice_id: str) -> Any:
        voice = self.voices.get(voice_id)
        if voice is None:
            clip = await asyncio.to_thread(self.store.load, voice_id)
            if clip is None:
                raise HTTPException(404, "unknown voice")
            voice = await self.engine.prepare(clip)
        if not self.store.exists(voice_id):
            raise HTTPException(404, "unknown voice")
        self.keep(voice_id, voice)
        return voice

    async def copy(self, voice_id: str, clip: bytes, has_left: Callable[[], Awaitable[bool]]) -> None:
        if voice_id in self.making or self.store.exists(voice_id):
            raise HTTPException(409, "this voice is there already")
        self.making.add(voice_id)
        try:
            async with self.slots.one():
                voice = await asyncio.wait_for(self.engine.prepare(clip), self.settings.first_sound_seconds)
            if await has_left():
                raise HTTPException(499, "the caller left")
            if voice_id in self.making:
                await asyncio.to_thread(self.store.save, voice_id, clip)
            if voice_id not in self.making:
                await asyncio.to_thread(self.store.remove, voice_id)
                raise HTTPException(410, "this voice was deleted")
            self.keep(voice_id, voice)
        finally:
            self.making.discard(voice_id)

    async def remove(self, voice_id: str) -> None:
        self.making.discard(voice_id)
        await asyncio.to_thread(self.store.remove, voice_id)
        self.voices.pop(voice_id, None)

    async def engine_sound(self, text: list[str], voice: Any) -> AsyncIterator[np.ndarray]:
        for piece in text:
            async with aclosing(self.engine.speak(piece, voice)) as made:
                async for part in made:
                    yield part

    async def speech(self, text: list[str], voice_id: str) -> AsyncIterator[bytes]:
        async with self.slots.one():
            voice = await self.voice(voice_id)
            async with (
                aclosing(self.engine_sound(text, voice)) as made,
                aclosing(self.mark.apply(made)) as marked,
            ):
                async for part in marked:
                    if len(part):
                        yield audio.to_pcm(part)


async def first_sound(request: Request, sound: AsyncIterator[bytes], seconds: float) -> bytes | None:
    first = asyncio.ensure_future(anext(sound))
    try:
        async with asyncio.timeout(seconds):
            while not (await asyncio.wait([first], timeout=0.1))[0]:
                if await request.is_disconnected():
                    return None
        return first.result()
    finally:
        if not first.done() or first.exception():
            first.cancel()
            await asyncio.wait([first])
            await sound.aclose()


def create_app(settings: Settings, engine: Any = None, mark: Any = None) -> FastAPI:
    settings.check()
    makers = {
        "tone": Tone,
        "pocket": lambda: Pocket(settings.model),
        "voxcpm-mac": lambda: VoxCpmMac(settings.model),
        "voxcpm": lambda: VoxCpm(settings.model, settings.gpu_memory),
    }
    service = Service(
        settings, engine or makers[settings.engine](), mark or (NoMark() if settings.mark == "off" else AudioSealMark())
    )
    MultiPartParser.spool_max_size = CLONE_BODY_BYTES

    @asynccontextmanager
    async def life(_: FastAPI) -> AsyncIterator[None]:
        try:
            await service.start()
            yield
        finally:
            await service.engine.stop()

    app = FastAPI(lifespan=life, openapi_url=None)
    app.add_middleware(Guard, key=settings.key)

    @app.exception_handler(HttpError)
    async def refused(_: Request, error: HttpError) -> Response:
        return problem(error.status_code, str(error.detail), error.headers)

    @app.exception_handler(RequestValidationError)
    async def wrong(_: Request, error: RequestValidationError) -> Response:
        fields = sorted({".".join(str(step) for step in item["loc"][1:]) for item in error.errors()})
        return problem(422, "bad request", fields=[field for field in fields if not field.isdigit()])

    @app.exception_handler(audio.BadClip)
    async def bad_clip(_: Request, error: audio.BadClip) -> Response:
        return problem(422, "bad clip", why=error.why)

    @app.get("/health")
    async def health() -> Response:
        try:
            ok = await asyncio.wait_for(service.engine.check(), 5)
        except Exception:
            ok = False
        body = {"ok": ok, "engine": service.engine.name, "sample_rate": audio.RATE, "mark": service.mark.name}
        return JSONResponse(body, 200 if ok else 503)

    @app.post("/voices/clone")
    async def clone(request: Request) -> dict[str, str]:
        async with request.form(max_files=1, max_fields=5) as form:
            clip, name, language = form.get("clip"), form.get("name", ""), form.get("language", "en")
            voice_id = form.get("id") or secrets.token_hex(16)
            if not isinstance(clip, UploadFile) or not isinstance(name, str) or not isinstance(language, str):
                raise HTTPException(422, "bad request")
            if len(name) > 200 or not (2 <= len(language) <= 3 and language.isalpha() and language.islower()):
                raise HTTPException(422, "bad request")
            if not isinstance(voice_id, str) or not VOICE_ID.fullmatch(voice_id):
                raise HTTPException(422, "bad request")
            data = await clip.read(CLIP_BYTES + 1)
        if len(data) > CLIP_BYTES:
            raise HTTPException(413, "too big")
        clean = await asyncio.to_thread(audio.clean_clip, data)
        try:
            await service.copy(voice_id, clean, request.is_disconnected)
            return {"id": voice_id}
        except HTTPException:
            raise
        except Exception as error:
            log.error("copying a voice failed (%s)", type(error).__name__)
            raise HTTPException(500, "the voice could not be copied") from None

    @app.delete("/voices/{voice_id}", status_code=204)
    async def delete(voice_id: str) -> Response:
        await service.remove(voice_id)
        return Response(status_code=204)

    @app.post("/tts/bytes")
    async def speak(request: Request, speech: Speech) -> Response:
        if not service.store.exists(speech.voice.id):
            raise HTTPException(404, "unknown voice")
        text = audio.pieces(speech.transcript)
        if not text:
            raise HTTPException(422, "nothing to say")
        sound = service.speech(text, speech.voice.id)
        try:
            first = await first_sound(request, sound, settings.first_sound_seconds)
        except HTTPException:
            raise
        except (Exception, StopAsyncIteration) as error:
            log.error("no sound was made (%s)", type(error).__name__)
            raise HTTPException(500, "no sound was made") from None
        if first is None:
            return Response(status_code=499)
        return Sound(first, sound, settings.speech_seconds)

    return app


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
    try:
        settings = Settings.read(dict(os.environ))
        app = create_app(settings)
    except CannotStart as error:
        sys.exit(str(error))
    os.environ.pop("BLUEBOX_VOICE_KEY", None)
    uvicorn.run(app, host=settings.host, port=settings.port, access_log=False, server_header=False)


if __name__ == "__main__":
    main()
