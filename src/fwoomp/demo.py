"""The rifle shot that opens on first launch.

Its layers come from the free Sonniss GDC bundles, which may be used in projects but not
passed on as files. So Fwoomp ships only this recipe. It reads a fraction of a second from
each original recording, about 1.5 MB in all, and builds the layers on the user's machine.
"""

import json
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote

import numpy as np
import soundfile as sf
from scipy.ndimage import uniform_filter1d
from scipy.signal import butter, fftconvolve, resample_poly, sosfilt

from .dsp import RATE
from .sources import GAMESOUNDS, read_slice

PACK = "Breakwater"
NAME = "Demo/Breakwater Rifle"
# name: file, start, seconds, saturation, mono, decay, compression
CUTS = {
    "Core": (
        "Sonniss.com - GDC 2016 - Game Audio Bundle/Pole Position Production - L110A2 LMG 5.56mm belt fed (FN MINIMI)/L110A2_LMG_5.56mm_belt_fed_1m_right_MKH8040_1_clean_Single_shots_x_2.wav",
        0.1018,
        0.185,
        2.55,
        True,
        14,
        0.38,
    ),
    "Width": (
        "Sonniss.com - GDC 2016 - Game Audio Bundle/Audiobeast - The London Warehouse Firearms Library/Audiobeast_Small_Room_H&K_416_5.56_Assault_Rifle_05m_LS5_001_Single_Shot_x1.wav",
        3.818,
        0.145,
        1.95,
        False,
        21,
        0.36,
    ),
    "Chest": (
        "Sonniss.com - GDC 2021-2023 - Game Audio Bundle/Dramatic Cat - Potato Gun – Pipe-based Cannon/Potato Gun Shot Apples Heavy Blast AB.wav",
        0.0305,
        0.159,
        2.35,
        True,
        11,
        0.27,
    ),
    "Click": (
        "Sonniss.com - GDC 2021-2023 - Game Audio Bundle/Justsoundeffects - Industrial Robot/MECHClik_Tools Metal Snapping_JSE_IR_01_Mono.wav",
        0.2188,
        0.075,
        1.8,
        True,
        4,
        0,
    ),
    "Spring": (
        "Sonniss.com - GDC 2017 - Game Audio Bundle/Fascinated Sound - Scene Shop Tool Box/Impact Nail Gun 01 Single Shot Compressed Air and Action.wav",
        0.072,
        0.129,
        1.6,
        True,
        10,
        0,
    ),
    "Clack": (
        "Sonniss.com - GDC 2017 - Game Audio Bundle/Gamemaster Audio -  Gun Sound Pack/gun_semi_auto_rifle_cock_02.wav",
        0.293,
        0.226,
        1.7,
        True,
        0,
        0,
    ),
    "Grip": (
        "Sonniss.com - GDC 2018 - Game Audio Bundle/Gamemaster Audio - Footstep and Foley Sounds/foley_sports_bag_grab_pickup_catch_04.wav",
        0.0,
        0.18,
        1.3,
        True,
        0,
        0,
    ),
    "Sleeve": (
        "Sonniss.com - GDC 2016 - Game Audio Bundle/SoundBits -  Just Whoosh 3 _ Whoosh Essentials/Whoosh_Cloth_Leather_Fight_174.wav",
        0.172,
        0.235,
        1.3,
        True,
        0,
        0,
    ),
    "Distance": (
        "Sonniss.com - GDC 2016 - Game Audio Bundle/Pole Position Production - L7A2 GPMG 7.62x51mm/L7A2_GPMG_7.62x51mm_belt_fed_50m_behind_Schoeps_B_clean_Single_shots_tracer_x_2.wav",
        0.183,
        1.16,
        1.25,
        True,
        1.5,
        0,
    ),
    "Brass": (
        "Sonniss.com - GDC 2018 - Game Audio Bundle/Gamemaster Audio - Silenced Gun Sounds/bullet_shell_bounce_wood2_05.wav",
        0.0075,
        0.163,
        1.4,
        True,
        0,
        0,
    ),
    "Skitter": (
        "Sonniss.com - GDC 2018 - Game Audio Bundle/Gamemaster Audio - Silenced Gun Sounds/bullet_shell_bounce_wood2_05.wav",
        0.272,
        0.74,
        1.3,
        False,
        0,
        0,
    ),
    "Ring": (
        "Sonniss.com - GDC 2020 - Game Audio Bundle/The Sound Pack Tree - Money/262703 - Drop Couple of Gold Coins on Coins 03.wav",
        0.0,
        0.25,
        1.3,
        True,
        0,
        0,
    ),
}


