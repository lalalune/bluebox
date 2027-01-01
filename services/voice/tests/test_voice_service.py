import asyncio
import http.client
import io
import json
import logging
import socket
import sys
import tempfile
import threading
import time
import types
import unittest
import wave
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import numpy as np
import uvicorn

import audio
from engines import CannotStart, Tone, VoxCpm
from mark import AudioSealMark
from server import CLIP_BYTES, Settings, create_app

KEY = "test-key-for-the-local-voice-service"
SECRET_TEXT = "Nobody should ever find this sentence in a log."


def clip(seconds: float = 9, rate: int = 16000, loud: float = 0.3) -> bytes:
    when = np.arange(int(seconds * rate)) / rate
    return audio.to_wav(loud * 32767 * np.sin(2 * np.pi * 220 * when), rate)


class Running:
    def __init__(self, engine=None, key=KEY, mark=None, **settings):
        self.folder = tempfile.TemporaryDirectory()
        self.key = key
        self.engine = engine or Tone()
        settings = Settings(engine="tone", data=Path(self.folder.name), key=key, **settings)
        self.server = uvicorn.Server(
            uvicorn.Config(create_app(settings, self.engine, mark), access_log=False, log_level="error")
        )
        self.socket = socket.create_server(("127.0.0.1", 0))
        self.port = self.socket.getsockname()[1]
        self.thread = threading.Thread(target=self.server.run, kwargs={"sockets": [self.socket]}, daemon=True)

    def __enter__(self):
        self.thread.start()
        until(lambda: self.server.started)
        return self

    def __exit__(self, *_):
        self.server.should_exit = True
        self.thread.join(10)
        self.folder.cleanup()

    def open(self, method, path, body=None, headers=None):
        line = http.client.HTTPConnection("127.0.0.1", self.port, timeout=20)
        given = {"Authorization": f"Bearer {self.key}"} if self.key else {}
        line.request(method, path, body, given | (headers or {}))
        return line, line.getresponse()

    def call(self, *args, **more):
        line, answer = self.open(*args, **more)
        body = answer.read()
        line.close()
        return answer.status, body

    def form(self, data, **fields):
        body = b""
        for name, value in ({"name": "Me", "language": "en"} | fields).items():
            body += f'--edge\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode()
        body += b'--edge\r\nContent-Disposition: form-data; name="clip"; filename="clip.wav"\r\n\r\n' + data
        body += b"\r\n--edge--\r\n"
        return body, {"Content-Type": "multipart/form-data; boundary=edge"}

    def copy(self, data, **fields):
        body, headers = self.form(data, **fields)
        status, answer = self.call("POST", "/voices/clone", body, headers=headers)
        return status, json.loads(answer)

    def voice(self):
        status, answer = self.copy(clip())
        assert status == 200, answer
        return answer["id"]

    def files(self):
        return sorted(path.name for path in (Path(self.folder.name) / "voices").iterdir())


def until(ready, seconds=10):
    end = time.monotonic() + seconds
    while not ready():
        if time.monotonic() > end:
            raise AssertionError("it did not happen in time")
        time.sleep(0.01)


def speech(voice_id, text="Hello there, this is a test.", **more):
    body = {
        "transcript": text,
        "voice": {"mode": "id", "id": voice_id},
        "output_format": {"container": "raw", "encoding": "pcm_s16le", "sample_rate": 24000},
        "language": "en",
    }
    return json.dumps(body | more)


JSON = {"Content-Type": "application/json"}


