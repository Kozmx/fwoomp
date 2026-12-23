"""Online sound sources: the official Freesound API and the GameSounds file index."""

import hashlib
import io
import json
import os
import re
import sqlite3
import struct
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote, unquote, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import uuid4

import soundfile as sf
from bs4 import BeautifulSoup

from . import __version__
from .credits import license_name
from .store import StudioError

HOSTS = ("freesound.org", "cdn.freesound.org", "gamesounds.xyz")
AGENT = f"Fwoomp/{__version__}"
MAX_DOWNLOAD = 300 * 1024**2
GAMESOUNDS = "https://gamesounds.xyz/"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def fetch(url, headers=None, timeout=20):
    """Open an HTTPS URL on a known host. Redirects are refused so the list means something."""
    parts = urlsplit(url)
    if parts.scheme != "https" or parts.netloc not in HOSTS:
        raise ValueError("Host not allowed: " + parts.netloc)
    return build_opener(NoRedirect).open(
        Request(url, headers={"User-Agent": AGENT, **(headers or {})}), timeout=timeout
    )


class Freesound:
    """Uses the official API when the user has a key, and the public search page otherwise.

    The page route is a stopgap: Freesound asks automated clients to use the API, so it
    only ever runs for a search or an add the user just made, one request at a time.
    """

    LICENSES = {
        "cc0": 'license:"Creative Commons 0"',
        "by": 'license:"Attribution"',
        "both": 'license:("Attribution" OR "Creative Commons 0")',
        "nc": 'license:"Attribution NonCommercial"',
    }
    SORTS = {
        "short": "duration_asc",
        "long": "duration_desc",
        "new": "created_desc",
        "popular": "downloads_desc",
        "rating": "rating_desc",
    }
    PAGE_SORTS = {
        "short": "Duration (shortest first)",
        "long": "Duration (longest first)",
        "new": "Date added (newest first)",
        "popular": "Downloads (most first)",
        "rating": "Rating (highest first)",
    }

    def __init__(self, studio):
        self.studio = studio

    def key(self):
        return os.environ.get("FREESOUND_API_KEY") or self.studio.config().get("freesound_key", "")

    def call(self, params, key=None):
        url = "https://freesound.org/apiv2/search/?" + urlencode(params)
        try:
            with fetch(url, {"Authorization": "Token " + (key or self.key())}) as r:
                return json.loads(r.read(8_000_000))
        except HTTPError as e:
            if e.code in (401, 403):
                raise StudioError("Freesound rejected the API key. Check it and try again.", 401) from None
            if e.code == 404:
                return {"results": [], "count": 0, "next": None}
            raise

    def search(self, query, page, opts):
        if not self.key():
            return self.search_page(query, page, opts)
        params = {
            "query": query,
            "page": page,
            "page_size": 30,
            "fields": "id,name,username,duration,license,url,previews",
        }
        if terms := self.terms(opts):
            params["filter"] = terms
        if opts.get("sort") in self.SORTS:
            params["sort"] = self.SORTS[opts["sort"]]
        data = self.call(params)
        items = [
            {
                "site": "Freesound",
                "title": s["name"],
                "author": s["username"],
                "seconds": s["duration"],
                "license": license_name(s["license"]),
                "licenseURL": s["license"],
                "source": s["url"],
                "url": s["previews"]["preview-hq-mp3"],
                # Ogg has no encoder delay, so transients stay where they were.
                "download": s["previews"].get("preview-hq-ogg") or s["previews"]["preview-hq-mp3"],
            }
            for s in data["results"]
        ]
        return items, bool(data.get("next")), {"total": data.get("count", len(items))}

    def terms(self, opts):
        terms = []
        if opts.get("license") in self.LICENSES:
            terms.append(self.LICENSES[opts["license"]])
        if opts.get("channels") in ("1", "2"):
            terms.append("channels:" + opts["channels"])
        if opts.get("format") in ("wav", "flac", "ogg", "mp3"):
            terms.append(f'type:"{opts["format"]}"')
        lo, hi = duration_range(opts)
        if lo or hi is not None:
            terms.append(f"duration:[{lo} TO {'*' if hi is None else hi}]")
        return " ".join(terms)

    def search_page(self, query, page, opts):
        params = {"q": query, "page": page}
        if terms := self.terms(opts):
            params["f"] = terms
        if opts.get("sort") in self.PAGE_SORTS:
            params["s"] = self.PAGE_SORTS[opts["sort"]]
        with fetch("https://freesound.org/search/?" + urlencode(params)) as r:
            soup = BeautifulSoup(r.read(4_000_000), "html.parser")
        items = [self.page_item(player) for player in soup.select(".bw-player[data-sound-id]")]
        if not items and "Search" not in (soup.title.text if soup.title else ""):
            raise ValueError("Unexpected page")
        following = re.compile(rf"[?&]page={page + 1}(&|#|$)")
        more = any(following.search(a["href"]) for a in soup.select('a[href*="page="]'))
        return items, more, {}

    @staticmethod
    def page_item(player):
        a = player.attrs
        result = player.find_parent(class_="bw-search__result")
        tag = result.select_one('[title^="License:"]') if result else None
        name = tag["title"].partition(":")[2].strip() if tag else ""
        names = {"Creative Commons 0": "CC0", "Attribution": "CC BY", "Attribution NonCommercial": "CC BY-NC"}
        user, sid = a["data-username"], a["data-sound-id"]
        # The page links the small preview. The better one sits next to it, as Ogg too.
        best = re.sub(r"-[lh]q\.(mp3|ogg)$", "-hq.ogg", a["data-mp3"])
        return {
            "site": "Freesound",
            "title": a["data-title"],
            "author": user,
            "seconds": float(a["data-duration"]),
            "license": names.get(name, name or "Check license"),
            "source": f"https://freesound.org/people/{quote(user, safe='')}/sounds/{sid}/",
            "url": a["data-mp3"],
            "download": best,
        }


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            self.links.append(dict(attrs).get("href") or "")


