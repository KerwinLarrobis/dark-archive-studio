"""Explicit installation only; normal production never downloads models."""
import argparse
import hashlib
import json
import urllib.request
from pathlib import Path

REPO = "onnx-community/Florence-2-base-ft"
REVISION = "e88a44eaf3791a35eae0c5a47b3dbcd36e67eb6f"
FILES = ["config.json", "generation_config.json", "preprocessor_config.json",
         "tokenizer.json", "tokenizer_config.json", "special_tokens_map.json",
         "added_tokens.json", "vocab.json", "merges.txt", "README.md",
         "onnx/embed_tokens.onnx", "onnx/vision_encoder.onnx",
         "onnx/encoder_model_quantized.onnx", "onnx/decoder_model_merged_quantized.onnx"]

def install(root, size="base"):
    repo = REPO if size == "base" else "onnx-community/Florence-2-large-ft"
    revision = REVISION if size == "base" else "04ace74913c28d7ec94af32cee5c111a10126b6f"
    target = Path(root) / f"florence-2-{size}-ft"
    with urllib.request.urlopen(f"https://huggingface.co/api/models/{repo}/revision/{revision}?blobs=true", timeout=60) as response:
        metadata = json.load(response)
    if metadata["sha"] != revision:
        raise RuntimeError("Model revision did not resolve to the pinned commit")
    index = {entry["rfilename"]: entry for entry in metadata["siblings"]}
    def valid(file, name):
        if not file.exists():
            return False
        entry = index[name]
        if entry.get("lfs"):
            with file.open("rb") as stream:
                return hashlib.file_digest(stream, "sha256").hexdigest() == entry["lfs"]["sha256"]
        data = file.read_bytes()
        return hashlib.sha1(f"blob {len(data)}\0".encode() + data).hexdigest() == entry["blobId"]
    manifest = {"repo": repo, "revision": revision, "license": "MIT",
                "upstream": f"https://huggingface.co/microsoft/Florence-2-{size}-ft",
                "runtime": "@huggingface/transformers@4.3.2 / ONNX CPU",
                "dtype": {"embed_tokens": "fp32", "vision_encoder": "fp32", "encoder_model": "q8", "decoder_model_merged": "q8"}, "files": []}
    for name in FILES:
        file = target / name
        file.parent.mkdir(parents=True, exist_ok=True)
        if not valid(file, name):
            print("Installing " + name, flush=True)
            temporary = file.with_suffix(file.suffix + ".download")
            with urllib.request.urlopen(f"https://huggingface.co/{repo}/resolve/{revision}/{name}", timeout=120) as response, temporary.open("wb") as output:
                while chunk := response.read(1024 * 1024):
                    output.write(chunk)
            if not valid(temporary, name):
                raise RuntimeError("Downloaded bytes do not match the pinned model: " + name)
            temporary.replace(file)
        with file.open("rb") as stream:
            sha256 = hashlib.file_digest(stream, "sha256").hexdigest()
        manifest["files"].append({"name": name, "bytes": file.stat().st_size, "sha256": sha256})
    (target / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps({"directory": str(target), "bytes": sum(f["bytes"] for f in manifest["files"])}))

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--models", required=True)
    parser.add_argument("--size", choices=["base", "large"], default="base")
    args = parser.parse_args()
    install(args.models, args.size)