class ApiTest(unittest.TestCase):
    def test_copy_speak_and_remove(self):
        with Running() as service:
            status, health = service.call("GET", "/health")
            self.assertEqual((status, json.loads(health)), (200, {"ok": True, "engine": "tone", "sample_rate": 24000, "mark": "off"}))
            voice_id = service.voice()
            self.assertRegex(voice_id, r"^[0-9a-f]{32}$")
            self.assertEqual(service.files(), [f"{voice_id}.wav"])
            kept = Path(service.folder.name) / "voices" / f"{voice_id}.wav"
            self.assertEqual(kept.stat().st_mode & 0o777, 0o600)
            line, answer = service.open("POST", "/tts/bytes", speech(voice_id), headers=JSON)
            sound = answer.read()
            line.close()
            self.assertEqual((answer.status, answer.getheader("content-type")), (200, "audio/pcm"))
            self.assertEqual(answer.getheader("x-sample-rate"), "24000")
            self.assertGreater(len(sound), 24000)
            self.assertEqual(len(sound) % 2, 0)
            self.assertGreater(np.abs(np.frombuffer(sound, "<i2")).max(), 5000)
            for _ in range(2):
                self.assertEqual(service.call("DELETE", f"/voices/{voice_id}"), (204, b""))
            self.assertEqual(service.files(), [])
            self.assertEqual(service.call("POST", "/tts/bytes", speech(voice_id), headers=JSON)[0], 404)

    def test_a_voice_gets_the_id_that_the_caller_chose_once(self):
        with Running() as service:
            wanted = "0123456789abcdef" * 2
            self.assertEqual(service.copy(clip(), id=wanted), (200, {"id": wanted}))
            self.assertEqual(service.copy(clip(10), id=wanted)[0], 409)
            self.assertEqual(service.files(), [f"{wanted}.wav"])
            for odd in ("../secret", "x", "A" * 32, "0" * 33):
                self.assertEqual(service.copy(clip(), id=odd)[0], 422)
            self.assertEqual(service.files(), [f"{wanted}.wav"])

    def test_nothing_is_kept_for_a_caller_who_left_or_a_voice_deleted_meanwhile(self):
        class Slow(Tone):
            begun = 0

            async def prepare(self, clip):
                self.begun += 1
                await asyncio.sleep(0.8)
                return await super().prepare(clip)

        engine = Slow()
        with Running(engine) as service:
            body, headers = service.form(clip(), id="a" * 32)
            line = http.client.HTTPConnection("127.0.0.1", service.port, timeout=20)
            line.request("POST", "/voices/clone", body, headers | {"Authorization": f"Bearer {KEY}"})
            until(lambda: engine.begun == 1)
            line.close()
            time.sleep(1.5)
            self.assertEqual(service.files(), [])

            answers = []
            asking = threading.Thread(target=lambda: answers.append(service.copy(clip(), id="b" * 32)))
            asking.start()
            until(lambda: engine.begun == 2)
            self.assertEqual(service.call("DELETE", f"/voices/{'b' * 32}")[0], 204)
            asking.join(10)
            self.assertEqual((answers[0][0], service.files()), (410, []))
            self.assertEqual(service.copy(clip(), id="b" * 32)[0], 200)

    def test_unknown_and_odd_voice_ids(self):
        with Running() as service:
            service.voice()
            for odd in ("0" * 32, "..%2f..%2fsecret", "x"):
                self.assertEqual(service.call("DELETE", f"/voices/{odd}")[0] in (204, 404), True)
                self.assertEqual(service.call("POST", "/tts/bytes", speech(odd), headers=JSON)[0], 404)
            self.assertEqual(len(service.files()), 1)

    def test_a_voice_is_still_there_after_a_restart(self):
        with Running() as service:
            voice_id = service.voice()
            (Path(service.folder.name) / "voices" / "half.part").write_bytes(b"x")
            settings = Settings(engine="tone", data=Path(service.folder.name), key=KEY)
            again = Running()
            again.server = uvicorn.Server(uvicorn.Config(create_app(settings, Tone()), access_log=False, log_level="error"))
            again.thread = threading.Thread(target=again.server.run, kwargs={"sockets": [again.socket]}, daemon=True)
            with again:
                self.assertEqual(again.call("POST", "/tts/bytes", speech(voice_id), headers=JSON)[0], 200)
                self.assertEqual(service.files(), [f"{voice_id}.wav"])

    def test_the_key_is_needed_everywhere(self):
        with Running() as service:
            for headers in ({"Authorization": ""}, {"Authorization": "Bearer wrong"}, {"Authorization": f"Basic {KEY}"}, {"Authorization": KEY}):
                for method, path in (("GET", "/health"), ("DELETE", f"/voices/{'0' * 32}"), ("POST", "/tts/bytes"), ("GET", "/none")):
                    self.assertEqual(service.call(method, path, headers=headers)[0], 401)

    def test_without_a_key_web_pages_cannot_reach_it(self):
        with Running(key="") as service:
            self.assertEqual(service.call("GET", "/health")[0], 200)
            self.assertEqual(service.call("GET", "/health", headers={"Origin": "https://example.com"})[0], 401)
            self.assertEqual(service.call("GET", "/health", headers={"Host": "example.com"})[0], 401)

    def test_clips_that_do_not_fit(self):
        with Running() as service:
            for data, why in (
                (clip(7.9), "short"),
                (clip(30.1, 8000), "long"),
                (clip(loud=0.0005), "quiet"),
                (clip(rate=7000), "format"),
                (b"not a sound", "format"),
                (b"", "format"),
                (clip()[:30], "format"),
            ):
                status, answer = service.copy(data)
                self.assertEqual((status, answer.get("why")), (422, why))
            self.assertEqual(service.copy(b"0" * (CLIP_BYTES + 1))[0], 413)
            self.assertEqual(service.files(), [])

    def test_the_longest_clip_fits(self):
        with Running() as service:
            data = clip(30, 48000)
            self.assertGreater(len(data), 2_800_000)
            self.assertEqual(service.copy(data)[0], 200)

    def test_an_engine_that_makes_nothing(self):
        class Silent(Tone):
            async def speak(self, text, voice):
                for part in ():
                    yield part

        with Running(Silent()) as service:
            voice_id = service.voice()
            self.assertEqual(service.call("POST", "/tts/bytes", speech(voice_id), headers=JSON)[0], 500)

    def test_a_long_body_without_a_length_is_cut_off(self):
        with Running() as service:
            line = http.client.HTTPConnection("127.0.0.1", service.port, timeout=20)
            body = (b" " * 40_000 for _ in range(4))
            line.request("POST", "/tts/bytes", body, {"Authorization": f"Bearer {KEY}", **JSON}, encode_chunked=True)
            self.assertEqual(line.getresponse().status, 413)
            line.close()

    def test_text_that_does_not_fit(self):
        with Running() as service:
            voice_id = service.voice()
            self.assertEqual(service.call("POST", "/tts/bytes", speech(voice_id, "a" * 2000), headers=JSON)[0], 200)
            for text in ("", "a" * 2001, " ... "):
                status, body = service.call("POST", "/tts/bytes", speech(voice_id, text), headers=JSON)
                self.assertEqual(status, 422)
                self.assertNotIn(b"aaa", body)
            wrong = {"container": "wav", "encoding": "pcm_s16le", "sample_rate": 24000}
            self.assertEqual(service.call("POST", "/tts/bytes", speech(voice_id, output_format=wrong), headers=JSON)[0], 422)

    def test_sound_arrives_while_it_is_made(self):
        engine = Tone(pause=0.05)
        with Running(engine) as service:
            voice_id = service.voice()
            line, answer = service.open("POST", "/tts/bytes", speech(voice_id, "a" * 100), headers=JSON)
            answer.read(4800)
            self.assertLess(engine.made, 30)
            answer.read()
            self.assertEqual(engine.made, 60)
            line.close()

    def test_leaving_stops_the_work_and_frees_the_place(self):
        engine = Tone(pause=0.02)
        engine.streams = 1
        with Running(engine) as service:
            voice_id = service.voice()
            for _ in range(3):
                line, answer = service.open("POST", "/tts/bytes", speech(voice_id, "a" * 2000), headers=JSON)
                answer.read(4800)
                self.assertEqual(engine.speaking, 1)
                answer.close()
                line.close()
                until(lambda: engine.speaking == 0, 3)
            self.assertLess(engine.made, 200)
            self.assertEqual(service.call("POST", "/tts/bytes", speech(voice_id, "Hi."), headers=JSON)[0], 200)

    def test_leaving_before_the_first_sound_stops_the_work(self):
        engine = Tone(pause=3)
        with Running(engine) as service:
            voice_id = service.voice()
            line = http.client.HTTPConnection("127.0.0.1", service.port)
            line.request("POST", "/tts/bytes", speech(voice_id), {"Authorization": f"Bearer {KEY}", **JSON})
            until(lambda: engine.speaking == 1)
            line.close()
            until(lambda: engine.speaking == 0, 2)
            self.assertEqual(engine.made, 0)

    def test_only_so_many_at_once(self):
        engine = Tone(pause=0.05)
        engine.streams = 1
        with Running(engine, wait_seconds=0.3) as service:
            voice_id = service.voice()
            line, answer = service.open("POST", "/tts/bytes", speech(voice_id, "a" * 500), headers=JSON)
            answer.read(4800)
            self.assertEqual(service.call("POST", "/tts/bytes", speech(voice_id), headers=JSON)[0], 503)
            self.assertEqual(engine.speaking, 1)
            answer.close()
            line.close()

    def test_a_break_never_looks_like_a_clean_end_and_nothing_is_logged(self):
        class Breaking(Tone):
            after = 2

            async def speak(self, text, voice):
                for number in range(self.after + 1):
                    if number == self.after:
                        raise RuntimeError(text)
                    yield np.zeros(2400, dtype=np.float32)

        heard = io.StringIO()
        handler = logging.StreamHandler(heard)
        names = ("", "uvicorn", "uvicorn.error")
        engine = Breaking()
        with Running(engine) as service:
            for name in names:
                logging.getLogger(name).addHandler(handler)
            try:
                voice_id = service.voice()
                line, answer = service.open("POST", "/tts/bytes", speech(voice_id, SECRET_TEXT), headers=JSON)
                self.assertEqual(answer.status, 200)
                with self.assertRaises(http.client.IncompleteRead):
                    answer.read()
                line.close()
                engine.after = 0
                status, body = service.call("POST", "/tts/bytes", speech(voice_id, SECRET_TEXT), headers=JSON)
                self.assertEqual((status, json.loads(body)), (500, {"error": "no sound was made"}))
            finally:
                for name in names:
                    logging.getLogger(name).removeHandler(handler)
        self.assertIn("RuntimeError", heard.getvalue())
        self.assertNotIn("Nobody", heard.getvalue())
        self.assertNotIn(KEY, heard.getvalue())

    def test_speech_that_takes_too_long_is_broken_off(self):
        engine = Tone(pause=0.05)
        with Running(engine, speech_seconds=0.4) as service:
            voice_id = service.voice()
            line, answer = service.open("POST", "/tts/bytes", speech(voice_id, "a" * 500), headers=JSON)
            with self.assertRaises(http.client.IncompleteRead):
                answer.read()
            line.close()
            until(lambda: engine.speaking == 0)


