"""Pure audio processing. Nothing in here touches the disk or the network."""

import math

import numpy as np
import soxr
from scipy.signal import butter, resample_poly, sosfilt

RATE = 48000
MAX_SECONDS = 120
ECHO_GAP = 0.155
ECHO_TAPS = 4
SILENCE = -120.0


def db_to_gain(db):
    return 10.0 ** (db / 20.0)


def gain_to_db(gain):
    return 20.0 * math.log10(gain) if gain > 1e-6 else SILENCE


# --- EQ ---------------------------------------------------------------------


def biquad(kind, freq, gain, q, fs=RATE):
    """One RBJ cookbook section. static/eq.js draws its curves with the same maths."""
    freq = max(20.0, min(float(freq), fs * 0.47))
    q = max(0.3, min(float(q), 18.0))
    gain = max(-18.0, min(float(gain), 18.0))
    if kind in ("bell", "ls", "hs") and abs(gain) < 0.01:
        return None
    w0 = 2.0 * math.pi * freq / fs
    c, s = math.cos(w0), math.sin(w0)
    alpha = s / (2.0 * q)
    if kind in ("hp", "lp", "notch"):
        a0, a1, a2 = 1.0 + alpha, -2.0 * c, 1.0 - alpha
        if kind == "hp":
            b0, b1, b2 = (1.0 + c) / 2.0, -(1.0 + c), (1.0 + c) / 2.0
        elif kind == "lp":
            b0, b1, b2 = (1.0 - c) / 2.0, 1.0 - c, (1.0 - c) / 2.0
        else:
            b0, b1, b2 = 1.0, -2.0 * c, 1.0
    elif kind == "bell":
        a = 10.0 ** (gain / 40.0)
        b0, b1, b2 = 1.0 + alpha * a, -2.0 * c, 1.0 - alpha * a
        a0, a1, a2 = 1.0 + alpha / a, -2.0 * c, 1.0 - alpha / a
    elif kind in ("ls", "hs"):
        a = 10.0 ** (gain / 40.0)
        sq = 2.0 * math.sqrt(a) * alpha
        d = 1.0 if kind == "ls" else -1.0
        b0 = a * ((a + 1.0) - d * (a - 1.0) * c + sq)
        b1 = d * 2.0 * a * ((a - 1.0) - d * (a + 1.0) * c)
        b2 = a * ((a + 1.0) - d * (a - 1.0) * c - sq)
        a0 = (a + 1.0) + d * (a - 1.0) * c + sq
        a1 = -d * 2.0 * ((a - 1.0) + d * (a + 1.0) * c)
        a2 = (a + 1.0) + d * (a - 1.0) * c - sq
    else:
        return None
    return [b0 / a0, b1 / a0, b2 / a0, 1.0, a1 / a0, a2 / a0]


def apply_eq(x, eq):
    if not eq or not eq.get("on", True):
        return x
    rows = [biquad(b["type"], b["freq"], b["gain"], b["q"]) for b in eq.get("bands", []) if b.get("on", True)]
    rows = [r for r in rows if r is not None]
    if not rows:
        return x
    return sosfilt(np.asarray(rows, dtype=np.float64), x, axis=0).astype(np.float32)


# --- Clips and mixing -------------------------------------------------------


def fade_ramp(size, curve):
    ramp = np.linspace(0, 1, size, dtype=np.float32)
    return np.power(ramp, 4.0 ** (-curve)) if abs(curve) > 1e-4 else ramp


def process_clip(x, rate, t):
    """Everything about a clip except where it sits, how loud it is and its pan."""
    if not len(x):
        return x
    if t["reverse"]:
        x = x[::-1]
    source_rate = rate * 2 ** (t["pitch"] / 12)
    if abs(source_rate - RATE) > 1e-6:
        x = soxr.resample(np.ascontiguousarray(x), source_rate, RATE)
    x = np.array(x[: RATE * MAX_SECONDS], dtype=np.float32)
    if not len(x):
        return x
    if t["cut"] < 20000:
        x = sosfilt(butter(2, t["cut"], fs=RATE, output="sos"), x, axis=0).astype(np.float32)
    x = np.array(apply_eq(x, t.get("eq")), dtype=np.float32)
    for view, seconds, curve in (
        (x, t["attack"], t["attackCurve"]),
        (x[::-1], t["fade"], t["fadeCurve"]),
    ):
        size = min(len(x), round(seconds * RATE))
        if size:
            view[:size] *= fade_ramp(size, curve)[:, None]
    return x


def audible(tracks):
    solo = any(t["solo"] for t in tracks)
    return [t for t in tracks if not t["mute"] and (t["solo"] or not solo)]


