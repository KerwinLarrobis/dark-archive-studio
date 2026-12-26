"""Small inscription retry. Observations only, never a source for capture dates."""
import cv2 as cv
import json
import numpy as np
from pathlib import Path
import subprocess
import sys
import tempfile

image = cv.imdecode(np.fromfile(sys.argv[1], dtype=np.uint8), cv.IMREAD_GRAYSCALE)
h, w = image.shape
crop = image if "--full" in sys.argv else image[int(.17*h):int(.77*h), int(.12*w):int(.88*w)]
scale = min(4, 3000/max(crop.shape))
crop = cv.resize(cv.GaussianBlur(crop, (3, 3), 0), None, fx=scale, fy=scale, interpolation=cv.INTER_CUBIC)
with tempfile.TemporaryDirectory(dir=sys.argv[2]) as directory:
    target = Path(directory)/"inscription.png"
    cv.imencode(".png", crop)[1].tofile(target)
    raw = subprocess.check_output(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass",
        "-File", str(Path(__file__).with_name("ocr.ps1")), "-ImagePath", str(target)], timeout=20)
    print(json.dumps([line["text"] for line in json.loads(raw.decode("utf-8-sig"))["lines"]]))