class StartTest(unittest.TestCase):
    def refuse(self, words, **env):
        with self.assertRaisesRegex(CannotStart, words):
            Settings.read({f"BLUEBOX_VOICE_{name}": value for name, value in env.items()})

    def test_settings(self):
        self.refuse("ENGINE")
        self.refuse("BLUEBOX_VOICE_KEY before", ENGINE="pocket", HOST="0.0.0.0")
        self.refuse("at least 32", ENGINE="pocket", HOST="0.0.0.0", KEY="short")
        self.refuse("tests on this computer", ENGINE="tone", HOST="0.0.0.0", KEY=KEY)
        self.refuse("audioseal or off", ENGINE="pocket", MARK="maybe")
        self.assertEqual(Settings.read({"BLUEBOX_VOICE_ENGINE": "voxcpm"}).mark, "audioseal")
        self.assertEqual(Settings.read({"BLUEBOX_VOICE_ENGINE": "voxcpm", "BLUEBOX_VOICE_MARK": "off"}).mark, "off")
        self.assertEqual(Settings.read({"BLUEBOX_VOICE_ENGINE": "pocket"}).host, "127.0.0.1")


class FakeSession:
    def __init__(self, seen):
        self.seen = seen

    def __enter__(self):
        return self.mark

    def __exit__(self, *_):
        pass

    def mark(self, sound):
        assert len(sound) and len(sound) % 320 == 0
        self.seen.append(len(sound))
        return sound + 0.25


