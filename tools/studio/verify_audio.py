"""Verify the complete PCM mix against its unmodified voice and rendered bed."""
import json
import subprocess
import sys
import numpy as np


def decode(binary, file, channels):
    raw = subprocess.run([binary, "-v", "error", "-i", file, "-vn", "-ar", "48000",
                          "-ac", str(channels), "-f", "f32le", "-"],
                         capture_output=True, check=True, timeout=120).stdout
    return np.frombuffer(raw, dtype="<f4").reshape(-1, channels)


if __name__ == "__main__":
    binary, voice_file, mix_file, bed_file = sys.argv[1:]
    voice, mix, bed = decode(binary, voice_file, 1)[:, 0], decode(binary, mix_file, 2), decode(binary, bed_file, 2)
    count = min(len(voice), len(mix), len(bed))
    recovered = mix[:count] - bed[:count]
    error = recovered - voice[:count, None] * np.sqrt(0.5)
    # 0.5s active-voice windows describe masking risk, not verified intelligibility.
    ratios = []
    for start in range(0, count-24000, 24000):
        v = np.sqrt(np.mean(voice[start:start+24000]**2)) * np.sqrt(0.5)
        m = np.sqrt(np.mean(bed[start:start+24000]**2))
        if v > 10**(-35/20):
            ratios.append(float(20*np.log10(max(v, 1e-9)/max(m, 1e-9))))
    result = {"durationSeconds": len(mix)/48000, "voiceDurationSeconds": len(voice)/48000,
              "sampleCountDifference": len(mix)-len(voice), "stereoCenterGain": float(np.sqrt(0.5)),
              "voiceReconstructionMaxError": float(np.max(np.abs(error))),
              "voiceReconstructionRmsError": float(np.sqrt(np.mean(error**2))),
              "clippedSamples": int(np.sum(np.abs(mix) >= 1)),
              "nonfiniteSamples": int(np.sum(~np.isfinite(mix))),
              "voiceToBedDb": {"p10": float(np.percentile(ratios, 10)), "median": float(np.median(ratios)),
                               "minimum": float(min(ratios)), "windowsBelow10Db": sum(v < 10 for v in ratios)},
              "bedRmsDb": float(20*np.log10(max(np.sqrt(np.mean(bed**2)), 1e-9))),
              "maximumSampleStep": float(np.max(np.abs(np.diff(mix, axis=0)))),
              "interpretation": "Complete PCM verification and masking-risk proxy only; no subjective audition or verified intelligibility."}
    print(json.dumps(result, allow_nan=False))