def low(x, freq):
    return sosfilt(butter(2, freq, fs=RATE, output="sos"), x, axis=0)


def high(x, freq):
    return sosfilt(butter(2, freq, btype="highpass", fs=RATE, output="sos"), x, axis=0)


def shape(x, rate, drive, mono, decay, comp):
    x = resample_poly(x, RATE, rate, axis=0)
    if mono or x.shape[1] == 1:
        x = x.mean(axis=1, keepdims=True)
    x = high(x, 28)
    x = x / np.max(np.abs(x))
    if comp:
        level = np.sqrt(np.maximum(0, uniform_filter1d(np.mean(x * x, axis=1), 192)))
        x = x * np.maximum(1, level / 0.14)[:, None] ** (-comp)
    x = resample_poly(np.tanh(resample_poly(x, 4, 1, axis=0) * drive), 1, 4, axis=0)
    return x * np.exp(-np.arange(len(x))[:, None] * decay / RATE)


def quay(core):
    """Reflections from water and concrete: a synthetic impulse response fed with the core."""
    rng = np.random.default_rng(451)
    seconds = 1.58
    t = np.arange(int(seconds * RATE)) / RATE
    ir = np.zeros((len(t), 2))
    for side in range(2):
        for k, delay in enumerate([0.012, 0.058, 0.118, 0.14, 0.215, 0.286, 0.395, 0.51]):
            at = int(RATE * (delay + 0.006 * rng.uniform(-1, 1)))
            ir[at, side] = 0.84**k * rng.choice([-1, 1]) * rng.uniform(0.55, 1)
        noise = rng.normal(size=len(t))
        body = low(noise, 650)
        mid = low(noise, 4100) - body
        tail = body * np.exp(-6.91 * t / seconds) + mid * np.exp(-9 * t / seconds)
        ir[:, side] += tail * (1 - np.exp(-t / 0.042)) * 0.037
    return fftconvolve(low(high(ir, 108), 4900), core, axes=0)