class FakeGenerator:
    frame_size = 320

    def __init__(self):
        self.seen = []

    def session(self):
        return FakeSession(self.seen)


class MarkTest(unittest.IsolatedAsyncioTestCase):
    async def test_every_sample_is_marked_and_none_is_lost(self):
        mark = AudioSealMark(lambda: (FakeGenerator(), None))
        await mark.start(2)

        async def parts():
            for size in (1, 500, 0, 2400, 333):
                yield np.zeros(size, dtype=np.float32)

        sound = np.concatenate([part async for part in mark.apply(parts())])
        self.assertEqual(len(sound), 3234)
        self.assertTrue((sound == 0.25).all())
        self.assertEqual(len(mark.free), 2)

    async def test_the_service_stays_shut_when_the_mark_does_not_work(self):
        def broken():
            raise ImportError("audioseal")

        for load in (broken, lambda: (FakeGenerator(), lambda sound: 0.0), lambda: (FakeGenerator(), lambda sound: 1.0)):
            with tempfile.TemporaryDirectory() as folder:
                app = create_app(Settings(engine="tone", data=Path(folder)), Tone(), AudioSealMark(load))
                with self.assertRaises(CannotStart):
                    async with app.router.lifespan_context(app):
                        pass

    async def test_the_service_opens_when_the_mark_is_found_again(self):
        mark = AudioSealMark(lambda: (FakeGenerator(), lambda sound: float(sound.mean() > 0.2)))
        with tempfile.TemporaryDirectory() as folder:
            app = create_app(Settings(engine="tone", data=Path(folder)), Tone(), mark)
            async with app.router.lifespan_context(app):
                pass


