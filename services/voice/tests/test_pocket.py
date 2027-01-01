import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import numpy as np

from engines import CannotStart, Pocket
from test_voice_service import clip

try:
    from mlx_audio.tts.models.pocket_tts import Model
    from tokenizers import Tokenizer, models, pre_tokenizers
except ImportError:
    Model = None

SMALL = {
    "flow_lm": {
        "d_model": 8, "num_heads": 2, "num_layers": 1, "dim_feedforward": 24, "max_period": 10000,
        "n_bins": 8, "lut_dim": 8, "flow_dim": 8, "flow_depth": 1, "ldim": 4,
    },
    "mimi": {
        "channels": 1, "sample_rate": 16, "frame_rate": 2, "dimension": 8, "quantizer_dimension": 4,
        "quantizer_output_dimension": 8, "n_filters": 2, "n_residual_layers": 1, "ratios": [2], "kernel_size": 3,
        "last_kernel_size": 3, "residual_kernel_size": 3, "dilation_base": 2, "compress": 2, "transformer_d_model": 8,
        "transformer_num_heads": 2, "transformer_num_layers": 1, "transformer_layer_scale": 0.01,
        "transformer_context": 16, "transformer_max_period": 10000, "transformer_dim_feedforward": 16,
    },
}


@unittest.skipIf(Model is None, "mlx-audio is not installed")
class PocketTest(unittest.IsolatedAsyncioTestCase):
    async def test_a_small_untrained_model_goes_through_the_whole_engine(self):
        with tempfile.TemporaryDirectory() as folder:
            words = Tokenizer(models.WordLevel({"[UNK]": 0, "Hello": 1, "a": 2, ".": 3, "!": 4, "?": 5, "b": 6, "c": 7}, unk_token="[UNK]"))
            words.pre_tokenizer = pre_tokenizers.Whitespace()
            words.save(str(Path(folder) / "tokenizer.json"))
            engine = Pocket()

            def build():
                engine.model = Model(json.loads(json.dumps(SMALL)) | {"model_path": folder})
                engine.model.temp = 0.0

            engine.pool.submit(build).result()
            await engine.start()
            voice = await engine.prepare(clip())
            size = [cache.keys.shape for cache in voice["flow_cache"]]
            self.assertGreater(size[0][2], 0)
            once, twice = [
                np.concatenate([part async for part in engine.speak("Hello. Hello.", voice)]) for _ in range(2)
            ]
            self.assertGreater(len(once), 0)
            np.testing.assert_allclose(once, twice, atol=1e-4)
            self.assertEqual([cache.keys.shape for cache in voice["flow_cache"]], size)
            leaving = engine.speak("Hello. Hello.", voice)
            await anext(leaving)
            await leaving.aclose()
            await engine.stop()

    async def test_missing_files_are_never_fetched(self):
        engine = Pocket("bluebox-test/not-a-real-model")
        with self.assertRaisesRegex(CannotStart, "not on this computer"):
            await engine.start()


if __name__ == "__main__":
    unittest.main()
