import os
import re
from pathlib import Path

VOICE_ID = re.compile(r"[0-9a-f]{32}")


class Store:
    def __init__(self, folder: Path):
        self.folder = folder / "voices"
        self.folder.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.folder.chmod(0o700)
        for part in self.folder.glob("*.part"):
            part.unlink(missing_ok=True)

    def path(self, voice_id: str) -> Path | None:
        return self.folder / f"{voice_id}.wav" if VOICE_ID.fullmatch(voice_id) else None

    def save(self, voice_id: str, clip: bytes) -> None:
        part = self.folder / f"{voice_id}.part"
        try:
            with open(os.open(part, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as file:
                file.write(clip)
                file.flush()
                os.fsync(file.fileno())
            part.replace(self.folder / f"{voice_id}.wav")
        finally:
            part.unlink(missing_ok=True)
        self._settle()

    def exists(self, voice_id: str) -> bool:
        path = self.path(voice_id)
        return path is not None and path.is_file()

    def load(self, voice_id: str) -> bytes | None:
        path = self.path(voice_id)
        try:
            return path.read_bytes() if path else None
        except FileNotFoundError:
            return None

    def remove(self, voice_id: str) -> None:
        path = self.path(voice_id)
        if path:
            path.unlink(missing_ok=True)
            self._settle()

    def _settle(self) -> None:
        folder = os.open(self.folder, os.O_RDONLY)
        try:
            os.fsync(folder)
        finally:
            os.close(folder)