def finish(x):
    x = np.array(x)
    size = min(150, len(x) // 8)
    x[-size:] *= np.linspace(1, 0, size)[:, None]
    x[0] = 0
    return x * 0.88 / np.max(np.abs(x))


def build_pack(folder):
    """Raises OSError or ValueError when the recordings cannot be reached."""

    def get(cut):
        return read_slice(GAMESOUNDS + quote(cut[0]), cut[1], cut[2])

    with ThreadPoolExecutor(6) as pool:
        raw = dict(zip(CUTS, pool.map(get, CUTS.values())))
    sounds = {name: finish(shape(*raw[name], *cut[3:])) for name, cut in CUTS.items()}
    credit = {}
    for name, cut in CUTS.items():
        parts = cut[0].split("/")
        credit[name] = {
            "title": parts[-1],
            "author": parts[1],
            "license": "Sonniss GDC",
            "source": GAMESOUNDS + "?dir=" + quote("/".join(parts[:-1])),
        }
    t = np.arange(int(RATE * 0.19)) / RATE
    phase = 2 * np.pi * (51 * t + 1.38 * (1 - np.exp(-t / 0.013)))
    weight = np.tanh(1.3 * (np.sin(phase) + 0.18 * np.sin(2 * phase + 0.46))) * np.exp(-t * 22)
    knock = np.sin(2 * np.pi * (116 * t + 0.67 * (1 - np.exp(-t / 0.008)))) * np.exp(-t * 42)
    sounds["Weight"], sounds["Knuckle"] = finish(weight[:, None]), finish(knock[:, None])
    credit["Weight"] = credit["Knuckle"] = {"title": "Synthesized by Fwoomp", "license": "CC0"}
    sounds["Reflections"] = finish(quay(sounds["Core"]))
    credit["Reflections"] = credit["Core"]
    folder.mkdir(parents=True, exist_ok=True)
    for name, x in sounds.items():
        sf.write(folder / f"{name}.wav", x, RATE, subtype="PCM_24")
        (folder / f"{name}.wav.json").write_text(json.dumps(credit[name], indent=2), encoding="utf-8")


PROJECT = {
    "name": NAME,
    "master": -1.45,
    "eq": {
        "on": True,
        "bands": [
            {"type": "hp", "freq": 31.0, "gain": 0.0, "q": 0.71, "on": True},
            {"type": "bell", "freq": 315.0, "gain": -1.2, "q": 1.2, "on": True},
            {"type": "bell", "freq": 3400.0, "gain": -1.45, "q": 1.85, "on": True},
            {"type": "hs", "freq": 9700.0, "gain": 0.8, "q": 0.71, "on": True},
        ],
    },
    "tracks": [
        {
            "src": "Breakwater/Core.wav",
            "label": "Core",
            "start": 0.055,
            "db": 0.75,
            "pitch": -2.5,
            "attack": 0.00025,
            "fade": 0.084,
            "attackCurve": 0.24,
            "fadeCurve": -0.23,
            "eq": {
                "on": True,
                "bands": [
                    {"type": "hp", "freq": 93.0, "gain": 0.0, "q": 0.71},
                    {"type": "bell", "freq": 192.0, "gain": 3.9, "q": 0.89},
                    {"type": "bell", "freq": 480.0, "gain": -2.6, "q": 1.1},
                    {"type": "bell", "freq": 3520.0, "gain": -2.5, "q": 1.9},
                    {"type": "hs", "freq": 7800.0, "gain": -3.1, "q": 0.71},
                ],
            },
        },
        {
            "src": "Breakwater/Width.wav",
            "label": "Width",
            "start": 0.0566,
            "db": -3.4,
            "pan": 0.03,
            "pitch": -0.4,
            "attack": 0.00022,
            "fade": 0.08,
            "attackCurve": 0.24,
            "fadeCurve": -0.23,
            "eq": {
                "on": True,
                "bands": [
                    {"type": "hp", "freq": 410.0, "gain": 0.0, "q": 0.71},
                    {"type": "bell", "freq": 1900.0, "gain": 1.6, "q": 0.71},
                    {"type": "bell", "freq": 4780.0, "gain": -2.0, "q": 1.9},
                    {"type": "hs", "freq": 8900.0, "gain": 1.4, "q": 0.71},
                ],
            },
        },
        {
            "src": "Breakwater/Chest.wav",
            "label": "Chest",
            "start": 0.057,
            "db": -2.8,
            "pitch": -3.0,
            "attack": 0.0007,
            "fade": 0.104,
            "attackCurve": 0.24,
            "fadeCurve": -0.23,
            "eq": {
                "on": True,
                "bands": [
                    {"type": "hp", "freq": 72.0, "gain": 0.0, "q": 0.71},
                    {"type": "bell", "freq": 153.0, "gain": 2.2, "q": 1.0},
                    {"type": "bell", "freq": 510.0, "gain": -2.0, "q": 1.5},
                    {"type": "lp", "freq": 1160.0, "gain": 0.0, "q": 0.71},
                ],
            },
        },
        {
            "src": "Breakwater/Weight.wav",
            "label": "Sub",
            "start": 0.056,
            "db": -8.3,
            "attack": 0.0016,
            "fade": 0.101,
            "attackCurve": 0.24,
            "fadeCurve": -0.23,
            "eq": {
                "on": True,
                "bands": [
                    {"type": "hp", "freq": 33.0, "gain": 0.0, "q": 0.71},
                    {"type": "bell", "freq": 82.0, "gain": 1.7, "q": 0.71},
                    {"type": "lp", "freq": 175.0, "gain": 0.0, "q": 0.71},
                ],
            },
        },
        {
            "src": "Breakwater/Knuckle.wav",
            "label": "Knock",
            "start": 0.05585,
            "db": -8.7,
            "pitch": 4.5,
            "length": 0.093,
            "attack": 0.0005,
            "fade": 0.06,
            "attackCurve": 0.24,
            "fadeCurve": -0.23,
            "eq": {
                "on": True,
                "bands": [
                    {"type": "hp", "freq": 72.0, "gain": 0.0, "q": 0.71},
                    {"type": "bell", "freq": 153.0, "gain": 2.2, "q": 1.0},
                    {"type": "bell", "freq": 510.0, "gain": -2.0, "q": 1.5},
                    {"type": "lp", "freq": 1160.0, "gain": 0.0, "q": 0.71},
                ],
            },
        },
        {
            "src": "Breakwater/Click.wav",
            "label": "Click",
            "start": 0.023,
            "db": -11.7,
            "pan": -0.08,
            "pitch": -1.2,
            "attack": 0.0004,
            "fade": 0.022,
            "attackCurve": 0.24,
            "fadeCurve": -0.23,
            "eq": {
                "on": True,
                "bands": [
                    {"type": "hp", "freq": 540.0, "gain": 0.0, "q": 0.71},
                    {"type": "bell", "freq": 1640.0, "gain": 1.5, "q": 1.2},
                    {"type": "bell", "freq": 4190.0, "gain": -3.0, "q": 2.7},
                    {"type": "hs", "freq": 8640.0, "gain": 1.0, "q": 0.71},
                ],
            },
        },
        {
            "src": "Breakwater/Spring.wav",
            "label": "Spring",
            "start": 0.099,
            "db": -12.1,
            "pan": 0.145,
            "pitch": 1.4,
            "length": 0.078,
            "attack": 0.0003,
            "fade": 0.044,
            "attackCurve": 0.24,
            "fadeCurve": -0.23,
            "eq": {
                "on": True,
                "bands": [
                    {"type": "hp", "freq": 540.0, "gain": 0.0, "q": 0.71},
                    {"type": "bell", "freq": 1640.0, "gain": 1.5, "q": 1.2},
                    {"type": "bell", "freq": 4190.0, "gain": -3.0, "q": 2.7},
                    {"type": "hs", "freq": 8640.0, "gain": 1.0, "q": 0.71},
                ],
            },
        },
        {
            "src": "Breakwater/Clack.wav",
            "label": "Clack",
            "start": 0.128,
            "db": -12.4,
            "pan": 0.075,
            "pitch": 1.7,
            "trim": 0.078,
            "length": 0.092,
            "attack": 0.001,
            "fade": 0.026,
            "attackCurve": 0.24,
            "fadeCurve": -0.23,
            "eq": {
                "on": True,
                "bands": [
                    {"type": "hp", "freq": 540.0, "gain": 0.0, "q": 0.71},
                    {"type": "bell", "freq": 1640.0, "gain": 1.5, "q": 1.2},
                    {"type": "bell", "freq": 4190.0, "gain": -3.0, "q": 2.7},
                    {"type": "hs", "freq": 8640.0, "gain": 1.0, "q": 0.71},
                ],
            },
        },
        {
            "src": "Breakwater/Grip.wav",
            "label": "Grip",
            "start": 0.136,
            "db": -8.2,
            "pan": -0.16,
            "pitch": -1.8,
            "attack": 0.004,
            "fade": 0.064,
            "attackCurve": 0.24,
            "fadeCurve": -0.23,
            "eq": {
                "on": True,
                "bands": [
                    {"type": "hp", "freq": 65.0, "gain": 0.0, "q": 0.71},
                    {"type": "ls", "freq": 216.0, "gain": 2.7, "q": 0.71},
                    {"type": "bell", "freq": 625.0, "gain": -2.7, "q": 0.71},
                    {"type": "bell", "freq": 2380.0, "gain": 1.4, "q": 0.71},
                ],
            },
        },
        {
            "src": "Breakwater/Sleeve.wav",
            "label": "Sleeve",
            "start": 0.157,
            "db": -15.7,
            "pan": -0.21,
            "pitch": -3.0,
            "attack": 0.03,
            "fade": 0.086,
            "attackCurve": 0.24,
            "fadeCurve": -0.23,
            "eq": {
                "on": True,
                "bands": [
                    {"type": "hp", "freq": 115.0, "gain": 0.0, "q": 0.71},
                    {"type": "bell", "freq": 260.0, "gain": 1.5, "q": 0.71},
                    {"type": "bell", "freq": 710.0, "gain": -2.5, "q": 0.71},
                    {"type": "lp", "freq": 8400.0, "gain": 0.0, "q": 0.71},
                ],
            },
        },
        {
            "src": "Breakwater/Distance.wav",
            "label": "Distance",
            "start": 0.098,
            "db": -14.7,
            "pan": -0.13,
            "pitch": -2.4,
            "attack": 0.078,
            "fade": 0.41,
            "attackCurve": 0.24,
            "fadeCurve": 0.07,
            "eq": {
                "on": True,
                "bands": [
                    {"type": "hp", "freq": 76.0, "gain": 0.0, "q": 0.71},
                    {"type": "bell", "freq": 187.0, "gain": 1.9, "q": 0.71},
                    {"type": "bell", "freq": 580.0, "gain": -3.0, "q": 1.25},
                    {"type": "lp", "freq": 3000.0, "gain": 0.0, "q": 0.71},
                ],
            },
        },
        {
            "src": "Breakwater/Reflections.wav",
            "label": "Reflections",
            "start": 0.077,
            "db": -13.3,
            "pan": 0.015,
            "pitch": -1.0,
            "attack": 0.039,
            "fade": 0.5,
            "attackCurve": 0.24,
            "fadeCurve": 0.12,
            "eq": {
                "on": True,
                "bands": [
                    {"type": "hp", "freq": 105.0, "gain": 0.0, "q": 0.71},
                    {"type": "bell", "freq": 414.0, "gain": -2.5, "q": 0.71},
                    {"type": "bell", "freq": 2700.0, "gain": -1.4, "q": 0.71},
                    {"type": "lp", "freq": 6900.0, "gain": 0.0, "q": 0.71},
                ],
            },
        },
        {
            "src": "Breakwater/Brass.wav",
            "label": "Brass",
            "start": 0.446,
            "db": -20.3,
            "pan": 0.43,
            "pitch": 2.8,
            "length": 0.117,
            "attack": 0.0004,
            "fade": 0.046,
            "attackCurve": 0.24,
            "fadeCurve": -0.23,
            "eq": {
                "on": True,
                "bands": [
                    {"type": "hp", "freq": 1350.0, "gain": 0.0, "q": 0.71},
                    {"type": "bell", "freq": 6100.0, "gain": -2.4, "q": 2.1},
                    {"type": "lp", "freq": 13600.0, "gain": 0.0, "q": 0.71},
                ],
            },
        },
        {
            "src": "Breakwater/Skitter.wav",
            "label": "Skitter",
            "start": 0.605,
            "db": -26.2,
            "pan": 0.66,
            "pitch": 2.2,
            "length": 0.61,
            "attack": 0.00065,
            "fade": 0.2,
            "attackCurve": 0.24,
            "fadeCurve": -0.23,
            "eq": {
                "on": True,
                "bands": [
                    {"type": "hp", "freq": 1350.0, "gain": 0.0, "q": 0.71},
                    {"type": "bell", "freq": 6100.0, "gain": -2.4, "q": 2.1},
                    {"type": "lp", "freq": 13600.0, "gain": 0.0, "q": 0.71},
                ],
            },
        },
        {
            "src": "Breakwater/Ring.wav",
            "label": "Fine ring",
            "start": 0.462,
            "db": -25.4,
            "pan": 0.49,
            "pitch": 4.0,
            "attack": 0.007,
            "fade": 0.16,
            "attackCurve": 0.24,
            "fadeCurve": -0.23,
            "eq": {
                "on": True,
                "bands": [
                    {"type": "hp", "freq": 1350.0, "gain": 0.0, "q": 0.71},
                    {"type": "bell", "freq": 6100.0, "gain": -2.4, "q": 2.1},
                    {"type": "lp", "freq": 13600.0, "gain": 0.0, "q": 0.71},
                ],
            },
        },
    ],
}
