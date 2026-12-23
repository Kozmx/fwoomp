"""Model Context Protocol server, so AI assistants can work in the open editor.

Plain JSON-RPC over stdin and stdout. Every tool goes through the same local HTTP
API as the editor, so the user sees each change and can undo or refuse it.
"""

import json
import sys
import threading

from . import __version__
from .store import LIMITS, StudioError

PROTOCOLS = ("2025-06-18", "2025-03-26", "2024-11-05")

GUIDE = """Fwoomp layers short recordings into game sound effects.

Work like this:
1. Say what happens in one sentence: what moves, what it touches, how the player should feel it.
2. Call get_project, then search_library (or search_online) for candidates. Do not invent src paths.
3. Give each layer one job: preparation, first contact, body, material, aftermath or space.
   Three to six good layers beat twelve.
4. Call update_project with the rev you just read. If it reports a conflict, read again and redo your
   edit on top. Never drop clips the user made unless they asked.
5. Call analyze. Check that contact layers land together (audible_from within about 10 ms), that layers
   do not all fill the same band, that turned_down_db is near 0 and mono_change_db is above -3.
6. You cannot hear the result. Tell the user what you measured and ask them to press Play.

Work in a new project unless the user wants the open one changed.
Clip fields, with (default, min, max): LIMITS
Also: src (required), label, mute, solo, reverse, lane (clips sharing a lane share a track), eq.
Times are seconds. trim and length count source seconds. pitch is semitones and changes duration.
eq: {"on": true, "bands": [{"type": "hp|ls|bell|notch|hs|lp", "freq": 1000, "gain": -3, "q": 1, "on": true}]}""".replace(
    "LIMITS", json.dumps(LIMITS)
)


def schema(required=(), **props):
    return {"type": "object", "properties": props, "required": list(required)}


TEXT, INT = {"type": "string"}, {"type": "integer"}
CLIPS = {"type": "array", "items": {"type": "object", "properties": {"src": TEXT}, "required": ["src"]}}


