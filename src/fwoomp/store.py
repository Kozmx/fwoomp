"""The workspace on disk: library, projects, history and settings."""

import json
import math
import os
import re
import threading
import time
from collections import OrderedDict
from pathlib import Path

import numpy as np
import soundfile as sf

from . import dsp

AUDIO = (".wav", ".ogg", ".flac", ".mp3")
MAX_TRACKS = 64
# name: (default, minimum, maximum)
LIMITS = {
    "start": (0, 0, 120),
    "db": (0, -60, 12),
    "pan": (0, -1, 1),
    "pitch": (0, -24, 24),
    "trim": (0, 0, 3600),
    "length": (0, 0, 120),
    "attack": (0.003, 0, 5),
    "fade": (0.03, 0, 10),
    "attackCurve": (0.35, -1, 1),
    "fadeCurve": (-0.35, -1, 1),
    "cut": (20000, 80, 20000),
    "echo": (0, 0, 0.8),
}
EQ_TYPES = ("hp", "ls", "bell", "notch", "hs", "lp")
CACHE_BYTES = 256 * 1024**2


class StudioError(Exception):
    """A problem worth showing to the user, with an HTTP-style status code."""

    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def number(value, low, high, label):
    try:
        value = float(value)
    except (TypeError, ValueError):
        raise StudioError(f"{label} must be a number.") from None
    if not (math.isfinite(value) and low <= value <= high):
        raise StudioError(f"{label} must be between {low} and {high}.")
    return value


def write_json(path, obj):
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")
    temp.replace(path)


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def clean_path(value, kind="Project name", depth=5):
    parts = [s.strip() for s in str(value or "").replace("\\", "/").strip("/").split("/")]
    if parts == [""]:
        raise StudioError(f"{kind} is required.")
    if len(parts) > depth or any(not re.fullmatch(r"[\w -]{1,64}", s) for s in parts):
        raise StudioError(f"{kind}: use letters, numbers, spaces, hyphens or underscores.")
    return "/".join(parts)


def clean_eq(eq):
    if not isinstance(eq, dict) or not isinstance(eq.get("bands"), list) or not eq["bands"]:
        return None
    if len(eq["bands"]) > 8:
        raise StudioError("An EQ can have up to 8 bands.")
    bands = []
    for b in eq["bands"]:
        if not isinstance(b, dict) or b.get("type", "bell") not in EQ_TYPES:
            raise StudioError("Unknown EQ band type.")
        bands.append(
            {
                "type": b.get("type", "bell"),
                "freq": round(number(b.get("freq", 1000), 20, 20000, "EQ frequency"), 1),
                "gain": round(number(b.get("gain", 0), -18, 18, "EQ gain"), 2),
                "q": round(number(b.get("q", 0.71), 0.3, 18, "EQ Q"), 2),
                "on": bool(b.get("on", True)),
            }
        )
    return {"on": bool(eq.get("on", True)), "bands": bands}


def default_home():
    return Path(os.environ.get("FWOOMP_HOME") or Path.home() / "Fwoomp")


