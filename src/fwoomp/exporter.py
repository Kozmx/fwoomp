"""Turn projects into files a game engine can use straight away."""

import re
import struct
import time
import zlib
from pathlib import Path

import numpy as np
import soundfile as sf

from . import credits, dsp
from .store import StudioError, number

FORMATS = {
    "wav24": ("wav", "PCM_24"),
    "wav16": ("wav", "PCM_16"),
    "ogg": ("ogg", "VORBIS"),
    "flac": ("flac", "PCM_24"),
}
DEFAULTS = {
    "format": "wav24",
    "rate": 48000,
    "channels": 2,
    "count": 1,
    "pitch": 1.0,
    "gain": 1.5,
    "timing": 8.0,
    "loop": False,
    "crossfade": 0.25,
    "trim": True,
    "level": "none",
    "target": -1.0,
    "naming": "snake",
    "godot": False,
    "credits": True,
}


def clean_options(raw):
    o = {**DEFAULTS, **{k: v for k, v in (raw or {}).items() if k in DEFAULTS}}
    for key, allowed in {
        "format": FORMATS,
        "rate": (48000, 44100, 22050),
        "channels": (1, 2),
        "level": ("none", "peak", "lufs"),
        "naming": ("snake", "kebab", "pascal", "keep"),
    }.items():
        if o[key] not in allowed:
            raise StudioError(f"Unknown export {key}: {o[key]}")
    o["count"] = int(number(o["count"], 1, 32, "Variations"))
    for key, low, high in (
        ("pitch", 0, 12),
        ("gain", 0, 12),
        ("timing", 0, 200),
        ("crossfade", 0.005, 10),
        ("target", -60, 0),
    ):
        o[key] = number(o[key], low, high, key.capitalize())
    for key in ("loop", "trim", "godot", "credits"):
        o[key] = bool(o[key])
    return o


def file_stem(name, naming):
    if naming == "keep":
        return name.replace("/", " - ")
    words = re.findall(r"[^\W_]+", name)
    if naming == "pascal":
        return "".join(w[:1].upper() + w[1:] for w in words) or "Sound"
    return ("_" if naming == "snake" else "-").join(w.lower() for w in words) or "sound"


def takes(project, options):
    """The project itself, then its variations. The same project always gives the same set."""
    yield project
    rng = np.random.default_rng(zlib.crc32(project["name"].encode()))
    for _ in range(options["count"] - 1):
        yield dsp.vary(project, rng, options["pitch"], options["gain"], options["timing"] / 1000)


def render_take(studio, take, options, region=None):
    y, reduced = studio.mix(take, strict=True)
    if region:
        a, b = (number(v, 0, 241, "Selection") for v in region)
        y = y[round(a * dsp.RATE) : round(b * dsp.RATE)]
        if b <= a or not len(y):
            raise StudioError("Selection is outside the active audio.")
    if options["loop"]:
        y = dsp.make_loop(y, options["crossfade"])
    elif options["trim"] and not region:
        y = dsp.trim_silence(y)
    if options["channels"] == 1:
        y = dsp.to_mono(y)
    return dsp.normalize_level(y, options["level"], options["target"]), reduced


def add_loop_points(path, frames, rate):
    """Append a RIFF 'smpl' chunk so engines that read loop points pick them up."""
    body = struct.pack("<9I", 0, 0, round(1e9 / rate), 60, 0, 0, 0, 1, 0)
    body += struct.pack("<6I", 0, 0, 0, frames - 1, 0, 0)
    with path.open("r+b") as f:
        f.seek(0, 2)
        if f.tell() % 2:
            f.write(b"\0")
        f.write(b"smpl" + struct.pack("<I", len(body)) + body)
        size = f.tell() - 8
        f.seek(4)
        f.write(struct.pack("<I", size))


