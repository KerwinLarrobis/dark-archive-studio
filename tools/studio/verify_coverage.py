"""Compare decoded, settled picture layers with the actual supplied photographs."""
import cv2 as cv
import numpy as np
from PIL import Image, ImageOps

def verify_coverage(req):
    video=cv.VideoCapture(req["output"])
    checks=[]
    current=-1
    cache={}
    try:
        lettering = {}
        blends = {}
        for sample in sorted(req["samples"] + req.get("titles", []) + req.get("blends", []), key=lambda s: s["frame"]):
            target=sample["frame"]
            while current<target:
                if not video.grab():
                    raise ValueError("Missing rendered frame "+str(target))
                current+=1
            ok,image=video.retrieve()
            if not ok:
                raise ValueError("Undecodable picture at frame "+str(target))
            h,w=image.shape[:2]
            if "blend" in sample:
                # Blur away small camera drift and exclude the subtitle band.
                key=sample["blend"]
                frames=blends.setdefault(key,[])
                frames.append(cv.resize(cv.cvtColor(image[:int(.74*h)],cv.COLOR_BGR2GRAY),
                                        (48,64),interpolation=cv.INTER_AREA).astype(np.float32))
                if len(frames)==3:
                    start,mid,end=frames
                    delta=end-start
                    progress=float(np.sum((mid-start)*delta)/max(1,np.sum(delta*delta)))
                    if np.std(delta)>10 and not .12<progress<.88:
                        raise ValueError(f"Missing or abrupt planned dissolve in {key} at {target}")
                    checks.append(dict(dissolve=key,frame=target,progress=round(progress,3)))
                continue
            if "line" in sample:
                # Check persistent bright strokes where the settled headline is
                # expected. This is a visibility check, not a transcript test.
                x, y = int(sample["x"]*w), int(sample["y"]*h)
                roi = image[y:y+int(sample["size"]*w), x:x+int(sample["width"]*w)]
                bright = cv.cvtColor(roi, cv.COLOR_BGR2GRAY) > 180
                first = lettering.setdefault(sample["line"], bright)
                retained = np.count_nonzero(first & bright)/max(1, np.count_nonzero(first))
                if sample.get("exit"):
                    # Reject a retained headline, but allow a light incoming image.
                    if retained>.9 and np.count_nonzero(first & bright)/max(1,np.count_nonzero(bright))>.85:
                        raise ValueError(f"Graphic remains after its planned exit at frame {target}")
                    checks.append(dict(graphicExit=sample["line"],frame=target,retained=round(retained,3)))
                    continue
                if bright.mean() < .003 or retained < .65:
                    raise ValueError(f"Planned lettering disappeared or moved at frame {target}. Review the title layout and timing.")
                checks.append(dict(titleLine=sample["line"], frame=target, retained=round(retained,3)))
                continue
            path=sample["path"]
            if "sourceTime" in sample:
                clip=cv.VideoCapture(path)
                try:
                    clip.set(cv.CAP_PROP_POS_MSEC,sample["sourceTime"]*1000)
                    ok,source=clip.read()
                    if not ok:
                        raise ValueError("Cannot verify supplied clip at "+str(target))
                    src=cv.cvtColor(source,cv.COLOR_BGR2GRAY)
                finally:
                    clip.release()
                scale=min(w/src.shape[1],h/src.shape[0])
                width,height=src.shape[1]*scale/w,src.shape[0]*scale/h
                b=dict(x=(1-width)/2,y=(1-height)/2,width=width,height=height)
            else:
                if path not in cache:
                    with Image.open(path) as im:
                        src=ImageOps.exif_transpose(im).convert("L")
                        src.thumbnail((640,640))
                        cache[path]=np.asarray(src)
                src=cache[path]
                b=sample["box"]
            x,y,bw,bh=[round(b[k]*n) for k,n in zip(("x","y","width","height"),(w,h,w,h))]
            left,top,right,bottom=max(0,x),max(0,y),min(w,x+bw),min(h,y+bh)
            if min(right-left,bottom-top)<10:
                raise ValueError("Photograph outside frame at "+str(target))
            actual=cv.cvtColor(image[top:bottom,left:right],cv.COLOR_BGR2GRAY)
            # Project only the visible part, avoiding allocation of an enlarged canvas.
            transform=np.float32([[bw/src.shape[1],0,x-left],[0,bh/src.shape[0],y-top]])
            expected=cv.warpAffine(src,transform,(right-left,bottom-top),borderMode=cv.BORDER_REPLICATE)
            normalize=lambda im:cv.resize(im,(96,96),interpolation=cv.INTER_AREA)[7:-7,7:-7]
            ref,seen=normalize(expected),normalize(actual)
            score=float(cv.matchTemplate(seen,ref,cv.TM_CCOEFF_NORMED)[0,0])
            inliers=0
            if score<.32:
                sift=cv.SIFT_create(nfeatures=450)
                a,ad=sift.detectAndCompute(src,None)
                small=cv.resize(actual,None,fx=480/max(actual.shape),fy=480/max(actual.shape))
                b,bd=sift.detectAndCompute(small,None)
                if ad is not None and bd is not None and len(bd)>1:
                    pairs=[m for m,n in cv.BFMatcher().knnMatch(ad,bd,k=2) if m.distance<.76*n.distance]
                    if len(pairs)>=5:
                        mat,mask=cv.estimateAffinePartial2D(np.float32([a[m.queryIdx].pt for m in pairs]),np.float32([b[m.trainIdx].pt for m in pairs]))
                        if mat is not None and np.linalg.norm(mat[0,:2])>.05:
                            inliers=int(mask.sum())
            if seen.std()<3 or (score<.12 and inliers<5):
                raise ValueError(f"Cannot verify planned photograph in {sample['shot']} at frame {target}. Inspect rendered coverage before release.")
            checks.append(dict(shot=sample["shot"],frame=target,asset=sample["asset"],similarity=round(score,3),inliers=inliers))
    finally:
        video.release()
    return dict(checks=checks)