class Tools:
    def __init__(self, api):
        self.api = api
        self.specs = {
            "guide": ("How to design a sound in Fwoomp, and every clip field. Read this first.", schema()),
            "get_project": ("The project open in the editor, with its rev.", schema()),
            "list_projects": ("Names of all saved projects.", schema()),
            "open_project": ("Open a saved project in the editor.", schema(["name"], name=TEXT)),
            "search_library": (
                "Find local sounds by words in the path. Returns path and seconds.",
                schema(["query"], query=TEXT, limit=INT),
            ),
            "search_online": (
                "Search Freesound or GameSounds. Results include the license.",
                schema(
                    ["query"],
                    query=TEXT,
                    site={"type": "string", "enum": ["Freesound", "GameSounds"]},
                    license={"type": "string", "enum": ["cc0", "by", "both", "nc"], "description": "Freesound only"},
                    max_seconds={"type": "number"},
                    page=INT,
                ),
            ),
            "add_online_sound": (
                "Download a search_online result to the library and add it to the open project.",
                schema(["key", "rev"], key=TEXT, rev=INT),
            ),
            "update_project": (
                "Replace the open project's clips. Pass a new name to create a new project instead. "
                "Leave out master or eq to keep the current value.",
                schema(
                    ["rev", "tracks"],
                    rev=INT,
                    tracks=CLIPS,
                    name=TEXT,
                    master={"type": "number"},
                    eq={"type": "object"},
                ),
            ),
            "analyze": ("Measure the open project: levels, timing and frequency balance for each layer.", schema()),
            "export": (
                "Render the open project to audio files. Files with the same name in dest are replaced.",
                schema(
                    dest={"type": "string", "description": "Full path of an existing folder. Default: Exports."},
                    options={
                        "type": "object",
                        "description": "format wav24|wav16|ogg|flac, count 1-32, pitch, gain, timing (ms), loop, "
                        "crossfade, channels 1|2, rate, level none|peak|lufs, target, "
                        "naming snake|kebab|pascal|keep, godot, credits",
                    },
                ),
            ),
            "credits": ("Sources and licenses of the open project, with warnings.", schema()),
        }

    def listing(self):
        return [{"name": n, "description": d, "inputSchema": s} for n, (d, s) in self.specs.items()]

    def call(self, name, a):
        if name not in self.specs:
            raise StudioError(f"Unknown tool: {name}")
        if lost := [k for k in self.specs[name][1]["required"] if k not in a]:
            raise StudioError("Missing: " + ", ".join(lost))
        return getattr(self, name)(**{k: v for k, v in a.items() if k in self.specs[name][1]["properties"]})

    def guide(self):
        return GUIDE

    def get_project(self):
        return self.api("state")

    def list_projects(self):
        return self.api("project_tree")["projects"]

    def open_project(self, name):
        return self.api("state", {"rev": self.api("state")["rev"], "open": name})

    def search_library(self, query, limit=40):
        words = str(query).casefold().split()
        found = {k: round(v, 3) for k, v in self.api("library").items() if all(w in k.casefold() for w in words)}
        return {"total": len(found), "sounds": dict(list(found.items())[: max(1, min(int(limit), 200))])}

    def search_online(self, query, site="Freesound", license="", max_seconds=None, page=1):
        filters = {"license": license, "hi": max_seconds or ""}
        r = self.api("online", {"site": site, "q": query, "page": page, "filters": filters})
        keep = ("key", "title", "author", "seconds", "license", "source")
        return {"items": [{k: i.get(k) for k in keep} for i in r["items"]], "more": r["more"], "total": r.get("total")}

    def add_online_sound(self, key, rev):
        return self.api("online/add", {"key": key, "rev": rev})

    def update_project(self, rev, tracks, name=None, master=None, eq=None):
        cur = self.api("state")
        fresh = name and name.casefold() != cur["name"].casefold()
        data = {"name": name or cur["name"], "rev": rev, "tracks": tracks}
        for key, value in (("master", master), ("eq", eq)):
            if value is not None:
                data[key] = value
            elif key in cur and not fresh:
                data[key] = cur[key]
        if "export" in cur and not fresh:
            data["export"] = cur["export"]
        return self.api("state", data)

    def analyze(self):
        return self.api("analyze", self.api("state"))

    def export(self, dest=None, options=None):
        cur = self.api("state")
        return self.api(
            "export",
            {
                "project": cur,
                "options": {**cur.get("export", {}), **(options or {})},
                **({"dest": dest} if dest else {}),
            },
        )

    def credits(self):
        return self.api("credits", self.api("state"))


def handle(tools, msg):
    """Answer one JSON-RPC message. Notifications get no reply."""
    if not isinstance(msg, dict) or "id" not in msg:
        return None
    method, params = msg.get("method"), msg.get("params") or {}
    if method == "initialize":
        asked = params.get("protocolVersion")
        result = {
            "protocolVersion": asked if asked in PROTOCOLS else PROTOCOLS[0],
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "fwoomp", "version": __version__},
            "instructions": "Design game sound effects in the user's open Fwoomp editor. Call guide first.",
        }
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {"tools": tools.listing()}
    elif method == "tools/call":
        try:
            value = tools.call(params.get("name"), params.get("arguments") or {})
            text, failed = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False), False
        except (StudioError, OSError, TypeError, ValueError) as e:
            text, failed = str(e), True
        result = {"content": [{"type": "text", "text": text}], "isError": failed}
    else:
        return {"jsonrpc": "2.0", "id": msg["id"], "error": {"code": -32601, "message": f"Unknown method: {method}"}}
    return {"jsonrpc": "2.0", "id": msg["id"], "result": result}


def run(home, port):
    from .cli import api, running, start_server

    # Stdout belongs to the protocol, so anything else must go to stderr.
    out, sys.stdout = sys.stdout, sys.stderr
    if not running(port):
        server = start_server(home, port)
        threading.Thread(target=server.serve_forever, daemon=True).start()
    print(f"Fwoomp editor: http://127.0.0.1:{port}/", file=sys.stderr, flush=True)
    tools = Tools(lambda path, data=None: api(port, path, data))
    for line in sys.stdin:
        if not line.strip():
            continue
        try:
            reply = handle(tools, json.loads(line))
        except ValueError:
            reply = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Invalid JSON"}}
        if reply:
            out.write(json.dumps(reply, ensure_ascii=False) + "\n")
            out.flush()
