"""Photographic identity from dense, aligned pixels. Features propose alignment only."""
import hashlib
import math
from itertools import combinations

import cv2 as cv
import numpy as np
from PIL import Image, ImageOps

VERSION = "photo-identity-v1"


def describe(asset):
    # Work with the original, oriented RGB pixels. Never compare video preview stills.
    with Image.open(asset["path"]) as raw:
        image = ImageOps.exif_transpose(raw).convert("RGB")
        pixels = np.asarray(image)
        digest = hashlib.sha256(str(image.size).encode() + pixels.tobytes()).hexdigest()
        scale = 512 / max(image.size)
        small = cv.resize(pixels, None, fx=scale, fy=scale,
                          interpolation=cv.INTER_AREA if scale < 1 else cv.INTER_CUBIC)
    gray = cv.cvtColor(small, cv.COLOR_RGB2GRAY)
    return {"id": asset["id"], "hash": digest, "gray": gray, "features": None}


def dense_match(first, second, matrix=None):
    """Compare most of both complete photographs, including textured local tiles."""
    if matrix is None:
        # The aspect test prevents stretching one composition into another.
        h, w = first.shape
        h2, w2 = second.shape
        if abs(math.log((w/h)/(w2/h2))) > .018:
            return None
        aligned = cv.resize(first, (w2, h2), interpolation=cv.INTER_LINEAR)
        coverage = [1., 1.]
        mask = np.ones_like(second, dtype=np.uint8)
    else:
        h, w = second.shape
        aligned = cv.warpAffine(first, matrix, (w, h), flags=cv.INTER_LINEAR)
        mask = cv.warpAffine(np.ones_like(first, dtype=np.uint8), matrix, (w, h),
                             flags=cv.INTER_NEAREST)
        inverse = cv.invertAffineTransform(matrix)
        back = cv.warpAffine(np.ones_like(second, dtype=np.uint8), inverse,
                             (first.shape[1], first.shape[0]), flags=cv.INTER_NEAREST)
        coverage = [float(back.mean()), float(mask.mean())]
        if min(coverage) < .78:
            return None

    mask = cv.erode(mask, np.ones((5, 5), np.uint8)).astype(bool)
    a = cv.GaussianBlur(aligned.astype(np.float32), (3, 3), .65)
    b = cv.GaussianBlur(second.astype(np.float32), (3, 3), .65)
    x, y = a[mask], b[mask]
    if len(x) < 2500 or min(x.std(), y.std()) < 12:
        return None
    gain = float(y.std()/x.std())
    offset = float(y.mean()-gain*x.mean())
    if not .88 <= gain <= 1.14 or abs(offset) > 16:
        return None
    a = a*gain+offset
    error = np.abs(a-b)
    e = error[mask]
    corr = float(np.corrcoef(a[mask], y)[0, 1])
    if corr < .985 or e.mean() > 5.0 or np.quantile(e, .90) > 12 or (e > 22).mean() > .025:
        return None

    # A scene with the same background but a different subject can have strong
    # global correlation. Require agreement across ALL sufficiently covered
    # tiles, including local edges, rather than a matching feature cluster.
    textured = 0
    ay, ax = np.gradient(a)
    by, bx = np.gradient(b)
    for ys in np.array_split(np.arange(b.shape[0]), 6):
        for xs in np.array_split(np.arange(b.shape[1]), 6):
            index = np.ix_(ys, xs)
            inside = mask[index]
            if inside.mean() < .65:
                continue
            local = error[index][inside]
            if local.mean() > 8 or (local > 22).mean() > .08:
                return None
            ga = np.concatenate([ax[index][inside], ay[index][inside]])
            gb = np.concatenate([bx[index][inside], by[index][inside]])
            if max(ga.std(), gb.std()) >= 5:
                textured += 1
                similarity = float(np.dot(ga, gb) / max(1e-6, np.linalg.norm(ga)*np.linalg.norm(gb)))
                if similarity < .90:
                    return None
    if textured < 6:
        return None
    return {"coverage": [round(c, 4) for c in coverage], "correlation": round(corr, 5),
            "meanError": round(float(e.mean()), 3)}


def proposed_alignment(a, b, sift):
    for photo in (a, b):
        if photo["features"] is None:
            photo["features"] = sift.detectAndCompute(photo["gray"], None)
    p, d = a["features"]
    q, e = b["features"]
    if d is None or e is None or len(d) < 24 or len(e) < 24:
        return None
    pairs = cv.BFMatcher().knnMatch(d, e, k=2)
    good = [m for pair in pairs if len(pair) == 2 for m, n in [pair] if m.distance < .68*n.distance]
    if len(good) < 24:
        return None
    u = np.float32([p[m.queryIdx].pt for m in good])
    v = np.float32([q[m.trainIdx].pt for m in good])
    matrix, mask = cv.estimateAffinePartial2D(u, v, ransacReprojThreshold=1.5)
    if matrix is None or mask.sum() < 24 or mask.mean() < .72:
        return None
    inliers = mask.ravel() > 0
    span = [cv.contourArea(cv.convexHull(points[inliers]))/photo["gray"].size
            for points, photo in ((u, a), (v, b))]
    if min(span) < .22:
        return None
    scale = math.hypot(matrix[0, 0], matrix[1, 0])
    angle = abs(math.degrees(math.atan2(matrix[1, 0], matrix[0, 0])))
    if not .7 <= scale <= 1.43 or angle > 1.5:
        return None
    return matrix, int(mask.sum()), span


def compare(a, b, sift):
    evidence = {"ids": [a["id"], b["id"]], "version": VERSION, "inliers": 0, "span": [1., 1.]}
    if a["hash"] == b["hash"]:
        return dict(evidence, method="identical-pixels", coverage=[1., 1.], correlation=1., meanError=0.)
    pixels = dense_match(a["gray"], b["gray"])
    if pixels:
        return dict(evidence, method="aligned-pixels", **pixels)
    if sift is None:
        return None
    alignment = proposed_alignment(a, b, sift)
    if alignment is None:
        return None
    matrix, inliers, span = alignment
    pixels = dense_match(a["gray"], b["gray"], matrix)
    if pixels:
        return dict(evidence, inliers=inliers, span=span, method="aligned-pixels", **pixels)


def find_copies(assets):
    cv.setNumThreads(2)
    photos = []
    for asset in assets:
        if asset["mediaKind"] != "image":
            continue
        try:
            photos.append(describe(asset))
        except (OSError, ValueError, cv.error):
            # A comparison failure is uncertainty, never a production blocker.
            # The normal media analysis independently handles invalid uploads.
            continue
    try:
        sift = cv.SIFT_create(nfeatures=700)
    except (AttributeError, cv.error):
        sift = None
    matches = []
    for a, b in combinations(photos, 2):
        try:
            result = compare(a, b, sift)
            if result is not None:
                matches.append(result)
        except (ValueError, ArithmeticError, cv.error, np.linalg.LinAlgError):
            continue
    return matches


def verify_copies(request):
    return {"matches": find_copies(request["assets"]), "version": VERSION}