class GameSounds:
    """A filename index of gamesounds.xyz. Built only when the user asks for it."""

    def __init__(self, studio):
        self.path = studio.cache_dir / "gamesounds.json"
        self.durations = Durations(studio.cache_dir / "durations.sqlite")
        self.guard = threading.Lock()
        self.worker = None
        self.data = {"folders": {}, "finished": 0, "failed": 0}
        try:
            self.data.update(json.loads(self.path.read_text(encoding="utf-8")))
        except (OSError, ValueError):
            pass

    @property
    def building(self):
        return bool(self.worker and self.worker.is_alive())

    def start(self):
        with self.guard:
            if not self.building:
                self.worker = threading.Thread(target=self.build, daemon=True)
                self.worker.start()

    def folder(self, name):
        time.sleep(0.45)  # Three workers, about four polite requests a second.
        try:
            with fetch(GAMESOUNDS + ("?dir=" + quote(name) if name else ""), timeout=12) as r:
                page = Links()
                page.feed(r.read(6_000_000).decode("utf-8", "replace"))
        except (OSError, ValueError):
            return None
        dirs, sounds = [], []
        for href in page.links:
            is_dir = href.startswith("?dir=")
            item = unquote(href[5:] if is_dir else href)
            if item.rpartition("/")[0] != name or item in ("", ".", "..") or "\\" in item:
                continue
            if is_dir and (name or item.startswith(("Kenney", "Sonniss"))):
                dirs.append(item)
            elif item.lower().endswith((".ogg", ".wav", ".mp3", ".flac")):
                sounds.append(item)
        return [dirs, sounds] if page.links else None

    def build(self):
        folders = dict(self.data["folders"])
        todo, seen, errors, saved = [""], set(), 0, time.time()
        with ThreadPoolExecutor(3) as pool:
            while todo:
                group, todo = todo[:12], todo[12:]
                for name, found in zip(group, pool.map(self.folder, group)):
                    seen.add(name)
                    if found is None:
                        errors += 1
                    else:
                        folders[name] = found
                    if name in folders:
                        todo.extend(d for d in folders[name][0] if d not in seen and d not in todo)
                self.data = {**self.data, "folders": dict(folders)}
                if time.time() - saved > 15:
                    self.save()
                    saved = time.time()
        if not errors:
            folders = {k: v for k, v in folders.items() if k in seen}
        self.data = {"folders": folders, "finished": time.time(), "failed": errors}
        self.save()

    def save(self):
        temp = self.path.with_suffix(".tmp")
        temp.write_text(json.dumps(self.data, ensure_ascii=False), encoding="utf-8")
        temp.replace(self.path)

    def search(self, query, page, opts):
        everything = [f for _, files in self.data["folders"].values() for f in files]
        words, fmt, chosen = query.casefold().split(), opts.get("format"), opts.get("collections")

        def base(f):
            return f.rsplit("/", 1)[-1].casefold()

        matches = [
            f
            for f in everything
            if all(w in f.casefold() for w in words)
            and (not fmt or f.lower().endswith("." + fmt))
            and (not isinstance(chosen, list) or f.partition("/")[0] in chosen)
        ]
        matches.sort(key=lambda f: (not all(w in base(f) for w in words), f))
        if opts.get("sort") in ("az", "za"):
            matches.sort(key=base, reverse=opts["sort"] == "za")
        batch, info, lengths = matches[(page - 1) * 30 : page * 30], {}, {}
        lo, hi = duration_range(opts)
        if lo or hi is not None:
            lengths = self.durations.check(batch)
            info = {"checked": len(batch), "unavailable": sum(v is None for v in lengths.values())}
            top = float("inf") if hi is None else hi
            batch = [k for k in batch if lengths[k] is not None and lo <= lengths[k] <= top]
        items = []
        for key in batch:
            folder, _, name = key.rpartition("/")
            url = GAMESOUNDS + quote(key)
            items.append(
                {
                    "site": "GameSounds",
                    "seconds": lengths.get(key),
                    "title": name,
                    "author": folder.split("/")[-1],
                    "license": "CC0 (Kenney)" if key.startswith("Kenney") else "Sonniss GDC",
                    "source": GAMESOUNDS + "?dir=" + quote(folder),
                    "url": url,
                    "download": url,
                }
            )
        info.update(
            collections=sorted({k.split("/")[0] for k in everything}),
            total=len(matches),
            size=len(everything),
            building=self.building,
            errors=self.data["failed"],
        )
        return items, page * 30 < len(matches), info


