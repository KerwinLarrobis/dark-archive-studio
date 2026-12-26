"""Focused identity tests using actual decoded raster data, no AI inference."""
import sys
import tempfile
import unittest
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools" / "studio"))
from photo_identity import find_copies


class PhotoIdentityTests(unittest.TestCase):
    def test_pixel_identity_resize_crop_and_distinct_views(self):
        rng = np.random.default_rng(37)
        # Textured archival-like photograph with spatially distributed details.
        canvas = cv2.resize(rng.integers(25, 230, (100, 140), dtype=np.uint8), (840, 600), interpolation=cv2.INTER_CUBIC)
        for _ in range(70):
            x, y = rng.integers(15, 580, 2)
            cv2.circle(canvas, (int(x), int(y)), int(rng.integers(4, 22)), int(rng.integers(20, 235)), -1)
        different = canvas.copy()
        # Simulate a changed object in the same camera position.
        different[180:320, 280:480] = np.flipud(canvas[180:320, 280:480])
        another = cv2.warpAffine(canvas, np.float32([[1, .06, -12], [0, 1, 0]]), (840, 600))
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            im = Image.fromarray(canvas).convert("RGB")
            im.save(root/"original.png")
            im.save(root/"pixels.bmp")
            im.resize((630, 450), Image.Resampling.LANCZOS).save(root/"resize.jpg", quality=88)
            im.crop((27, 19, 813, 581)).save(root/"crop.jpg", quality=90)
            Image.fromarray(different).save(root/"changed.png")
            Image.fromarray(another).save(root/"other-view.png")
            assets = [{"id": p.stem, "path": str(p), "mediaKind": "image"} for p in root.iterdir()]
            results = find_copies(assets)
            pairs = {frozenset(m["ids"]): m for m in results}
            self.assertEqual(pairs[frozenset(["original", "pixels"])]["method"], "identical-pixels")
            for name in ["resize", "crop"]:
                self.assertEqual(pairs[frozenset(["original", name])]["method"], "aligned-pixels")
            self.assertFalse(any("changed" in pair or "other-view" in pair for pair in pairs))


if __name__ == "__main__":
    unittest.main()
