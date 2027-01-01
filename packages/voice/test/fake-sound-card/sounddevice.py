import threading
import time

import numpy as np

MIC = {"name": "Test Mic", "index": 0, "max_input_channels": 1, "max_output_channels": 0}
SPEAKERS = {"name": "Test Speakers", "index": 1, "max_input_channels": 0, "max_output_channels": 2}
BLACKHOLE = {"name": "BlackHole 2ch", "index": 2, "max_input_channels": 2, "max_output_channels": 2}


def query_devices(kind=None):
    return MIC if kind == "input" else SPEAKERS if kind == "output" else [MIC, SPEAKERS, BLACKHOLE]


def play(samples, samplerate, device=None, blocking=False):
    pass


class InputStream:
    def __init__(self, samplerate, channels, dtype, blocksize, device=None, callback=None):
        self.rate, self.blocksize, self.callback, self.frame = samplerate, blocksize, callback, 0
        self.running = True

    def read(self, count):
        at = (self.frame + np.arange(count)) / self.rate
        self.frame += count
        time.sleep(count / self.rate)
        heard = np.where((at >= 0.6) & (at < 1.6), 0.3 * np.sin(2 * np.pi * 440 * at), 0.0)
        return heard.astype(np.float32)[:, None], False

    def _run(self):
        while self.running:
            self.callback(self.read(self.blocksize)[0], self.blocksize, None, None)

    def start(self):
        threading.Thread(target=self._run, daemon=True).start()

    def stop(self):
        self.running = False

    close = stop

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        self.stop()


class OutputStream:
    def __init__(self, device, samplerate, channels, dtype):
        pass

    def write(self, samples):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        pass