class Durations:
    """Reads lengths from a few header bytes instead of downloading whole files."""

    def __init__(self, path):
        self.guard = threading.Lock()
        self.pool = ThreadPoolExecutor(4)
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.execute("CREATE TABLE IF NOT EXISTS sounds(path TEXT PRIMARY KEY, seconds REAL, stamp REAL)")

    def check(self, keys):
        return dict(zip(keys, self.pool.map(self.get, keys)))

    def get(self, key):
        fresh = time.time() - 30 * 86400
        with self.guard:
            row = self.db.execute("SELECT seconds FROM sounds WHERE path=? AND stamp>?", (key, fresh)).fetchone()
        if row:
            return row[0]
        try:
            value = self.probe(GAMESOUNDS + quote(key))
        except (OSError, ValueError, struct.error, ZeroDivisionError):
            return None
        with self.guard:
            self.db.execute("INSERT OR REPLACE INTO sounds VALUES (?,?,?)", (key, value, time.time()))
            self.db.commit()
        return value

    @staticmethod
    def chunk(url, start, size):
        with fetch(url, {"Range": f"bytes={start}-{start + size - 1}"}, timeout=7) as r:
            found = re.fullmatch(r"bytes (\d+)-\d+/(\d+)", r.headers.get("Content-Range", ""))
            if found and int(found[1]) == start:
                return r.read(size), int(found[2])
            if not start and int(r.headers.get("Content-Length", size + 1)) <= size:
                data = r.read(size)
                return data, len(data)
            raise ValueError("No byte ranges")

    def probe(self, url):
        data, total = self.chunk(url, 0, 8192)
        if data[:4] == b"OggS":
            rate = struct.unpack_from("<I", data, data.index(b"\x01vorbis") + 12)[0]
            if len(data) < total:
                data, _ = self.chunk(url, max(0, total - 65536), 65536)
            return struct.unpack_from("<Q", data, data.rindex(b"OggS") + 6)[0] / rate
        if data[8:12] != b"WAVE":
            raise ValueError("Not WAV or Ogg")
        pos, rate = 12, 0
        for _ in range(64):
            head = data[pos : pos + 128] if pos + 32 <= len(data) else self.chunk(url, pos, 128)[0]
            tag, length = struct.unpack_from("<4sI", head)
            if tag == b"fmt ":
                rate = struct.unpack_from("<I", head, 16)[0]
            if tag == b"data":
                return min(length, total - pos - 8) / rate
            pos += 8 + length + length % 2
            if pos >= total:
                break
        raise ValueError("No duration")


