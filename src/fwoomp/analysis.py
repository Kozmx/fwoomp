"""Numbers that describe a mix, for scripts and assistants that cannot hear it."""

import numpy as np

from . import dsp

BANDS = {"sub": (20, 80), "low": (80, 250), "mid": (250, 2000), "presence": (2000, 6000), "air": (6000, 20000)}


def band_balance(x):
    """Share of energy per band, in percent."""
    power = np.sum(np.abs(np.fft.rfft(x, axis=0)) ** 2, axis=1)
    freq = np.fft.rfftfreq(len(x), 1 / dsp.RATE)
    parts = {k: float(np.sum(power[(freq >= lo) & (freq < hi)])) for k, (lo, hi) in BANDS.items()}
    total = sum(parts.values()) or 1.0
    return {k: round(100 * v / total, 1) for k, v in parts.items()}


def describe(x):
    level = np.max(np.abs(x), axis=1)
    loud = np.flatnonzero(level > np.max(level) * 0.1)
    return {
        "seconds": round(len(x) / dsp.RATE, 3),
        "audible_from": round(float(loud[0]) / dsp.RATE, 4) if len(loud) else None,
        "loudest_at": round(int(np.argmax(level)) / dsp.RATE, 4),
        "true_peak_db": round(dsp.gain_to_db(dsp.true_peak(x)), 2),
        "lufs": round(dsp.loudness(x), 1),
        "bands_percent": band_balance(x),
    }


def analyze(studio, project):
    y, limited = studio.mix(project)
    energy = float(np.sum(y**2)) / 2
    mono = float(np.sum(dsp.to_mono(y) ** 2))
    out = {
        "name": project["name"],
        "mix": describe(y),
        "turned_down_db": round(limited, 2),
        "mono_change_db": round(10 * np.log10(max(mono, 1e-12) / max(energy, 1e-12)), 1),
        "missing": studio.missing(project),
        "layers": [],
    }
    active = dsp.audible(project["tracks"])
    for i, t in enumerate(project["tracks"]):
        layer = {"index": i, "label": t["label"], "src": t["src"]}
        if t not in active or t["src"] not in studio.files:
            layer["silent"] = True
        else:
            # Alone, without master settings, but at its real place on the timeline.
            x, _ = dsp.mix({"tracks": [{**t, "solo": False}]}, studio._clip)
            if x is None:
                layer["silent"] = True
            else:
                layer.update(describe(x))
        out["layers"].append(layer)
    return out
