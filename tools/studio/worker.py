"""Bounded, local-only Studio inference. One model family is resident at a time.

JSON request on stdin, JSON response on stdout. Logs belong on stderr.
Historical identity is never inferred by this worker.
"""
import hashlib
import json
import os
import re
import sys
import time
import subprocess
from pathlib import Path

os.environ.setdefault("OMP_NUM_THREADS", "4")
VERSION = "pixels-clip-b32-cv-ocr-v5"


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def analyze(req):
    import cv2
    import numpy as np
    import onnxruntime as ort
    from PIL import Image, ImageOps
    from tokenizers import Tokenizer

    cv2.setNumThreads(2)
    model_dir = Path(req["modelDir"]) / "clip-vit-b32"
    cache_dir = Path(req["cacheDir"])
    cache_dir.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((model_dir / "manifest.json").read_text())
    version = VERSION + ":" + manifest["revision"]
    # Broad visible descriptions plus the current supplied subjects replace a
    # closed story-specific label bank. These remain ranked hypotheses, never
    # generated descriptions or verified historical identities. Pixel embeddings
    # keep their existing version/cache; a query fingerprint rescores them locally.
    labels = list(dict.fromkeys([
        "a newspaper article with a headline and photographs",
        "a photograph of products and packaging on store shelves",
        "a portrait photograph of a man",
        "a portrait photograph of a woman",
        "a collage of several people's portrait photographs",
        "a group of people with cameras and journalists",
        "an old handwritten document or manuscript page",
        "a map of a city or geographic region",
        "a historic building or exterior street scene",
        "a landscape with trees and water",
        "an illustrated book page with drawings",
        "a dark room with furniture",
        "a photograph of an object on a plain background",
        "the interior of a machine with pipes and technical equipment",
        "a technical illustration or engineering diagram",
        "a historic ship at sea",
        "an airplane or airship in flight",
        "an old railway train and tracks",
        "a group photograph of people inside a control room",
        "a photograph of damaged machinery or wreckage",
        "a photograph of a crowd or workers outdoors",
        "a doll or toy displayed in a room",
        "an old graveyard or cemetery",
        "a photograph of a forest and mountains",
    ] + [value for key,value in req["queries"].items() if key.startswith("subject:")]))
    query_map = {"tag:" + str(i): label for i, label in enumerate(labels)}
    query_map.update({"depiction:photograph":"a real photograph of a scene or object", "depiction:illustration":"a drawing, painting or artist's illustration of a scene or object"})
    query_map.update(req["queries"])
    keys = list(query_map)
    query_fingerprint = digest({"queries":query_map,"policy":"brief-query-hypotheses-v2"})
    results = []
    missing = []
    rescore = []
    for asset in sorted(req["assets"], key=lambda a: a["id"]):
        target = cache_dir / (asset["sha256"] + "-" + digest(version)[:12] + ".json")
        if target.exists():
            record = json.loads(target.read_text())
            if record.get("queryFingerprint") == query_fingerprint:
                record.update(assetId=asset["id"], cached=True, elapsedSeconds=0)
                results.append(record)
                continue
            rescore.append((record, target))
            continue
        missing.append((asset, target))
    if missing or rescore:
        options = ort.SessionOptions()
        options.intra_op_num_threads = 4
        options.inter_op_num_threads = 1
        options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        tokenizer = Tokenizer.from_file(str(model_dir / "tokenizer.json"))
        tokenizer.enable_truncation(max_length=77)
        tokenizer.enable_padding(length=77, pad_id=49407, pad_token="<|endoftext|>")
        text_model = ort.InferenceSession(str(model_dir / "text_model_quantized.onnx"), options, providers=["CPUExecutionProvider"])
        text_vectors = []
        for start in range(0, len(keys), 8):
            encoded = tokenizer.encode_batch([query_map[k] for k in keys[start:start+8]])
            ids = np.array([e.ids for e in encoded], dtype=np.int64)
            masks = np.array([e.attention_mask for e in encoded], dtype=np.int64)
            inputs = {i.name: ids if i.name == "input_ids" else masks for i in text_model.get_inputs()}
            outputs = text_model.run(None, inputs)
            vector = outputs[[o.name for o in text_model.get_outputs()].index("text_embeds")]
            text_vectors.extend(vector / np.linalg.norm(vector, axis=-1, keepdims=True))
        text_vectors = np.asarray(text_vectors)
        del text_model
        for record,target in rescore:
            scores=dict(zip(keys,(text_vectors@np.asarray(record["embedding"])).tolist()))
            record["tags"]=sorted([{"label":label,"score":round(scores["tag:"+str(i)],5)} for i,label in enumerate(labels)],key=lambda item:-item["score"])[:4]
            record["semanticVersion"]="brief-query-hypotheses-v2"
            record["beatScores"]={k[5:]:round(v,6) for k,v in scores.items() if k.startswith("beat:")}
            record["subjectScores"]={k[8:]:round(v,6) for k,v in scores.items() if k.startswith("subject:")}
            record["depictionScores"]={k[10:]:round(v,6) for k,v in scores.items() if k.startswith("depiction:")}
            record["formScores"]={k[5:]:round(v,6) for k,v in scores.items() if k.startswith("form:")}
            record["contextScores"]={k[8:]:round(v,6) for k,v in scores.items() if k.startswith("context:")}
            record["settingScores"]={k[8:]:round(v,6) for k,v in scores.items() if k.startswith("setting:")}
            printed=max((record["formScores"].get(form,0) for form in ["document","diagram","map"]),default=0)
            record["document"]=record["document"] or printed>record["formScores"].get("photograph",1)+.018
            record["warnings"]=list(dict.fromkeys(record["warnings"]+["Description labels are ranked brief/query hypotheses, not independently verified observations."]))
            record["queryFingerprint"]=query_fingerprint
            record["cached"]=True
            record["elapsedSeconds"]=0
            target.write_text(json.dumps(record),encoding="utf-8")
            results.append(record)
        vision = ort.InferenceSession(str(model_dir / "vision_model_quantized.onnx"), options, providers=["CPUExecutionProvider"]) if missing else None
        face_file = model_dir / "haarcascade_frontalface_default.xml"
        detector = cv2.CascadeClassifier(str(face_file)) if face_file.exists() else None
        for asset, target in missing:
            tick = time.monotonic()
            try:
                image = ImageOps.exif_transpose(Image.open(asset.get("previewPath") or asset["path"])).convert("RGB")
                width, height = image.size
                # A whole-image center crop can miss off-center evidence: embed the whole
                # image on a neutral square as well, and average both views.
                square = Image.new("RGB", (max(width, height),) * 2, (127, 127, 127))
                square.paste(image, ((square.width-width)//2, (square.height-height)//2))
                views = [ImageOps.fit(image, (224, 224), Image.Resampling.BICUBIC), square.resize((224, 224), Image.Resampling.BICUBIC)]
                pixels = np.stack([np.asarray(v, dtype=np.float32)/255 for v in views])
                pixels = ((pixels - [0.48145466, 0.4578275, 0.40821073]) / [0.26862954, 0.26130258, 0.27577711]).transpose(0, 3, 1, 2).astype(np.float32)
                outputs = vision.run(None, {"pixel_values": pixels})
                vectors = outputs[[o.name for o in vision.get_outputs()].index("image_embeds")]
                embedding = np.mean(vectors / np.linalg.norm(vectors, axis=-1, keepdims=True), axis=0)
                embedding /= np.linalg.norm(embedding)
                scores = dict(zip(keys, (text_vectors @ embedding).tolist()))
                rgb = np.asarray(image)
                gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
                scaled = cv2.resize(gray, None, fx=min(2, 640/width), fy=min(2, 640/width))
                faces = []
                if detector is not None:
                    for x, y, w, h in detector.detectMultiScale(scaled, scaleFactor=1.08, minNeighbors=4, minSize=(20, 20)):
                        faces.append({"x": float(x/scaled.shape[1]), "y": float(y/scaled.shape[0]), "width": float(w/scaled.shape[1]), "height": float(h/scaled.shape[0])})
                # Spectral-residual saliency is a contrast region, NOT an object locator.
                small = cv2.resize(gray, (64, 64)).astype(np.float32)
                spectrum = np.fft.fft2(small)
                log_amplitude = np.log(np.abs(spectrum) + 1e-8)
                residual = log_amplitude - cv2.blur(log_amplitude, (3, 3))
                sal = np.abs(np.fft.ifft2(np.exp(residual + 1j * np.angle(spectrum)))) ** 2
                sal = cv2.GaussianBlur(sal.astype(np.float32), (7, 7), 2)
                ys, xs = np.where(sal >= np.quantile(sal, 0.8))
                center_x = float(np.average(xs, weights=sal[ys, xs])/64)
                center_y = float(np.average(ys, weights=sal[ys, xs])/64)
                saliency = {"x": max(0, min(.7, center_x-.15)), "y": max(0, min(.7, center_y-.15)), "width": .3, "height": .3}
                tags = sorted([{"label": label, "score": round(scores["tag:"+str(i)], 5)} for i, label in enumerate(labels)], key=lambda t: -t["score"])[:4]
                printed=max((scores.get("form:"+form,0) for form in ["document","diagram","map"]),default=0)
                document = printed>scores.get("form:photograph",1)+.018 or any(x in tags[0]["label"] for x in ["newspaper", "diagram", "document", "book page"])
                # MSER character-like components: candidate text regions, never OCR.
                text_regions = []
                readable_lines = []
                line_regions = []
                if document:
                    regions, _ = cv2.MSER_create().detectRegions(gray)
                    boxes = [cv2.boundingRect(r) for r in regions]
                    boxes = [(x,y,w,h) for x,y,w,h in boxes if 3 <= h <= height*.18 and w >= 2 and w < width*.35 and w/h < 8]
                    if boxes:
                        x = min(b[0] for b in boxes); y = min(b[1] for b in boxes)
                        right = max(b[0]+b[2] for b in boxes); bottom = max(b[1]+b[3] for b in boxes)
                        text_regions = [{"x":x/width,"y":y/height,"width":(right-x)/width,"height":(bottom-y)/height}]
                    # Use installed Windows English OCR. Only large, readable lines
                    # are eligible for focus; noisy small print is never transcribed.
                    if os.name == "nt":
                        for factor in [1, 4]:
                            ocr_image=cache_dir/(asset["sha256"]+f"-ocr-{factor}.png")
                            image.resize((width*factor,height*factor),Image.Resampling.LANCZOS).save(ocr_image)
                            result=subprocess.run(["powershell.exe","-NoProfile","-ExecutionPolicy","Bypass","-File",str(Path(__file__).with_name("ocr.ps1")),"-ImagePath",str(ocr_image)],capture_output=True,text=True,encoding="utf-8",errors="replace",timeout=30)
                            if result.returncode == 0:
                                try:
                                    ocr=json.loads(result.stdout.lstrip("\ufeff"),strict=False)
                                except ValueError:
                                    continue
                                for line in ocr.get("lines",[]):
                                    words=line["words"]
                                    if not words or len(line["text"].split())<2: continue
                                    x=min(w["x"] for w in words)/factor; y=min(w["y"] for w in words)/factor
                                    right=max(w["x"]+w["width"] for w in words)/factor; bottom=max(w["y"]+w["height"] for w in words)/factor
                                    line_regions.append({"x":x/width,"y":y/height,"width":(right-x)/width,"height":(bottom-y)/height})
                                    if (bottom-y)<max(8,height*.04) or not re.fullmatch(r"[\w ,.'â€™()&:;!?â€“â€”-]+",line["text"]):continue
                                    if any(existing["text"].lower()==line["text"].lower() for existing in readable_lines):continue
                                    readable_lines.append({"text":line["text"],"region":{"x":x/width,"y":y/height,"width":(right-x)/width,"height":(bottom-y)/height},"method":ocr["method"]})
                # DCT fingerprint is retained for diagnostics; photographic identity uses aligned pixels.
                dct = cv2.dct(cv2.resize(gray, (32,32)).astype(np.float32))[:8,:8]
                bits = dct > np.median(dct.flatten()[1:])
                phash = hex(int("".join("1" if b else "0" for b in bits.flatten()), 2))[2:].zfill(16)
                warnings = ["No historical identity inferred. Semantic scores describe visible categories, not factual provenance.","Description labels are ranked brief/query hypotheses, not independently verified observations."]
                if min(width, height) < 400: warnings.append("Low-resolution source; magnification is restricted. A larger original would improve export quality.")
                if document: warnings.append("OCR is fallible. Only large readable lines are retained; no small-print quotation or historical identity inference.")
                record = {"assetId":asset["id"],"sha256":asset["sha256"],"version":version,"queryFingerprint":query_fingerprint,
                          "width":width,"height":height,"sharpness":round(float(cv2.Laplacian(gray,cv2.CV_64F).var()),2),
                          "faces":faces,"textRegions":text_regions,"saliency":saliency,"embedding":embedding.tolist(),"tags":tags,"semanticVersion":"brief-query-hypotheses-v2",
                          "beatScores":{k[5:]:round(v,6) for k,v in scores.items() if k.startswith("beat:")},
                          "subjectScores":{k[8:]:round(v,6) for k,v in scores.items() if k.startswith("subject:")},
                          "depictionScores":{k[10:]:round(v,6) for k,v in scores.items() if k.startswith("depiction:")},
                          "formScores":{k[5:]:round(v,6) for k,v in scores.items() if k.startswith("form:")},
                          "contextScores":{k[8:]:round(v,6) for k,v in scores.items() if k.startswith("context:")},
                          "settingScores":{k[8:]:round(v,6) for k,v in scores.items() if k.startswith("setting:")},
                          "document":document,"readableLines":readable_lines,"lineRegions":line_regions,"perceptualHash":phash,"nearDuplicates":[],"safeZoom":1.04 if min(width,height)<400 else 1.15,
                          "warnings":warnings,"cached":False,"elapsedSeconds":round(time.monotonic()-tick,3)}
                target.write_text(json.dumps(record), encoding="utf-8")
                results.append(record)
            except Exception as exc:
                raise RuntimeError(f"Cannot analyze asset {asset['id']}: {exc}") from exc
        del vision
    # Cached semantic observations never carry a previous identity decision.
    from photo_identity import find_copies
    matches = find_copies(req["assets"]) if req.get("verifyCopies", True) else []
    for record in results:
        record["nearDuplicates"] = [other for match in matches if record["assetId"] in match["ids"]
                                    for other in match["ids"] if other != record["assetId"]]
        record["photoIdentity"] = [match for match in matches if record["assetId"] in match["ids"]]
    return {"analysis":results,"version":version,"imageInferences":len(missing),"rescoredAssets":len(rescore),"ocr":"Windows English OCR when available; large lines only"}


def align(req):
    import wave
    import difflib
    from vosk import Model, KaldiRecognizer, SetLogLevel
    SetLogLevel(-1)
    model = Model(str(Path(req["modelDir"]) / "vosk-model-small-en-us-0.15"))
    recognized = []
    with wave.open(req["audioPath"], "rb") as audio:
        if audio.getnchannels()!=1 or audio.getsampwidth()!=2:
            raise ValueError("Alignment expects mono PCM16 audio")
        recognizer = KaldiRecognizer(model, audio.getframerate())
        recognizer.SetWords(True)
        while True:
            chunk = audio.readframes(4000)
            if not chunk: break
            if recognizer.AcceptWaveform(chunk): recognized.extend(json.loads(recognizer.Result()).get("result",[]))
        recognized.extend(json.loads(recognizer.FinalResult()).get("result",[]))
    canonical = req["script"].split()
    normalize = lambda s: re.sub(r"[^a-z0-9]", "", s.lower())
    a = [normalize(s) for s in canonical]; b = [normalize(w["word"]) for w in recognized]
    matches = difflib.SequenceMatcher(None,a,b,autojunk=False)
    words = [None] * len(a)
    for block in matches.get_matching_blocks():
        for offset in range(block.size):
            r = recognized[block.b+offset]
            words[block.a+offset] = {"text":canonical[block.a+offset],"start":r["start"],"end":r["end"],"confidence":r["conf"],"timing":"acoustic"}
    coverage = sum(w is not None for w in words)/len(words)
    max_gap = 0; i=0
    while i<len(words):
        if words[i] is not None: i+=1; continue
        start=i
        while i<len(words) and words[i] is None: i+=1
        max_gap=max(max_gap,i-start)
        left = words[start-1]["end"] if start else 0
        right = words[i]["start"] if i<len(words) else recognized[-1]["end"]
        weights = [max(1,len(a[k])) for k in range(start,i)]
        cursor=left
        for k,weight in zip(range(start,i),weights):
            end=cursor+(right-left)*weight/sum(weights)
            words[k]={"text":canonical[k],"start":cursor,"end":end,"confidence":0,"timing":"between-acoustic-anchors"}
            cursor=end
    if coverage < .80 or max_gap>4:
        raise ValueError(f"Local alignment is unreliable ({coverage:.1%} acoustic anchors, largest unmatched span {max_gap} words). Import timestamped narration or improve alignment before rendering.")
    return {"words":words,"alignment":{"method":"vosk-small-en-us-0.15-acoustic-anchors-v1","coverage":coverage,"warnings":[f"{len(words)-round(coverage*len(words))} words interpolated only between adjacent acoustic anchors; inspect caption sync."]},"recognition":recognized}


def prepare(req):
    from PIL import Image, ImageOps, ImageFilter, ImageEnhance
    for item in req["items"]:
        target=Path(item["output"])
        if target.exists(): continue
        target.parent.mkdir(parents=True,exist_ok=True)
        source=ImageOps.exif_transpose(Image.open(item["path"])).convert("RGB")
        backdrop=source
        crop=item.get("sourceCrop")
        if crop:
            source=source.crop((round(crop["x"]*source.width),round(crop["y"]*source.height),round((crop["x"]+crop["width"])*source.width),round((crop["y"]+crop["height"])*source.height)))
        width,height=req["width"],req["height"]
        canvas=ImageOps.fit(backdrop,(width,height),Image.Resampling.LANCZOS).filter(ImageFilter.GaussianBlur(width*.035))
        canvas=ImageEnhance.Brightness(canvas).enhance(.52)
        # Archival inset and negative space protect the complete photograph and captions.
        foreground=ImageOps.contain(source,(round(width*.88),round(height*.64)),Image.Resampling.LANCZOS)
        x=(width-foreground.width)//2; y=(height-foreground.height)//2
        canvas.paste(foreground,(x,y))
        canvas.save(target, quality=95)
    return {"prepared":len(req["items"])}


def compose(req):
    from PIL import Image,ImageOps,ImageFilter,ImageEnhance,ImageDraw
    import numpy as np
    width,height=req["width"]*2,req["height"]*2
    for item in req["items"]:
        target=Path(item["output"])
        if target.exists():continue
        target.parent.mkdir(parents=True,exist_ok=True)
        original=ImageOps.exif_transpose(Image.open(item["layers"][-1]["path"])).convert("RGB")
        blur=ImageOps.fit(original,(width,height),Image.Resampling.LANCZOS).filter(ImageFilter.GaussianBlur(width*.045))
        # A quiet archival surface replaces the giant blurred duplicate. The
        # original remains intact in each photographic layer, with no invented detail.
        canvas=Image.blend(Image.new("RGB",(width,height),(20,24,27)),blur,.09).convert("RGBA")
        for layer in item["layers"]:
            source=ImageOps.exif_transpose(Image.open(layer["path"])).convert("RGB")
            r=layer["placement"];w=round(r["width"]*width);h=round(r["height"]*height)
            photo=ImageOps.contain(source,(w,h),Image.Resampling.LANCZOS)
            border=max(2,round(width*.0025));photo=ImageOps.expand(photo,border=border,fill=(202,197,184)).convert("RGBA")
            if layer["rotation"]:photo=photo.rotate(layer["rotation"],Image.Resampling.BICUBIC,expand=True)
            x=round((r["x"]+r["width"]/2)*width-photo.width/2);y=round((r["y"]+r["height"]/2)*height-photo.height/2)
            shadow=Image.new("RGBA",(width,height));shadow.paste((0,0,0,145),(x+12,y+20,x+12+photo.width,y+20+photo.height));shadow=shadow.filter(ImageFilter.GaussianBlur(width*.012))
            canvas=Image.alpha_composite(canvas,shadow);canvas.alpha_composite(photo,(x,y))
        canvas.convert("RGB").save(target,quality=96)
    return {"composed":len(req["items"])}

def matte(req):
    from PIL import Image
    import numpy as np
    w,h=req["width"],req["height"]
    a=np.zeros((h,w,4),dtype=np.uint8)
    for y in range(h):
        top=max(0,1-y/(h*.17))*.55
        bottom=min(1,max(0,(y/h-.70)/.13))*.94
        a[y,:,0:3]=[12,16,20];a[y,:,3]=round(max(top,bottom)*255)
    Image.fromarray(a).save(req["output"])
    return {"matte":req["output"]}


def layer_assets(req):
    from PIL import Image,ImageOps,ImageFilter,ImageDraw
    import numpy as np
    width,height=req["width"]*2,req["height"]*2
    if req.get("shadeOutput") and not Path(req["shadeOutput"]).exists():
        shade=np.zeros((height,width,4),dtype=np.uint8)
        x=np.arange(width,dtype=np.float32)/width
        u=np.clip((x-.34)/.34,0,1);alpha=.93*(1-u*u*(3-2*u))
        shade[:,:,0:3]=[17,21,24];shade[:,:,3]=(alpha[None,:]*255).astype(np.uint8)
        Image.fromarray(shade).save(req["shadeOutput"])
    for item in req["backgrounds"]:
        target=Path(item["output"])
        if target.exists():continue
        original=ImageOps.exif_transpose(Image.open(item["path"])).convert("RGB")
        blur=ImageOps.fit(original,(width,height),Image.Resampling.LANCZOS).filter(ImageFilter.GaussianBlur(width*.065))
        canvas=np.asarray(Image.blend(Image.new("RGB",(width,height),(21,25,27)),blur,.055)).astype(np.float32)
        # Texture and broad lighting belong to the background, never the evidence.
        rng=np.random.default_rng(1729)
        light=rng.normal(0,.65,(height,width,1)).astype(np.float32)
        y,x=np.ogrid[:height,:width]
        falloff=np.clip(1-((x/width-.30)**2*.22+(y/height-.30)**2*.18),.72,1)[...,None]
        canvas=np.clip(canvas*falloff+light,0,255).astype(np.uint8)
        target.parent.mkdir(parents=True,exist_ok=True);Image.fromarray(canvas).save(target,quality=96)
    for item in req["layers"]:
        target=Path(item["output"])
        if target.exists():continue
        source=ImageOps.exif_transpose(Image.open(item["path"])).convert("RGB")
        source.thumbnail((width*1.45,height*1.05),Image.Resampling.LANCZOS)
        # Transparent padding allows a restrained real shadow without baking
        # photographs together. Their original aspect ratio is retained.
        w,h=source.size;px=max(3,round(w*.018));py=max(3,round(h*.018))
        canvas=Image.new("RGBA",(w+px*2,h+py*2))
        shadow=Image.new("RGBA",canvas.size)
        ImageDraw.Draw(shadow).rectangle((px+1,py+2,px+w+1,py+h+2),fill=(0,0,0,120))
        shadow=shadow.filter(ImageFilter.GaussianBlur(max(1,w*.006)))
        canvas=Image.alpha_composite(canvas,shadow)
        if item["surface"]=="paper":
            ImageDraw.Draw(canvas).rectangle((px-1,py-1,px+w,py+h),fill=(201,196,182,255))
        canvas.paste(source,(px,py))
        target.parent.mkdir(parents=True,exist_ok=True);canvas.save(target)
    return {"backgrounds":len(req["backgrounds"]),"layers":len(req["layers"])}

def presentation(req):
    """Cheap, conservative photometry, independent of CLIP/OCR model caches."""
    from PIL import Image,ImageOps
    import numpy as np
    import cv2
    results=[]
    for asset in req["assets"]:
        if asset["mediaKind"]!="image":continue
        cache=Path(req["cacheDir"])/(asset["sha256"]+"-presentation-v3.json")
        if cache.exists():
            value=json.loads(cache.read_text(encoding="utf-8"))
        else:
            im=ImageOps.exif_transpose(Image.open(asset["path"])).convert("RGB");im.thumbnail((640,640))
            a=np.asarray(im).astype(np.float32);h,w=a.shape[:2];n=max(2,round(min(h,w)*.035))
            edges=np.concatenate([a[:n].reshape(-1,3),a[-n:].reshape(-1,3),a[:,:n].reshape(-1,3),a[:,-n:].reshape(-1,3)])
            bg=np.median(edges,axis=0);uniform=float(np.mean(np.max(np.abs(edges-bg),axis=1)<18))
            value={"version":"presentation-v3","background":[int(x) for x in bg],"borderUniformity":round(uniform,4)}
            gray=cv2.cvtColor(a.astype(np.uint8),cv2.COLOR_RGB2GRAY)
            edges_map=cv2.Canny(gray,60,140)>0
            value["quietAreas"]=[]
            for x,y,rw,rh in [(0,0,.5,.65),(.5,0,.5,.65),(0,0,1,.35),(0,.65,1,.35)]:
                patch=gray[round(y*h):round((y+rh)*h),round(x*w):round((x+rw)*w)]
                density=float(edges_map[round(y*h):round((y+rh)*h),round(x*w):round((x+rw)*w)].mean())
                value["quietAreas"].append({"region":{"x":x,"y":y,"width":rw,"height":rh},"edgeDensity":round(density,5),"luminanceStd":round(float(patch.std()),3)})
            if uniform>.94 and float(bg.max())<45:
                contrast=np.max(np.abs(a-bg),axis=2);mask=(contrast>35).astype(np.uint8)
                count,labels,stats,_=cv2.connectedComponentsWithStats(mask,8)
                keep=[i for i in range(1,count) if stats[i,cv2.CC_STAT_AREA]>w*h*.002]
                reliable=np.isin(labels,keep);ys,xs=np.where(reliable)
                if len(xs)>w*h*.02:
                    x0=max(0,int(xs.min())-round(w*.14));x1=min(w,int(xs.max())+round(w*.14));y0=max(0,int(ys.min())-round(h*.10));y1=min(h,int(ys.max())+round(h*.10))
                    retained=float(contrast[y0:y1,x0:x1][contrast[y0:y1,x0:x1]>35].sum()/max(1,contrast[contrast>35].sum()))
                    if x0>0 and y0>0 and x1<w-1 and y1<h-1 and retained>.97 and (x1-x0)*(y1-y0)<w*h*.70:
                        value.update(foreground={"x":x0/w,"y":y0/h,"width":(x1-x0)/w,"height":(y1-y0)/h},retainedContrast=round(retained,5))
            cache.parent.mkdir(parents=True,exist_ok=True);cache.write_text(json.dumps(value),encoding="utf-8")
        results.append({"assetId":asset["id"],"presentation":value})
    return {"results":results}

def inspect_image(req):
    from PIL import Image,ImageOps
    with Image.open(req["path"]) as image:
        image.load()
        oriented=ImageOps.exif_transpose(image)
        return {"width":oriented.width,"height":oriented.height,"format":image.format}

def regional(req):
    import numpy as np
    import onnxruntime as ort
    from PIL import Image,ImageOps
    from tokenizers import Tokenizer
    cache=Path(req["cacheDir"]);cache.mkdir(parents=True,exist_ok=True)
    model_dir=Path(req["modelDir"])/"clip-vit-b32"
    revision=json.loads((model_dir/"manifest.json").read_text())["revision"]
    options=ort.SessionOptions();options.intra_op_num_threads=4;options.inter_op_num_threads=1
    tokenizer=Tokenizer.from_file(str(model_dir/"tokenizer.json"));tokenizer.enable_truncation(max_length=77);tokenizer.enable_padding(length=77,pad_id=49407,pad_token="<|endoftext|>")
    subject_keys=list(req["queries"])
    queries={**req["queries"],"face":"a close photograph of a human face","object":"a scene, object, or textured surface without a human face"}
    for record in req["analysis"]:
        if record.get("understanding",{}).get("caption"):
            queries["observation:"+record["assetId"]]=record["understanding"]["caption"]
    keys=list(queries);encoded=tokenizer.encode_batch(list(queries.values()))
    text_model=ort.InferenceSession(str(model_dir/"text_model_quantized.onnx"),options,providers=["CPUExecutionProvider"])
    batches=[]
    for start in range(0,len(encoded),8):
        batch=encoded[start:start+8]
        ids=np.array([e.ids for e in batch],dtype=np.int64);mask=np.array([e.attention_mask for e in batch],dtype=np.int64)
        outputs=text_model.run(None,{i.name:ids if i.name=="input_ids" else mask for i in text_model.get_inputs()})
        batches.append(outputs[[o.name for o in text_model.get_outputs()].index("text_embeds")])
    vectors=np.concatenate(batches);vectors=vectors/np.linalg.norm(vectors,axis=-1,keepdims=True);del text_model
    vision=None;result=[];hits=0
    for asset in req["assets"]:
        record=next(r for r in req["analysis"] if r["assetId"]==asset["id"])
        candidates=[]
        for face in record["faces"][:4]:
            x=max(0,face["x"]-face["width"]*.25);y=max(0,face["y"]-face["height"]*.2)
            candidates.append(("face",{"x":x,"y":y,"width":min(1-x,face["width"]*1.5),"height":min(1-y,face["height"]*1.45)}))
        objects=sorted(record.get("understanding",{}).get("objects",[]),key=lambda o:-(o["repeatability"]*o["region"]["width"]*o["region"]["height"]))
        for obj in objects[:8]:
            r=obj["region"]
            if obj["repeatability"]>=.65 and .025<=r["width"]*r["height"]<=.80:
                candidates.append(("object",r))
        s=record["saliency"];cx=s["x"]+s["width"]/2;cy=s["y"]+s["height"]/2
        candidates.append(("contrast",{"x":max(0,min(.45,cx-.275)),"y":max(0,min(.45,cy-.275)),"width":.55,"height":.55}))
        if record.get("readableLines"):
            lines=[l["region"] for l in record["readableLines"] if l["region"]["y"]<.4]
            if lines:
                x=max(0,min(r["x"] for r in lines)-.03);y=max(0,min(r["y"] for r in lines)-.02)
                candidates.append(("text",{"x":x,"y":y,"width":min(1-x,max(r["x"]+r["width"] for r in lines)-x+.03),"height":min(1-y,max(r["y"]+r["height"] for r in lines)-y+.02)}))
        target=cache/(asset["sha256"]+"-"+digest(["regions-v2",revision,candidates])[:16]+".json")
        if target.exists():
            regions=json.loads(target.read_text());hits+=1
        else:
            if vision is None:vision=ort.InferenceSession(str(model_dir/"vision_model_quantized.onnx"),options,providers=["CPUExecutionProvider"])
            image=ImageOps.exif_transpose(Image.open(asset.get("previewPath") or asset["path"])).convert("RGB");regions=[]
            for kind,r in candidates:
                crop=image.crop((round(r["x"]*image.width),round(r["y"]*image.height),round((r["x"]+r["width"])*image.width),round((r["y"]+r["height"])*image.height)))
                square=Image.new("RGB",(max(crop.size),)*2,(127,127,127));square.paste(crop,((square.width-crop.width)//2,(square.height-crop.height)//2));pixels=np.asarray(square.resize((224,224),Image.Resampling.BICUBIC),dtype=np.float32)/255
                pixels=((pixels-[.48145466,.4578275,.40821073])/[.26862954,.26130258,.27577711]).transpose(2,0,1)[None].astype(np.float32)
                outputs=vision.run(None,{"pixel_values":pixels});embedding=outputs[[o.name for o in vision.get_outputs()].index("image_embeds")][0];embedding/=np.linalg.norm(embedding)
                regions.append({"region":r,"kind":kind,"embedding":embedding.tolist()})
            target.write_text(json.dumps(regions))
        scored=[]
        for region in regions:
            scores=dict(zip(keys,(vectors@np.asarray(region["embedding"])).tolist()))
            obj=next((o for o in objects if region["kind"]=="object" and o["region"]==region["region"]),None)
            scored.append({"region":region["region"],"kind":region["kind"],**({"label":obj["label"],"repeatability":obj["repeatability"]} if obj else {}),"subjectScores":{k:round(v,6) for k,v in scores.items() if k in subject_keys},"faceScore":round(scores["face"]-scores["object"],6)})
        observed="observation:"+asset["id"]
        caption_scores={k:round(float(vectors[keys.index(k)]@vectors[keys.index(observed)]),6) for k in subject_keys} if observed in keys else {}
        result.append({"assetId":asset["id"],"regions":scored,"captionScores":caption_scores})
    return {"results":result,"cachedAssets":hits,"modelRevision":revision,"method":"Actual CLIP embeddings of measured face, text and broad contrast regions; no identity inference"}


if __name__ == "__main__":
    try:
        sys.stdin.reconfigure(encoding="utf-8")
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
        tick=time.monotonic()
        request=json.load(sys.stdin)
        from panels import decompose
        from photo_identity import verify_copies
        from verify_coverage import verify_coverage
        result={"verify-copies":verify_copies,"verify-coverage":verify_coverage,"decompose":decompose,"analyze":analyze,"align":align,"prepare":prepare,"compose":compose,"matte":matte,"regional":regional,"inspect-image":inspect_image,"layer-assets":layer_assets,"presentation":presentation}[request["operation"]](request)
        peak=None
        if os.name=="nt":
            import ctypes
            from ctypes import wintypes
            class Counters(ctypes.Structure):
                _fields_=[("cb",wintypes.DWORD),("PageFaultCount",wintypes.DWORD)]+[(name,ctypes.c_size_t) for name in ["PeakWorkingSetSize","WorkingSetSize","QuotaPeakPagedPoolUsage","QuotaPagedPoolUsage","QuotaPeakNonPagedPoolUsage","QuotaNonPagedPoolUsage","PagefileUsage","PeakPagefileUsage"]]
            counters=Counters();counters.cb=ctypes.sizeof(counters)
            ctypes.windll.psapi.GetProcessMemoryInfo(ctypes.c_void_p(-1),ctypes.byref(counters),counters.cb)
            peak=round(counters.PeakWorkingSetSize/1024**2,2)
        result["_performance"]={"seconds":round(time.monotonic()-tick,3),"peakWorkingSetMiB":peak}
        print(json.dumps(result))
    except Exception as exc:
        print(str(exc),file=sys.stderr)
        sys.exit(1)

