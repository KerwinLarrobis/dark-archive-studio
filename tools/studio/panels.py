"""Conservative straight panel boundaries and geometrically verified reuse."""
import hashlib
from pathlib import Path
import cv2 as cv
import numpy as np
from PIL import Image, ImageOps

def panels(gray, x=0, y=0, depth=0, confidence=1.):
    h,w=gray.shape
    best=(0.,0,0)
    if depth<3:
        for axis,a in enumerate((gray,gray.T)):
            if len(a)<320: continue
            diff=np.abs(np.diff(a.astype(np.float32),axis=0))
            edge=(diff>18).mean(1)
            for k in np.argsort(-edge)[:30]:
                i=int(k)+1
                if min(i,len(a)-i)<145: continue
                margin=a[i-2:i+2].std(axis=1).min()
                strength=float(edge[k])
                if strength>.78 or (strength>.49 and margin<9):
                    best=max(best,(strength,axis,i))
    if best[0]:
        score,axis,i=best
        for j,b in enumerate(np.split(gray,[i],axis=axis)):
            yield from panels(b,x+j*i*axis,y+j*i*(1-axis),depth+1,min(score,confidence))
    elif depth and min(w,h)>=165 and w*h>=50000 and max(w,h)<4*min(w,h) and gray.std()>24:
        yield (x,y,w,h),round(confidence,3)

def cuts_evidence(box, shape, protected):
    """Reject partial faces or OCR lines, allowing detector rounding at seams."""
    x,y,w,h=box
    height,width=shape
    for r in protected:
        left,top=r['x']*width,r['y']*height
        rw,rh=r['width']*width,r['height']*height
        dx=max(0,min(x+w,left+rw)-max(x,left))
        dy=max(0,min(y+h,top+rh)-max(y,top))
        fraction=dx*dy/max(1,rw*rh)
        if .04<fraction<.96:
            return True
    return False

def decompose(req):
    root=Path(req['cacheDir'])
    root.mkdir(exist_ok=True,parents=True)
    children=[]
    known={a['sha256'] for a in req['assets']}
    for a in sorted(req['assets'],key=lambda a:a['id']):
        if a['mediaKind']!='image': continue
        im=ImageOps.exif_transpose(Image.open(a['path'])).convert('RGB')
        gray=np.asarray(im.convert('L'))
        if a['id'] not in req['composites']: continue
        for (x,y,w,h),score in panels(gray):
            if cuts_evidence((x,y,w,h),gray.shape,req.get("protected",{}).get(a["id"],[])):
                continue
            crop=gray[y:y+h,x:x+w]
            sharp=float(cv.Laplacian(crop,cv.CV_64F).var())
            if sharp<15: continue
            data=cv.imencode('.png',np.asarray(im.crop((x,y,x+w,y+h)))[:,:,::-1])[1].tobytes()
            sha=hashlib.sha256(data).hexdigest()
            if sha in known: continue
            known.add(sha)
            file=root/(sha+'.png')
            if not file.exists() or hashlib.sha256(file.read_bytes()).hexdigest()!=sha:
                file.write_bytes(data)
            key='asset-'+sha
            children.append(dict(id=key,sha256=sha,path=str(file),mediaKind='image',originalName=sha+'.png',
                derivation=dict(parentId=a['id'],pixels=[x,y,w,h],edgeSupport=score,sharpness=sharp,version='panels-v1')))
    # A derived panel can match a supplied stand-alone photograph, but mere
    # projective feature overlap cannot unite two distinct images.
    from photo_identity import find_copies
    matches=find_copies(req["assets"]+children)
    return dict(children=children,matches=matches)