def mix(project, load):
    """Sum the audible clips. `load(track)` returns processed audio at RATE.

    Returns (stereo audio, dB removed by the safety limiter) or (None, 0).
    """
    parts, size = [], 0
    for t in audible(project["tracks"]):
        x = load(t)
        if not len(x):
            continue
        angle = (1 + t["pan"]) * math.pi / 4
        level = np.array([math.cos(angle), math.sin(angle)], dtype=np.float32) * db_to_gain(t["db"])
        x = x * level
        for tap in range(ECHO_TAPS if t["echo"] else 1):
            at = round((t["start"] + ECHO_GAP * tap) * RATE)
            parts.append((at, x, t["echo"] ** tap))
            size = max(size, at + len(x))
    if not parts:
        return None, 0.0
    y = np.zeros((size, 2), np.float32)
    for at, x, level in parts:
        y[at : at + len(x)] += x * level
    y = apply_eq(y, project.get("eq"))
    reduced = 1.0
    peak = float(np.max(np.abs(y)))
    if peak > 0.92:
        reduced = 0.92 / peak
        y = y * reduced
    master = project.get("master", 0)
    if master:
        y = y * (db_to_gain(master) if master > -60 else 0.0)
        peak = float(np.max(np.abs(y)))
        if peak > 0.98:
            y = y * (0.98 / peak)
            reduced *= 0.98 / peak
    return y.astype(np.float32), -gain_to_db(reduced) if reduced < 1 else 0.0


def vary(project, rng, pitch=0.0, gain=0.0, timing=0.0):
    """A natural-sounding sibling of the project.

    Pitch moves the whole sound together so tuned layers stay in tune. Level and
    timing move per layer, which is what stops repeats sounding like a machine gun.
    """
    if not project["tracks"]:
        return project
    shift = float(rng.uniform(-pitch, pitch))
    ratio = 2 ** (shift / 12)
    first = min(t["start"] for t in project["tracks"])
    tracks, groups = [], {}
    for t in project["tracks"]:
        # Pieces split from one clip share a lane and must keep moving together.
        key = t.get("lane") or object()
        if key not in groups:
            groups[key] = (float(rng.uniform(-gain, gain)), float(rng.uniform(-timing, timing)))
        level, offset = groups[key]
        tracks.append(
            {
                **t,
                "pitch": max(-24.0, min(24.0, t["pitch"] + shift)),
                "db": max(-60.0, min(12.0, t["db"] + level)),
                "start": first + (t["start"] - first) / ratio + offset,
                "attack": t["attack"] / ratio,
                "fade": t["fade"] / ratio,
            }
        )
    late = min(t["start"] for t in tracks) - first
    for t in tracks:
        t["start"] = max(0.0, t["start"] - late)
    return {**project, "tracks": tracks}


# --- Delivery ---------------------------------------------------------------


def trim_silence(x, threshold=-60.0, tail=0.01):
    loud = np.flatnonzero(np.max(np.abs(x), axis=1) > db_to_gain(threshold))
    if not len(loud):
        return x
    out = np.array(x[loud[0] : min(len(x), loud[-1] + 1 + round(tail * RATE))])
    size = min(len(out), round(tail * RATE))
    out[len(out) - size :] *= np.linspace(1, 0, size, dtype=np.float32)[:, None]
    return out


def make_loop(x, crossfade=0.25):
    """Fold the tail over the head so the last sample runs into the first."""
    size = min(round(crossfade * RATE), len(x) // 2)
    if size < 2:
        return x
    phase = np.linspace(0, math.pi / 2, size, dtype=np.float32)[:, None]
    out = np.array(x[: len(x) - size])
    out[:size] = x[:size] * np.sin(phase) + x[len(x) - size :] * np.cos(phase)
    return out


def to_mono(x):
    return x.mean(axis=1, keepdims=True)


def true_peak(x):
    return float(np.max(np.abs(resample_poly(x, 4, 1, axis=0)))) if len(x) else 0.0


def loudness(x, rate=RATE):
    """Loudest 400 ms window in LUFS (ITU-R BS.1770 K-weighting).

    Integrated loudness is meaningless for a 90 ms click, so this reports the
    momentary maximum. Shorter sounds are padded to one full window.
    """
    if rate != RATE:
        raise ValueError("loudness expects 48 kHz audio")
    k = np.array(
        [
            [1.53512485958697, -2.69169618940638, 1.19839281085285, 1.0, -1.69065929318241, 0.73248077421585],
            [1.0, -2.0, 1.0, 1.0, -1.99004745483398, 0.99007225036621],
        ]
    )
    window = round(0.4 * RATE)
    if len(x) < window:
        x = np.pad(x, ((0, window - len(x)), (0, 0)))
    if x.shape[1] == 1:
        x = np.repeat(x, 2, axis=1) * math.sqrt(0.5)
    power = np.sum(sosfilt(k, x.astype(np.float64), axis=0) ** 2, axis=1)
    total = np.concatenate([[0.0], np.cumsum(power)])
    hop = round(0.01 * RATE)
    best = float(np.max(total[window::hop] - total[: len(total) - window : hop])) / window
    return -0.691 + 10 * math.log10(best) if best > 1e-12 else SILENCE


def normalize_level(x, mode, target, ceiling=-1.0):
    """mode: 'none', 'peak' (dBFS true peak) or 'lufs'. Never exceeds the ceiling."""
    peak = true_peak(x)
    if peak < 1e-6:
        return x
    if mode == "peak":
        gain = db_to_gain(target) / peak
    elif mode == "lufs":
        gain = db_to_gain(target - loudness(x))
    else:
        gain = 1.0
    limit = db_to_gain(max(ceiling, target) if mode == "peak" else ceiling)
    return x * min(gain, limit / peak)


def convert_rate(x, rate):
    return x if rate == RATE else soxr.resample(x, RATE, rate)
