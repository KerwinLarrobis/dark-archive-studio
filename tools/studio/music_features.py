"""Small, model-free soundtrack measurements. No emotional or instrument classifier."""
import json
import subprocess
import sys
import numpy as np


def tempo(flux, energy_db, hop_seconds):
    # Require a repeated onset train, not merely a slowly swelling ambient envelope.
    # Spectral flutter alone (e.g. bowed strings) is insufficient. Require attacks
    # with an actual fast rise in signal energy as corroboration.
    rise = np.maximum(0, np.diff(energy_db, prepend=energy_db[0]) - 1.0)
    x = rise * (1 + flux)
    events = np.where((x[1:-1] > x[:-2]) & (x[1:-1] >= x[2:]) & (x[1:-1] > 1.0))[0]
    if len(events) < 8:
        return {"bpm": None, "confidence": 0.0}
    if len(x) < 120 or np.std(x) < 0.003:
        return {"bpm": None, "confidence": 0.0}
    x = x - np.mean(x)
    lo, hi = int(60 / 150 / hop_seconds), int(60 / 45 / hop_seconds)
    corr = np.array([np.dot(x[:-lag], x[lag:]) / (np.dot(x, x) + 1e-12)
                     for lag in range(lo, min(hi, len(x) // 3))])
    if not len(corr):
        return {"bpm": None, "confidence": 0.0}
    # Prefer the first corroborated cycle over its stronger double-period alias.
    peaks = [i for i in range(1, len(corr)-1)
             if corr[i] >= corr[i-1] and corr[i] >= corr[i+1] and corr[i] >= 0.70*np.max(corr)]
    lag = (peaks[0] if peaks else int(np.argmax(corr))) + lo
    confidence = float(max(0, corr[lag-lo]))
    # Second cycle corroboration rejects isolated changes and most nonperiodic textures.
    # Frame quantization accumulates over two cycles; allow one hop either side.
    second = max(np.dot(x[:-offset], x[offset:]) / (np.dot(x, x) + 1e-12)
                 for offset in range(2*lag-1, 2*lag+2))
    reliable = confidence > 0.32 and second > 0.22
    return {"bpm": round(60 / (lag * hop_seconds), 1) if reliable else None,
            "confidence": round(confidence, 4)}


def analyze(binary, source):
    raw = subprocess.run([binary, "-v", "error", "-i", source, "-vn", "-ac", "1",
                          "-ar", "16000", "-f", "f32le", "-"],
                         capture_output=True, check=True, timeout=120).stdout
    samples = np.frombuffer(raw, dtype="<f4")
    if len(samples) < 2048 or not np.all(np.isfinite(samples)):
        raise ValueError("Audio is empty, too short to analyze, or nonfinite")
    size, hop, rate = 2048, 512, 16000
    freq = np.fft.rfftfreq(size, 1 / rate)
    window = np.hanning(size)
    # Pool logarithmic pitch classes across octaves, independent of overall gain.
    tonal = (freq >= 95) & (freq < 2000)
    pitch = np.rint(12 * np.log2(freq[tonal] / 440)).astype(int) % 12
    bands = np.eye(12)[pitch]
    rows, previous = [], None
    # Batch at most 512 frames, avoiding a full-track spectrogram allocation.
    for start in range(0, len(samples)-size+1, hop * 512):
        end = min(len(samples), start + hop*511 + size)
        frames = np.lib.stride_tricks.sliding_window_view(samples[start:end], size)[::hop]
        mag = np.abs(np.fft.rfft(frames * window, axis=1))
        power = mag ** 2
        total = power.sum(axis=1) + 1e-12
        normalized = mag / (mag.sum(axis=1, keepdims=True) + 1e-12)
        prior = np.vstack([previous if previous is not None else normalized[0], normalized[:-1]])
        flux = np.maximum(normalized-prior, 0).sum(axis=1)
        previous = normalized[-1]
        chroma = mag[:, tonal] @ bands
        chroma /= chroma.sum(axis=1, keepdims=True) + 1e-12
        for j in range(len(frames)):
            rms = float(np.sqrt(np.mean(frames[j]**2)))
            rows.append([float((start+j*hop)/rate), 20*np.log10(max(rms, 1e-8)),
                         float((power[j]*freq).sum()/total[j]),
                         float(power[j, (freq >= 300) & (freq < 4000)].sum()/total[j]),
                         float(power[j, freq < 250].sum()/total[j]), float(flux[j]), *chroma[j]])
    a = np.array(rows)
    # Count rising attacks only once per 128 ms, ignoring low-level noise.
    rises = np.flatnonzero((np.diff(a[:, 1], prepend=a[0, 1]) > 2) &
                           (a[:, 5] > .09) & (a[:, 1] > -55))
    attacks = a[rises[np.diff(rises, prepend=-10) >= 4], 0]
    bins = []
    for start in np.arange(0, len(samples)/rate, 2):
        part = a[(a[:, 0] >= start) & (a[:, 0] < start+2)]
        if not len(part):
            continue
        means = np.mean(part, axis=0)
        bins.append(dict(chroma=np.round(means[6:], 6).tolist(),
                         attacks=int(np.sum((attacks >= start) & (attacks < start+2))),
                         time=round(float(start), 3), rmsDb=round(float(means[1]), 3),
                         centroidHz=round(float(means[2]), 2), voiceBand=round(float(means[3]), 4),
                         lowBand=round(float(means[4]), 4), flux=round(float(means[5]), 4)))
    active = a[a[:, 1] > -60]
    if not len(active):
        raise ValueError("Track has no usable signal")
    transitions = []
    last = -10
    for i in range(2, len(bins)-2):
        before = np.mean([b["rmsDb"] for b in bins[i-2:i]])
        after = np.mean([b["rmsDb"] for b in bins[i:i+2]])
        delta = float(after-before)
        if abs(delta) >= 5 and bins[i]["time"] - last >= 6:
            last = bins[i]["time"]
            transitions.append({"time": last, "deltaDb": round(delta, 2),
                                "evidence": "Sustained four-second energy change; not a verified musical boundary"})
    rhythms = []
    for start in np.arange(0, len(samples)/rate-15, 30):
        part = a[(a[:, 0] >= start) & (a[:, 0] < start+30)]
        rhythms.append({"start": float(start), **tempo(part[:, 5], part[:, 1], hop/rate)})
    # Texture recurrence is deliberately weaker evidence than a repeated musical phrase.
    v = np.array([[b["rmsDb"]/12, b["centroidHz"]/2000, b["voiceBand"], b["lowBand"]] for b in bins])
    distances = [(lag*2, float(np.mean(np.linalg.norm(v[lag:]-v[:-lag], axis=1))))
                 for lag in range(6, min(len(v)//2, 61))]
    best = min(distances, key=lambda p: p[1]) if distances else None
    p20, p80 = np.percentile(active[:, 1], [20, 80])
    bounds = [0] + [t["time"] for t in transitions] + [len(samples)/rate]
    sections = []
    for start, end in zip(bounds[:-1], bounds[1:]):
        part = a[(a[:, 0] >= start) & (a[:, 0] < end)]
        if not len(part):
            continue
        db = float(np.mean(part[:, 1]))
        sections.append({"start": round(start, 3), "end": round(end, 3), "rmsDb": round(db, 3),
                         "character": "quiet" if db < p20 else "stronger-energy" if db > p80 else "sustained"})
    return dict(duration=len(samples)/rate, rmsDb=float(20*np.log10(max(np.sqrt(np.mean(samples**2)), 1e-8))),
                peakDb=float(20*np.log10(max(np.max(np.abs(samples)), 1e-8))),
                dynamicRangeDb=float(np.percentile(active[:, 1], 95)-np.percentile(active[:, 1], 10)),
                bins=bins, transitions=transitions, sections=sections, rhythm=rhythms,
                textureRecurrence={"lagSeconds": best[0], "distance": round(best[1], 4)} if best else None,
                uncertainty="Signal features do not identify emotion, instruments, vocals, historical authenticity or listening quality.")


if __name__ == "__main__":
    print(json.dumps(analyze(sys.argv[1], sys.argv[2]), allow_nan=False))