class VoxCpmTest(unittest.IsolatedAsyncioTestCase):
    async def test_it_calls_nano_vllm_the_way_its_source_reads(self):
        calls = {}

        class Pool:
            async def wait_for_ready(self):
                calls["ready"] = True

            async def get_model_info(self):
                return {"output_sample_rate": 48000}

            async def encode_latents(self, wav: bytes, wav_format: str):
                calls["clip"] = (wave.open(io.BytesIO(wav)).getnframes(), wav_format)
                return b"latents"

            async def generate(
                self, target_text, prompt_latents=None, prompt_text="", prompt_id=None, max_generate_length=2000,
                temperature=1.0, cfg_value=2.0, ref_audio_latents=None, lora_name=None, seed=None,
            ):
                calls["speak"] = (target_text, ref_audio_latents, prompt_latents)
                try:
                    for _ in range(5):
                        yield np.zeros(7680, dtype=np.float32)
                finally:
                    calls["closed"] = True

            async def stop(self):
                calls["stopped"] = True

        class VoxCPM:
            @staticmethod
            def from_pretrained(
                model, inference_timesteps=10, max_num_batched_tokens=16384, max_num_seqs=512, max_model_len=4096,
                gpu_memory_utilization=0.9, enforce_eager=False, devices=[], lora_config=None,
            ):
                asyncio.get_running_loop()
                return Pool()

        sys.modules["nanovllm_voxcpm"] = types.SimpleNamespace(VoxCPM=VoxCPM)
        try:
            with tempfile.TemporaryDirectory() as folder:
                engine = VoxCpm(folder)
                await engine.start()
        finally:
            del sys.modules["nanovllm_voxcpm"]
        voice = await engine.prepare(clip(40))
        self.assertEqual(calls["clip"], (30 * 16000, "wav"))
        sound = np.concatenate([part async for part in engine.speak("(angry) Hello.", voice)])
        self.assertEqual(len(sound), 5 * 7680 // 2)
        self.assertEqual(calls["speak"], ("angry, Hello.", b"latents", None))
        calls["closed"] = False
        leaving = engine.speak("Hello.", voice)
        await anext(leaving)
        await leaving.aclose()
        self.assertTrue(calls["closed"])
        await engine.stop()
        self.assertTrue(calls["stopped"])


class AudioTest(unittest.TestCase):
    def test_halving_keeps_the_voice_and_removes_what_cannot_fit(self):
        when = np.arange(48000) / 48000
        for pitch, level in ((200, 0.7071), (9000, 0.7071), (15000, 0.0)):
            whole, halver, start = np.sin(2 * np.pi * pitch * when), audio.Halver(), 0
            made = []
            for size in (1, 10, 7680, 777, 48000):
                made.append(halver.feed(whole[start : start + size]))
                start += size
            made = np.concatenate([*made, halver.end()])
            self.assertEqual(len(made), 24000)
            self.assertAlmostEqual(float(np.sqrt(np.mean(made[200:-200] ** 2))), level, delta=0.005)
            if level:
                self.assertLess(np.abs(made[200:-200] - whole[::2][200:-200]).max(), 0.01)

    def test_long_text_is_cut_at_sentence_ends_and_no_word_is_lost(self):
        text = "The price is 3.14 dollars. " * 50 + "word " * 100 + "x" * 700
        parts = audio.pieces(text)
        self.assertTrue(all(0 < len(part) <= 300 for part in parts))
        self.assertEqual("".join(parts).replace(" ", ""), text.replace(" ", ""))
        self.assertTrue(parts[0].endswith("dollars."))
        self.assertEqual(audio.pieces("a <|audio_start|> b"), ["a b"])
        self.assertEqual(audio.pieces(" ... \n"), [])


if __name__ == "__main__":
    unittest.main()
