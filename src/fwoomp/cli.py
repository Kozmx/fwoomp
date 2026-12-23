"""Command line: launch the editor, or drive it from scripts and coding agents."""

import argparse
import json
import os
import shutil
import subprocess
import sys
import threading
import webbrowser
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from . import __version__, credits, desktop, exporter
from .analysis import analyze
from .server import PORT, create_app
from .store import Studio, StudioError, default_home


def api(port, path, data=None):
    """Talk to a running editor."""
    body = None if data is None else json.dumps(data).encode()
    try:
        with urlopen(
            Request(f"http://127.0.0.1:{port}/{path}", body, {"Content-Type": "application/json"}), timeout=120
        ) as r:
            return json.load(r)
    except HTTPError as e:
        try:
            message = json.load(e)["error"]
        except (ValueError, KeyError):
            message = f"The server answered {e.code}."
        raise StudioError(message, e.code) from None


def running(port):
    try:
        with urlopen(f"http://127.0.0.1:{port}/about", timeout=1) as r:
            return json.load(r).get("app") == "fwoomp"
    except (URLError, OSError, ValueError):
        return False


def live(port):
    if not running(port):
        raise StudioError("Fwoomp is not running. Start it with: fwoomp")


def open_window(url):
    """An app window when a Chromium browser is around, otherwise a normal tab."""
    names = ["google-chrome", "chromium", "chromium-browser", "microsoft-edge", "chrome", "msedge"]
    found = [shutil.which(n) for n in names]
    if sys.platform == "win32":
        roots = [os.environ.get(k, "") for k in ("ProgramFiles", "ProgramFiles(x86)", "LocalAppData")]
        found += [
            f"{r}/{p}"
            for p in ("Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe")
            for r in roots
        ]
    elif sys.platform == "darwin":
        found += [f"/Applications/{n}.app/Contents/MacOS/{n}" for n in ("Google Chrome", "Microsoft Edge", "Chromium")]
    browser = next((b for b in found if b and Path(b).exists()), None)
    if browser:
        quiet = subprocess.DEVNULL
        subprocess.Popen([browser, "--app=" + url, "--window-size=1440,930"], stdout=quiet, stderr=quiet)
    else:
        webbrowser.open(url)


def start_server(home, port):
    """Prepare the workspace and bind the port. The caller decides how to run it."""
    from werkzeug.serving import make_server

    from .starter import install

    studio = Studio(home)
    if install(studio):
        print("Created your workspace with a starter pack and a tutorial project.")
    try:
        server = make_server("127.0.0.1", port, create_app(studio, port), threaded=True)
    except (OSError, SystemExit):
        raise StudioError(f"Port {port} is in use. Try: fwoomp --port {port + 1}") from None
    print(f"Workspace: {studio.home}")
    return server


def serve(args):
    url = f"http://127.0.0.1:{args.port}/"
    native = desktop.available() and not args.no_browser and not args.browser
    home = Path(args.home or default_home()).expanduser().resolve()
    server = None if running(args.port) else start_server(home, args.port)
    if native:
        desktop.open_app(url, server, home / "cache" / "window")
        return
    if not server:
        print("Fwoomp is already running at", url)
        if not args.no_browser:
            open_window(url)
        return
    print(f"Fwoomp {__version__} is running at {url}\nPress Ctrl+C to stop.", flush=True)
    if not args.no_browser:
        threading.Timer(0.3, open_window, [url]).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


def app():
    """Entry point of the windowed build."""
    try:
        serve(parser().parse_args())
        return 0
    except Exception as e:
        desktop.alert(f"Fwoomp could not start.\n\n{e}")
        return 1


def command(args):
    if args.cmd == "state":
        live(args.port)
        return api(args.port, "state")
    if args.cmd == "open":
        live(args.port)
        return api(args.port, "state", {"rev": api(args.port, "state")["rev"], "open": args.name})
    if args.cmd == "apply":
        live(args.port)
        return api(args.port, "state", json.loads(Path(args.file).read_text(encoding="utf-8-sig")))
    studio = Studio(args.home)
    if args.cmd == "search":
        term = " ".join(args.term).casefold()
        return {k: v for k, v in studio.files.items() if term in k.casefold()}
    if args.cmd == "projects":
        return studio.tree()["projects"]
    names = studio.tree()["projects"] if args.all else args.names or [studio.state()["name"]]
    projects = [studio.load_project(n) for n in names]
    if args.cmd == "analyze":
        return [analyze(studio, p) for p in projects]
    if args.cmd == "credits":
        rows = credits.collect(studio, projects)
        for line in credits.warnings(rows):
            print("warning:", line, file=sys.stderr)
        return credits.as_text(rows)
    picked = {k: v for k, v in vars(args).items() if k in exporter.DEFAULTS and v is not None}
    out = []
    for p in projects:
        print("Exporting", p["name"], file=sys.stderr)
        out.append(
            exporter.export(studio, p, {**p.get("export", {}), **picked}, args.dest and str(Path(args.dest).resolve()))
        )
    return out


def parser():
    p = argparse.ArgumentParser(prog="fwoomp", description="Layer real sounds into game-ready SFX.")
    p.add_argument("--version", action="version", version=__version__)
    p.add_argument("--home", default=None, help=f"workspace folder (default: {default_home()})")
    p.add_argument("--port", type=int, default=PORT)
    p.add_argument("--no-browser", action="store_true", help="start the server without opening a window")
    p.add_argument("--browser", action="store_true", help="use a browser window instead of the app window")
    sub = p.add_subparsers(dest="cmd")
    sub.add_parser("mcp", help="run as an MCP server for AI assistants")
    sub.add_parser("state", help="print the project open in the editor")
    sub.add_parser("projects", help="list saved projects")
    sub.add_parser("search", help="find sounds in the library").add_argument("term", nargs="*")
    sub.add_parser("open", help="open a project in the running editor").add_argument("name")
    sub.add_parser("apply", help="send an edited project JSON to the running editor").add_argument("file")
    for name, text in (
        ("export", "render projects to files"),
        ("credits", "list sound sources and licenses"),
        ("analyze", "measure levels, timing and frequency balance"),
    ):
        s = sub.add_parser(name, help=text)
        s.add_argument("names", nargs="*", help="project names (default: the open project)")
        s.add_argument("--all", action="store_true", help="every project")
        if name == "export":
            s.add_argument("--dest", help="existing folder, such as your game's audio folder")
            s.add_argument("--format", choices=list(exporter.FORMATS))
            s.add_argument("--count", type=int, help="number of variations")
            s.add_argument("--rate", type=int, choices=[48000, 44100, 22050])
            s.add_argument("--channels", type=int, choices=[1, 2])
            s.add_argument("--loop", action="store_const", const=True)
            s.add_argument("--level", choices=["none", "peak", "lufs"])
            s.add_argument("--target", type=float, help="dBFS for peak, LUFS for lufs")
            s.add_argument("--naming", choices=["snake", "kebab", "pascal", "keep"])
            s.add_argument("--godot", action="store_const", const=True, help="also write an AudioStreamRandomizer")
    return p


def main(argv=None):
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    args = parser().parse_args(argv)
    try:
        if not args.cmd:
            serve(args)
            return 0
        if args.cmd == "mcp":
            from .mcp import run

            run(args.home, args.port)
            return 0
        result = command(args)
        print(result if isinstance(result, str) else json.dumps(result, ensure_ascii=False, indent=2))
        return 0
    except (StudioError, OSError, ValueError) as e:
        print("fwoomp:", e, file=sys.stderr)
        return 1