class Studio:
    def __init__(self, home=None):
        self.home = Path(home or default_home()).expanduser().resolve()
        self.library = self.home / "Library"
        self.projects_dir = self.home / "Projects"
        self.exports = self.home / "Exports"
        self.history = self.home / "History"
        self.cache_dir = self.home / "cache"
        for folder in (self.library, self.projects_dir, self.exports, self.history, self.cache_dir):
            folder.mkdir(parents=True, exist_ok=True)
        self.active = self.home / "current.json"
        self.config_path = self.home / "config.json"
        self.lock = threading.RLock()
        self.files = {}
        self._clips = OrderedDict()
        self._clip_bytes = 0
        self._clip_lock = threading.Lock()
        self.scan()
        if not self.active.exists():
            write_json(self.active, {"name": "Untitled", "rev": 1, "tracks": []})

    # Library

    def scan(self):
        """List library audio. Durations are cached so big libraries open quickly."""
        index = self.cache_dir / "library.json"
        try:
            known = read_json(index)
        except (OSError, ValueError):
            known = {}
        files, fresh = {}, {}
        for path in sorted(self.library.rglob("*")):
            if path.suffix.lower() not in AUDIO or not path.resolve().is_relative_to(self.library):
                continue
            key = path.relative_to(self.library).as_posix()
            stat = path.stat()
            stamp = [stat.st_mtime_ns, stat.st_size]
            entry = known.get(key)
            if not entry or entry[:2] != stamp:
                try:
                    entry = [*stamp, sf.info(path).duration]
                except (OSError, RuntimeError):
                    entry = [*stamp, None]
            fresh[key] = entry
            if entry[2] is not None:
                files[key] = entry[2]
        with self.lock:
            self.files = files
            write_json(index, fresh)
        return files

    def sound_path(self, key):
        if key not in self.files:
            raise StudioError("Sound not found.", 404)
        return self.library / key

    def read_source(self, key, trim=0, length=0):
        with sf.SoundFile(self.sound_path(key)) as f:
            f.seek(min(f.frames, round(trim * f.samplerate)))
            seconds = min(length or dsp.MAX_SECONDS, dsp.MAX_SECONDS)
            x = f.read(round(seconds * f.samplerate), dtype="float32", always_2d=True)
            return x[:, :2], f.samplerate

    def import_sound(self, filename, stream):
        name = Path(str(filename).replace("\\", "/")).name
        ext = Path(name).suffix.lower()
        if ext not in AUDIO:
            raise StudioError("Use WAV, OGG, FLAC or MP3 files.")
        stem = re.sub(r"[^\w -]", "_", Path(name).stem)[:80].strip() or "Sound"
        folder = self.library / "Imported"
        folder.mkdir(exist_ok=True)
        temp = folder / f"{time.time_ns()}.part"
        try:
            with temp.open("wb") as out:
                while chunk := stream.read(262144):
                    out.write(chunk)
            try:
                duration = sf.info(temp).duration
            except (OSError, RuntimeError):
                raise StudioError("That file could not be read as audio.") from None
            with self.lock:
                dest, n = folder / (stem + ext), 2
                while dest.exists() and dest.read_bytes() != temp.read_bytes():
                    dest, n = folder / f"{stem} {n}{ext}", n + 1
                if not dest.exists():
                    temp.replace(dest)
                key = dest.relative_to(self.library).as_posix()
                self.files[key] = duration
            return {"src": key, "duration": duration}
        finally:
            temp.unlink(missing_ok=True)

    # Projects

    def state(self):
        with self.lock:
            return read_json(self.active)

    def project_path(self, name):
        dest = (self.projects_dir / (clean_path(name) + ".json")).resolve()
        if not dest.is_relative_to(self.projects_dir):
            raise StudioError("Invalid project path.")
        return dest

    def folder_path(self, name):
        dest = (self.projects_dir / clean_path(name, "Folder name", 4)).resolve()
        if not dest.is_relative_to(self.projects_dir):
            raise StudioError("Invalid folder path.")
        return dest

    def load_project(self, name):
        path = self.project_path(name)
        if not path.exists():
            raise StudioError("Project not found.", 404)
        return self.normalize({**read_json(path), "name": clean_path(name)}, trusted=True)

    def tree(self):
        def rel(p):
            return p.relative_to(self.projects_dir)

        projects = [rel(p).with_suffix("").as_posix() for p in self.projects_dir.rglob("*.json")]
        folders = [rel(p).as_posix() for p in self.projects_dir.rglob("*") if p.is_dir()]
        return {"projects": sorted(projects, key=str.casefold), "folders": sorted(folders, key=str.casefold)}

    def normalize(self, data, trusted=False):
        """Validate a project. Unknown sounds are refused unless they were already there."""
        if not isinstance(data, dict) or not isinstance(data.get("tracks"), list):
            raise StudioError("A project needs a name and a list of tracks.")
        if len(data["tracks"]) > MAX_TRACKS:
            raise StudioError(f"Maximum of {MAX_TRACKS} clips.")
        known = None
        tracks = []
        for t in data["tracks"]:
            src = str(t.get("src", "")) if isinstance(t, dict) else ""
            if src not in self.files and not trusted:
                if known is None:
                    known = {x["src"] for x in self.state()["tracks"]}
                if src not in known:
                    raise StudioError(f"Sound not found: {src}")
            clip = {"src": src, "label": str(t.get("label") or Path(src).stem)[:64]}
            for key, (default, low, high) in LIMITS.items():
                clip[key] = number(t.get(key, default), low, high, key)
            for key in ("mute", "solo", "reverse"):
                clip[key] = bool(t.get(key))
            if t.get("lane"):
                clip["lane"] = str(t["lane"])[:48]
            if eq := clean_eq(t.get("eq")):
                clip["eq"] = eq
            tracks.append(clip)
        out = {"name": clean_path(data.get("name")), "tracks": tracks}
        if master := number(data.get("master", 0), -60, 12, "Master volume"):
            out["master"] = round(master, 2)
        if eq := clean_eq(data.get("eq")):
            out["eq"] = eq
        if data.get("export"):
            from .exporter import clean_options

            out["export"] = clean_options(data["export"])
        return out

    def commit(self, data):
        """Save the open project. `rev` guards against overwriting someone else's edit."""
        with self.lock:
            old = self.state()
            if old["rev"] != data.get("rev"):
                raise StudioError("Project changed. Reload it.", 409)
            opening = "open" in data
            obj = self.load_project(data["open"]) if opening else self.normalize(data)
            dest = self.project_path(obj["name"])
            if not opening and dest.exists() and obj["name"].casefold() != old["name"].casefold():
                raise StudioError("Name already in use.", 409)
            obj["rev"] = old["rev"] + 1
            write_json(self.history / f"{old['rev']}.json", old)
            if not opening:
                dest.parent.mkdir(parents=True, exist_ok=True)
                write_json(dest, obj)
            write_json(self.active, obj)
            return obj

    def _rename_active(self, name):
        cur = self.state()
        write_json(self.active, {**cur, "name": name, "rev": cur["rev"] + 1})

    def _is_active(self, name):
        return self.state()["name"].casefold() == name.casefold()

    def move_project(self, src, dst):
        with self.lock:
            src, dst = clean_path(src), clean_path(dst)
            a, b = self.project_path(src), self.project_path(dst)
            if not a.exists():
                raise StudioError("Project not found.", 404)
            same = a.as_posix().casefold() == b.as_posix().casefold()
            if b.exists() and not same:
                raise StudioError("A project with that name already exists.", 409)
            active = self._is_active(src)
            b.parent.mkdir(parents=True, exist_ok=True)
            a.rename(b)
            write_json(b, {**read_json(b), "name": dst})
            if active:
                self._rename_active(dst)

    def delete_project(self, name):
        """Move a project to History/Deleted, so a wrong click is recoverable."""
        with self.lock:
            name = clean_path(name)
            path = self.project_path(name)
            if not path.exists():
                raise StudioError("Project not found.", 404)
            others = [n for n in self.tree()["projects"] if n.casefold() != name.casefold()]
            if not others:
                raise StudioError("Cannot delete the last project.")
            active = self._is_active(name)
            trash = self.history / "Deleted"
            trash.mkdir(exist_ok=True)
            path.replace(trash / f"{name.replace('/', ' - ')}-{time.time_ns() // 1000000}.json")
            if active:
                obj = self.load_project(others[0])
                write_json(self.active, {**obj, "rev": self.state()["rev"] + 1})

    def make_folder(self, name):
        self.folder_path(name).mkdir(parents=True, exist_ok=True)

    def remove_folder(self, name):
        path = self.folder_path(name)
        if not path.is_dir():
            raise StudioError("Folder not found.", 404)
        if any(path.iterdir()):
            raise StudioError("Folder is not empty.")
        path.rmdir()

    def rename_folder(self, src, dst):
        with self.lock:
            src, dst = clean_path(src, "Folder name", 4), clean_path(dst, "Folder name", 4)
            a, b = self.folder_path(src), self.folder_path(dst)
            if not a.is_dir():
                raise StudioError("Folder not found.", 404)
            if b.is_relative_to(a) and a != b:
                raise StudioError("A folder cannot be moved inside itself.")
            if b.exists() and a.as_posix().casefold() != b.as_posix().casefold():
                raise StudioError("Folder already exists.", 409)
            b.parent.mkdir(parents=True, exist_ok=True)
            a.rename(b)
            for path in b.rglob("*.json"):
                name = path.relative_to(self.projects_dir).with_suffix("").as_posix()
                write_json(path, {**read_json(path), "name": name})
            current = self.state()["name"]
            if current.casefold().startswith(src.casefold() + "/"):
                self._rename_active(dst + current[len(src) :])

    # Settings

    def config(self):
        try:
            return read_json(self.config_path)
        except (OSError, ValueError):
            return {}

    def set_config(self, **values):
        with self.lock:
            write_json(self.config_path, {**self.config(), **values})

    # Rendering

    def _clip(self, t):
        path = self.sound_path(t["src"])
        shape = {k: v for k, v in t.items() if k not in ("start", "db", "pan", "echo", "label", "lane", "mute", "solo")}
        key = json.dumps([shape, path.stat().st_mtime_ns], sort_keys=True)
        with self._clip_lock:
            if key in self._clips:
                self._clips.move_to_end(key)
                return self._clips[key]
        x = dsp.process_clip(*self.read_source(t["src"], t["trim"], t["length"]), t)
        with self._clip_lock:
            if key not in self._clips and x.nbytes < CACHE_BYTES / 2:
                self._clips[key] = x
                self._clip_bytes += x.nbytes
                while self._clip_bytes > CACHE_BYTES:
                    self._clip_bytes -= self._clips.popitem(last=False)[1].nbytes
        return x

    def missing(self, project):
        return sorted({t["src"] for t in project["tracks"] if t["src"] not in self.files})

    def mix(self, project, strict=False):
        lost = {t["src"] for t in dsp.audible(project["tracks"])} - set(self.files)
        if lost and strict:
            raise StudioError("Missing sounds: " + ", ".join(sorted(lost)))
        y, reduced = dsp.mix(project, lambda t: np.zeros((0, 2)) if t["src"] in lost else self._clip(t))
        if y is None:
            raise StudioError("No active clips.")
        return y, reduced
