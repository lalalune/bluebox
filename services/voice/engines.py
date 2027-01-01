import asyncio
import copy
import hashlib
import io
import os
import re
import tempfile
import threading
from collections.abc import AsyncIterator, Callable, Iterable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import numpy as np

import audio

VOXCPM_MODEL = "openbmb/VoxCPM2"
VOXCPM_REVISION = "7936080b41163874f38610f46f438e2c0757f9fd"
POCKET_MODEL = "mlx-community/pocket-tts"


class CannotStart(Exception):
    pass


async def from_thread(pool: ThreadPoolExecutor, make: Callable[[], Iterable[np.ndarray]]) -> AsyncIterator[np.ndarray]:
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue = asyncio.Queue()
    stopped = threading.Event()

    def run() -> None:
        last: Exception | None = None
        try:
            for part in make():
                if stopped.is_set():
                    return
                loop.call_soon_threadsafe(queue.put_nowait, part)
        except Exception as error:
            last = error
        loop.call_soon_threadsafe(queue.put_nowait, last)

    work = loop.run_in_executor(pool, run)
    try:
        while (part := await queue.get()) is not None:
            if isinstance(part, Exception):
                raise part
            yield part
    finally:
        stopped.set()
        await asyncio.shield(work)


class Tone:
    name = "tone"
    streams = 8

    def __init__(self, pause: float = 0.0):
        self.pause = pause
        self.speaking = 0
        self.made = 0

    async def start(self) -> None:
        pass

    async def stop(self) -> None:
        pass

    async def check(self) -> bool:
        return True

    async def prepare(self, clip: bytes) -> float:
        return 150.0 + hashlib.sha256(clip).digest()[0]

    async def speak(self, text: str, voice: float) -> AsyncIterator[np.ndarray]:
        self.speaking += 1
        try:
            step = audio.RATE // 10
            for start in range(0, max(1, round(len(text) * 0.6)) * step, step):
                await asyncio.sleep(self.pause)
                self.made += 1
                when = np.arange(start, start + step) / audio.RATE
                yield (0.2 * np.sin(2 * np.pi * voice * when)).astype(np.float32)
        finally:
            self.speaking -= 1


class Pocket:
    name = "pocket"
    streams = 1

    def __init__(self, source: str = ""):
        self.source = source or POCKET_MODEL
        self.model: Any = None
        self.pool = ThreadPoolExecutor(1, thread_name_prefix="pocket")

    def _load(self) -> None:
        os.environ["HF_HUB_OFFLINE"] = "1"
        from huggingface_hub import try_to_load_from_cache

        folder = Path(self.source).expanduser()
        if not folder.is_dir():
            config = try_to_load_from_cache(self.source, "config.json")
            folder = Path(config).parent if isinstance(config, str) else folder
        if not any(folder.glob("*.safetensors")):
            raise CannotStart("The Pocket-TTS files are not on this computer. Set BLUEBOX_VOICE_MODEL to their folder.")
        from mlx_audio.tts.utils import load_model

        model = load_model(folder)
        if model.sample_rate != audio.RATE or model.mimi.encoder is None:
            raise CannotStart("These Pocket-TTS files cannot copy a voice.")
        self.model = model

    async def start(self) -> None:
        if self.model is None:
            await asyncio.get_running_loop().run_in_executor(self.pool, self._load)

    async def stop(self) -> None:
        self.pool.shutdown(wait=False, cancel_futures=True)

    async def check(self) -> bool:
        return self.model is not None

    def _prepare(self, clip: bytes) -> Any:
        import mlx.core as mx
        from mlx_audio.audio_io import read

        samples, _ = read(
            io.BytesIO(audio.reference(clip)), dtype="float32", sample_rate=self.model.sample_rate, nchannels=1
        )
        state = self.model.get_state_for_audio_prompt(mx.array(np.asarray(samples).reshape(-1)))
        mx.eval([(cache.keys, cache.values) for cache in state["flow_cache"]])
        return state

    async def prepare(self, clip: bytes) -> Any:
        return await asyncio.get_running_loop().run_in_executor(self.pool, self._prepare, clip)

    def speak(self, text: str, voice: Any) -> AsyncIterator[np.ndarray]:
        def make() -> Iterable[np.ndarray]:
            state = {"flow_cache": [copy.copy(cache) for cache in voice["flow_cache"]]}
            for part in self.model.generate_audio_stream(state, text):
                yield np.array(part, dtype=np.float32)

        return from_thread(self.pool, make)


