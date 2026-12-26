"""Install only the two purpose-specific, CPU-sized Studio model families."""
import hashlib
import json
import urllib.request
import zipfile
from pathlib import Path
import argparse

parser=argparse.ArgumentParser()
parser.add_argument("--models",type=Path,required=True)
root=parser.parse_args().models
clip=root/"clip-vit-b32"
clip.mkdir(parents=True,exist_ok=True)
revision="6b7c523703ae26e39be4b03774966f8571c7f523"
files=["onnx/text_model_quantized.onnx","onnx/vision_model_quantized.onnx","tokenizer.json","preprocessor_config.json"]
manifest={"repo":"Xenova/clip-vit-base-patch32","revision":revision,"license":"MIT","files":[]}
for filename in files:
    target=clip/Path(filename).name
    if not target.exists(): urllib.request.urlretrieve(f"https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/{revision}/{filename}",target)
    manifest["files"].append({"name":filename,"bytes":target.stat().st_size,"sha256":hashlib.sha256(target.read_bytes()).hexdigest()})
face_url="https://raw.githubusercontent.com/opencv/opencv/4.12.0/data/haarcascades/haarcascade_frontalface_default.xml"
target=clip/"haarcascade_frontalface_default.xml"
if not target.exists(): urllib.request.urlretrieve(face_url,target)
manifest["faceDetector"]={"url":face_url,"sha256":hashlib.sha256(target.read_bytes()).hexdigest()}
(clip/"manifest.json").write_text(json.dumps(manifest,indent=2))
if not (root/"vosk-model-small-en-us-0.15").exists():
    archive=root/"vosk.zip"
    urllib.request.urlretrieve("https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip",archive)
    zipfile.ZipFile(archive).extractall(root)
print("Studio models ready at",root)