def read_slice(url, start, seconds):
    """Decode part of a remote WAV without downloading the rest. Returns audio and its rate."""
    head, total = Durations.chunk(url, 0, 8192)
    if head[8:12] != b"WAVE":
        raise ValueError("Not WAV")
    pos, fmt = 12, None
    for _ in range(64):
        part = head[pos : pos + 128] if pos + 128 <= len(head) else Durations.chunk(url, pos, 128)[0]
        tag, size = struct.unpack_from("<4sI", part)
        if tag == b"fmt ":
            fmt = part[: 8 + size]
        if tag == b"data" and fmt:
            rate, _, block = struct.unpack_from("<IIH", fmt, 12)
            first = pos + 8 + round(start * rate) * block
            length = min(round(seconds * rate) * block, total - first)
            data = Durations.chunk(url, first, length)[0]
            body = b"WAVE" + fmt + struct.pack("<4sI", b"data", len(data)) + data
            return sf.read(io.BytesIO(struct.pack("<4sI", b"RIFF", len(body)) + body), always_2d=True)
        pos += 8 + size + size % 2
        if pos >= total:
            break
    raise ValueError("No audio data")


def duration_range(opts):
    def read(key):
        try:
            return max(0.0, float(opts[key]))
        except (KeyError, TypeError, ValueError):
            return None

    return read("lo") or 0, read("hi")


class Online:
    """Search results stay on the server, so the browser can only add what it was shown."""

    def __init__(self, studio):
        self.studio = studio
        self.freesound = Freesound(studio)
        self.gamesounds = GameSounds(studio)
        self.sites = {"Freesound": self.freesound, "GameSounds": self.gamesounds}
        self.rows = {}
        self.guard = threading.Lock()

    def search(self, data):
        site = self.sites.get(data.get("site"))
        if not site:
            raise StudioError("Unknown source.")
        if data.get("refresh") and site is self.gamesounds:
            site.start()
        query = str(data.get("q", "")).strip()[:160]
        page = max(1, min(int(data.get("page", 1)), 5000))
        try:
            items, more, info = site.search(query, page, data.get("filters") or {})
        except HTTPError as e:
            if e.code == 429:
                raise StudioError("Rate limit reached. Wait a minute and try again.", 429) from None
            raise StudioError(f"Source unavailable ({e.code}). Try again later.", 502) from None
        except (OSError, ValueError, KeyError):
            raise StudioError("Source unavailable. Try again later.", 502) from None
        with self.guard:
            for item in items:
                item["key"] = hashlib.sha256(item["url"].encode()).hexdigest()[:20]
                self.rows[item["key"]] = item
            for key in list(self.rows)[:-6000]:
                del self.rows[key]
        return {"items": items, "more": more, **info}

    def add(self, key, rev):
        item = self.rows.get(key)
        if not item:
            raise StudioError("Repeat the search.", 404)
        studio = self.studio
        folder = studio.library / item["site"]
        folder.mkdir(exist_ok=True)
        ext = Path(urlsplit(item["download"]).path).suffix.lower()
        title = Path(item["title"]).stem if Path(item["title"]).suffix.lower() == ext else item["title"]
        name = re.sub(r"[^\w -]", "_", title)[:76].strip() or "Sound"
        file = folder / f"{name}-{key}{ext}"
        if not file.exists():
            temp = folder / (uuid4().hex + ".part")
            try:
                with fetch(item["download"]) as r, temp.open("wb") as out:
                    while chunk := r.read(262144):
                        if out.tell() + len(chunk) > MAX_DOWNLOAD:
                            raise StudioError("File exceeds 300 MB.", 413)
                        out.write(chunk)
                sf.info(temp)
                side = {k: v for k, v in item.items() if k not in ("key", "url")}
                file.with_name(file.name + ".json").write_text(
                    json.dumps(side, ensure_ascii=False, indent=2), encoding="utf-8"
                )
                temp.replace(file)
            except (OSError, ValueError, RuntimeError):
                raise StudioError("Download failed or the format is not supported.", 502) from None
            finally:
                temp.unlink(missing_ok=True)
        src = file.relative_to(studio.library).as_posix()
        with studio.lock:
            studio.files[src] = duration = sf.info(file).duration
            state = studio.state()
            if state["rev"] != rev:
                raise StudioError("Saved to your library, but the project changed. Add it from Local.", 409)
            state["tracks"].append({"src": src, "label": item["title"][:64]})
            return {"project": studio.commit(state), "src": src, "duration": duration}
