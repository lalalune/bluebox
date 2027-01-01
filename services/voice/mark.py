import asyncio
import copy
from collections.abc import AsyncIterator, Callable
from typing import Any

import numpy as np

from engines import CannotStart

MESSAGE = [0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0]
TEST_SENTENCE = "This sound was made by a computer. It is a short test, spoken once before the service opens."


async def finished(work: Callable[[np.ndarray], np.ndarray], sound: np.ndarray) -> np.ndarray:
    task = asyncio.ensure_future(asyncio.to_thread(work, sound))
    try:
        return await asyncio.shield(task)
    except asyncio.CancelledError:
        await asyncio.wait([task])
        raise


class NoMark:
    name = "off"

    async def start(self, streams: int) -> None:
        pass

    async def prove(self, sound: np.ndarray) -> None:
        pass

    async def apply(self, sound: AsyncIterator[np.ndarray]) -> AsyncIterator[np.ndarray]:
        async for part in sound:
            yield part


class AudioSealMark:
    name = "audioseal"

    def __init__(self, load: Callable[[], tuple[Any, Any]] | None = None):
        self.load = load or load_audioseal
        self.free: list[Any] = []
        self.detector: Any = None

    async def start(self, streams: int) -> None:
        try:
            generator, self.detector = await asyncio.to_thread(self.load)
            self.free = [generator, *(copy.deepcopy(generator) for _ in range(streams - 1))]
        except Exception as error:
            raise CannotStart(f"The AI mark could not be loaded ({type(error).__name__}).") from error

    async def prove(self, sound: np.ndarray) -> None:
        async def once() -> AsyncIterator[np.ndarray]:
            yield sound

        marked = np.concatenate([part async for part in self.apply(once())])
        found = await asyncio.to_thread(self.detector, marked)
        plain = await asyncio.to_thread(self.detector, sound)
        if not (found > 0.5 > plain):
            raise CannotStart("The AI mark could not be found again in marked sound.")

    async def apply(self, sound: AsyncIterator[np.ndarray]) -> AsyncIterator[np.ndarray]:
        generator = self.free.pop()
        frame = generator.frame_size
        rest = np.zeros(0, dtype=np.float32)
        try:
            with generator.session() as mark:
                async for part in sound:
                    rest = np.concatenate([rest, part])
                    whole = len(rest) // frame * frame
                    if whole:
                        yield await finished(mark, rest[:whole])
                        rest = rest[whole:]
                if len(rest):
                    padded = np.pad(rest, (0, frame - len(rest)))
                    yield (await finished(mark, padded))[: len(rest)]
        finally:
            self.free.append(generator)


class Generator:
    def __init__(self, model: Any, device: str):
        self.model = model
        self.device = device
        self.frame_size = model.frame_size

    def session(self) -> "Session":
        return Session(self)


class Session:
    def __init__(self, owner: Generator):
        self.owner = owner

    def __enter__(self) -> Callable[[np.ndarray], np.ndarray]:
        self.state = self.owner.model.streaming(batch_size=1)
        self.state.__enter__()
        return self.mark

    def __exit__(self, *error: Any) -> None:
        self.state.__exit__(*error)

    def mark(self, sound: np.ndarray) -> np.ndarray:
        import torch

        with torch.no_grad():
            wave = torch.from_numpy(sound).to(self.owner.device)[None, None]
            message = torch.tensor([MESSAGE], dtype=torch.int32, device=self.owner.device)
            return self.owner.model(wave, message=message, alpha=1.0)[0, 0].float().cpu().numpy()


def load_audioseal() -> tuple[Any, Any]:
    import torch
    from audioseal import AudioSeal

    device = "cuda" if torch.cuda.is_available() else "cpu"
    generator = AudioSeal.load_generator("audioseal_wm_streaming").to(device).eval()
    detector = AudioSeal.load_detector("audioseal_detector_streaming").to(device).eval()

    def detect(sound: np.ndarray) -> float:
        with torch.no_grad():
            found, _ = detector.detect_watermark(torch.from_numpy(sound).to(device)[None, None])
        return float(found)

    return Generator(generator, device), detect