class VoxCpmMac:
    """The production model on an Apple chip, for trying the whole service by hand. About as fast as speech, one voice at a time."""

    name = "voxcpm-mac"
    streams = 1

    def __init__(self, source: str = ""):
        self.source = source
        self.model: Any = None
        self.pool = ThreadPoolExecutor(1, thread_name_prefix="voxcpm-mac")

    def _load(self) -> None:
        os.environ["HF_HUB_OFFLINE"] = "1"
        folder = Path(self.source).expanduser()
        if not self.source or not any(folder.glob("*.safetensors")):
            raise CannotStart("Set BLUEBOX_VOICE_MODEL to the folder with the VoxCPM2 files for Apple chips.")
        from mlx_audio.tts.utils import load_model

        model = load_model(folder)
        if model.sample_rate != 2 * audio.RATE:
            raise CannotStart("This VoxCPM model does not make 48 kHz sound.")
        self.model = model

    async def start(self) -> None:
        if self.model is None:
            await asyncio.get_running_loop().run_in_executor(self.pool, self._load)

    async def stop(self) -> None:
        self.pool.shutdown(wait=False, cancel_futures=True)

    async def check(self) -> bool:
        return self.model is not None

    async def prepare(self, clip: bytes) -> bytes:
        return audio.reference(clip)

    def speak(self, text: str, voice: bytes) -> AsyncIterator[np.ndarray]:
        def make() -> Iterable[np.ndarray]:
            with tempfile.NamedTemporaryFile(suffix=".wav") as file:
                file.write(voice)
                file.flush()
                halver = audio.Halver()
                for part in self.model.generate(spoken(text), ref_audio=file.name, inference_timesteps=10):
                    yield halver.feed(np.array(part.audio, dtype=np.float32))
                yield halver.end()

        return from_thread(self.pool, make)


class VoxCpm:
    name = "voxcpm"
    streams = 8

    def __init__(self, source: str = "", gpu_memory: float = 0.7):
        self.source = source or VOXCPM_MODEL
        self.gpu_memory = gpu_memory
        self.server: Any = None

    async def start(self) -> None:
        from huggingface_hub import snapshot_download
        from nanovllm_voxcpm import VoxCPM

        folder = self.source
        if not Path(folder).is_dir():
            revision = VOXCPM_REVISION if folder == VOXCPM_MODEL else None
            folder = await asyncio.to_thread(snapshot_download, folder, revision=revision)
        self.server = VoxCPM.from_pretrained(
            model=folder,
            devices=[0],
            max_num_batched_tokens=8192,
            max_num_seqs=self.streams,
            gpu_memory_utilization=self.gpu_memory,
        )
        await self.server.wait_for_ready()
        if (await self.server.get_model_info())["output_sample_rate"] != 2 * audio.RATE:
            raise CannotStart("This VoxCPM model does not make 48 kHz sound.")

    async def stop(self) -> None:
        if self.server:
            await self.server.stop()

    async def check(self) -> bool:
        return bool(await self.server.get_model_info())

    async def prepare(self, clip: bytes) -> bytes:
        return await self.server.encode_latents(audio.reference(clip), "wav")

    async def speak(self, text: str, voice: bytes | None) -> AsyncIterator[np.ndarray]:
        halver = audio.Halver()
        made = self.server.generate(
            target_text=spoken(text),
            ref_audio_latents=voice,
            max_generate_length=25 + 2 * len(text),
        )
        try:
            async for part in made:
                yield halver.feed(part)
            yield halver.end()
        finally:
            await made.aclose()


def spoken(text: str) -> str:
    return re.sub(r"^\s*[(（]([^)）]*)[)）]?\s*", r"\1, ", text)
