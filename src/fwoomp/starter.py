"""A small CC0 sound pack and a tutorial project, synthesized on first launch."""

import os
import struct

import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfilt

from . import demo
from .dsp import RATE
from .store import StudioError

PACK = "Fwoomp Starter"
TUTORIAL = "Tutorial/Treasure Pickup"


def build_pack(folder):
    folder.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(739)
    notes = [0, 4, 7, 12]
    t = np.arange(round(RATE * 1.5)) / RATE

    def tone(hz):
        return np.sin(2 * np.pi * np.cumsum(np.broadcast_to(hz, t.shape)) / RATE)

    def band(x, low, high):
        return sosfilt(butter(2, [low, high], fs=RATE, btype="band", output="sos"), x)

    def put(name, i, x, length=1.5):
        x = x * np.minimum(1, t * 2000) * np.clip((length - t) * 25, 0, 1)
        x = x[: round(length * RATE)]
        sf.write(folder / f"{name} {i}.flac", x / np.max(np.abs(x)) * 0.75, RATE, subtype="PCM_24")

    for i, note in enumerate(notes, 1):
        f = 220 * 2 ** (note / 12)
        noise = rng.normal(size=len(t))
        put("Crystal", i, (tone(f * 4) + 0.33 * tone(f * 8.02) + 0.15 * tone(f * 12.1)) * np.exp(-t * 6))
        put("Thump", i, tone(42 + i * 6 + 170 * np.exp(-t * 38)) * np.exp(-t * 12), 0.6)
        put("Click", i, band(noise, 1200 + i * 500, 6000 + i * 1500) * np.exp(-t * (150 + i * 30)), 0.12)
        put("Knock", i, (tone(190 + 45 * i) + 0.6 * tone((190 + 45 * i) * 2.31)) * np.exp(-t * 45), 0.3)
        swell = np.exp(-(((t - 0.35) / (0.1 + 0.03 * i)) ** 2))
        put("Whoosh", i, band(noise, 250 + i * 120, 2200 + i * 900) * swell, 1.1)
        put("Bubble", i, tone(f * (1 + 0.65 * (1 - np.exp(-t * 32)))) * np.exp(-t * 15), 0.5)
        put("Dust", i, band(noise, 2500, 12000) * (rng.random(len(t)) < 0.03) * np.exp(-t * (5 + i * 2)), 0.9)
        put(
            "Bloom",
            i,
            (tone(f) + 0.55 * tone(f * 1.5) + 0.45 * tone(f * 2.005)) * np.minimum(1, t * 12) * np.exp(-t * 3),
        )
    (folder / "Source.txt").write_text(
        "CC0\nSynthesized by Fwoomp. Free for any use, no attribution needed.\n", encoding="utf-8"
    )


def tutorial_project():
    def clip(sound, label, start, db, **extra):
        return {"src": f"{PACK}/{sound}.flac", "label": label, "start": start, "db": db, **extra}

    return {
        "name": TUTORIAL,
        "tracks": [
            clip("Whoosh 2", "Reach", 0.0, -20, trim=0.15, length=0.3, attack=0.08, fade=0.08),
            clip("Click 3", "Contact", 0.2, -3),
            clip("Thump 2", "Body", 0.202, -8, fade=0.2),
            clip("Crystal 1", "Reward", 0.24, -13, pan=-0.15),
            clip("Crystal 3", "Reward up", 0.33, -13, pan=0.15),
            clip("Dust 2", "Sparkle", 0.36, -8, attack=0.05, fade=0.4),
        ],
    }


def install(studio):
    """Only for a brand new workspace. Existing work is never touched."""
    if studio.files or studio.tree()["projects"]:
        return False
    build_pack(studio.library / PACK)
    studio.scan()
    studio.commit({**tutorial_project(), "rev": studio.state()["rev"]})
    if not os.environ.get("FWOOMP_OFFLINE"):
        try:
            demo.build_pack(studio.library / demo.PACK)
            studio.scan()
            studio.commit({**demo.PROJECT, "rev": studio.state()["rev"]})
        except (OSError, ValueError, StudioError, struct.error) as e:
            # No connection is fine: the synthesized tutorial project stays open instead.
            print("Skipped the rifle demo:", e)
    return True
