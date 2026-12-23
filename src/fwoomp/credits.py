"""Where every sound came from, so shipping a game does not mean guessing."""

import json
import re

LICENSES = {
    "creativecommons.org/publicdomain/zero": "CC0",
    "creativecommons.org/licenses/by/": "CC BY",
    "creativecommons.org/licenses/by-nc/": "CC BY-NC",
    "creativecommons.org/licenses/sampling+": "Sampling+",
}


def license_name(url):
    return next((name for part, name in LICENSES.items() if part in (url or "")), "Check license")


def lookup(studio, src):
    """Credit for one library file, from its .json sidecar or a pack's Source.txt."""
    path = studio.library / src
    row = {"src": src, "title": path.stem, "author": "", "license": "Unknown", "source": "", "licenseURL": ""}
    try:
        side = json.loads(path.with_name(path.name + ".json").read_text(encoding="utf-8"))
        row.update({k: str(side[k]) for k in ("title", "author", "license", "source", "licenseURL") if side.get(k)})
        return row
    except (OSError, ValueError, AttributeError):
        pass
    for folder in path.parents:
        if folder == studio.library or not folder.is_relative_to(studio.library):
            break
        note = folder / "Source.txt"
        if note.exists():
            text = note.read_text(encoding="utf-8", errors="replace")
            url = re.search(r"https?://\S+", text)
            row.update(license=text.strip().splitlines()[0][:80] if text.strip() else "Unknown", author=folder.name)
            row["source"] = url[0] if url else ""
            break
    return row


def collect(studio, projects):
    """Unique credits across projects. Muted clips are not in the render, so they are skipped."""
    from .dsp import audible

    used = sorted({t["src"] for p in projects for t in audible(p["tracks"])})
    return [lookup(studio, src) for src in used]


def warnings(rows):
    out = []
    if nc := [r["title"] for r in rows if "NC" in r["license"].upper() or "noncommercial" in r["license"].lower()]:
        out.append("Not cleared for commercial games: " + ", ".join(nc))
    if unknown := [r["title"] for r in rows if r["license"] in ("Unknown", "Check license", "Sampling+")]:
        out.append("Check the license yourself: " + ", ".join(unknown))
    return out


def as_text(rows):
    lines = ["# Sound credits", ""]
    for r in rows:
        line = f'- "{r["title"]}"' + (f" by {r['author']}" if r["author"] else "") + f" ({r['license']})"
        lines.append(line + (f" {r['source']}" if r["source"] else ""))
    return "\n".join(lines if rows else [*lines, "No sounds used."]) + "\n"