def write_audio(path, y, options):
    ext, subtype = FORMATS[options["format"]]
    y = dsp.convert_rate(y, options["rate"])
    kind = {"wav": "WAV", "ogg": "OGG", "flac": "FLAC"}[ext]
    with sf.SoundFile(path, "w", options["rate"], y.shape[1], subtype=subtype, format=kind) as f:
        # libsndfile can overflow the stack on long Vorbis writes, so feed it slices.
        for at in range(0, len(y), 65536):
            f.write(y[at : at + 65536])
    if options["loop"] and ext == "wav":
        add_loop_points(path, len(y), options["rate"])


def godot_randomizer(names):
    """An AudioStreamRandomizer that never plays the same take twice in a row."""
    out = [f'[gd_resource type="AudioStreamRandomizer" load_steps={len(names) + 1} format=3]', ""]
    out += [f'[ext_resource type="AudioStream" path="{n}" id="{i}"]' for i, n in enumerate(names, 1)]
    out += ["", "[resource]", f"streams_count = {len(names)}"]
    for i in range(len(names)):
        out += [f'stream_{i}/stream = ExtResource("{i + 1}")', f"stream_{i}/weight = 1.0"]
    return "\n".join(out) + "\n"


def export(studio, project, options=None, dest=None, region=None):
    """Write every take of a project. Existing files with the same name are replaced
    only inside a chosen game folder; the default Exports folder gets a fresh subfolder."""
    options = clean_options(options)
    if options["godot"] and options["format"] == "flac":
        raise StudioError("Godot does not import FLAC. Choose WAV or OGG.")
    stem = file_stem(project["name"], options["naming"])
    if region:
        stem += "_selection"
    if dest:
        folder = Path(dest).expanduser()
        if not folder.is_absolute() or not folder.is_dir():
            raise StudioError("Choose an existing folder and give its full path.")
    else:
        folder = studio.exports / f"{stem}-{time.time_ns() // 1000000}"
    ext = FORMATS[options["format"]][0]
    rendered = [render_take(studio, take, options, region) for take in takes(project, options)]
    folder.mkdir(parents=True, exist_ok=True)
    files = []
    for i, (y, reduced) in enumerate(rendered, 1):
        path = folder / (f"{stem}_{i:02d}.{ext}" if len(rendered) > 1 else f"{stem}.{ext}")
        write_audio(path, y, options)
        files.append(
            {
                "path": str(path),
                "seconds": round(len(y) / dsp.RATE, 4),
                "peak": round(dsp.gain_to_db(dsp.true_peak(y)), 2),
                "lufs": round(dsp.loudness(y), 1),
                "limited": round(reduced, 2),
            }
        )
    if options["godot"] and len(files) > 1:
        text = godot_randomizer([Path(f["path"]).name for f in files])
        (folder / f"{stem}.tres").write_text(text, encoding="utf-8")
    rows = credits.collect(studio, [project])
    if options["credits"]:
        (folder / f"{stem}.credits.md").write_text(credits.as_text(rows), encoding="utf-8")
    return {"folder": str(folder), "files": files, "credits": rows, "warnings": credits.warnings(rows)}


def audition(studio, project, options, gap=0.0):
    """All takes in a row, to hear whether repeats feel natural."""
    options = clean_options(options)
    if options["loop"]:
        y, _ = render_take(studio, project, options)
        return np.concatenate([y] * max(2, min(8, int(12 * dsp.RATE / len(y)) or 2)))[: 60 * dsp.RATE]
    if options["count"] < 2:
        options = {**options, "count": 6}
    clips = [render_take(studio, take, options)[0] for take in takes(project, options)]
    step = round((gap or max(0.12, min(1.2, 0.75 * max(map(len, clips)) / dsp.RATE))) * dsp.RATE)
    out = np.zeros((step * (len(clips) - 1) + max(map(len, clips)), clips[0].shape[1]), np.float32)
    for i, y in enumerate(clips):
        out[i * step : i * step + len(y)] += y
    peak = float(np.max(np.abs(out)))
    return out * min(1.0, 0.95 / peak) if peak else out
