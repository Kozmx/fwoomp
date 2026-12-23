"""The local HTTP server behind the editor. It only ever listens on 127.0.0.1."""

import io
import logging
import os
import subprocess
import sys

import numpy as np
import soundfile as sf
from flask import Flask, Response, request, send_file
from werkzeug.exceptions import HTTPException

from . import __version__, credits, dsp, exporter
from .analysis import analyze
from .sources import MAX_DOWNLOAD, Online
from .store import StudioError

PORT = 48731


def wav_response(y):
    buf = io.BytesIO()
    sf.write(buf, y, dsp.RATE, format="WAV", subtype="PCM_16")
    return Response(buf.getvalue(), mimetype="audio/wav")


def reveal(path):
    if sys.platform == "win32":
        os.startfile(path)
    else:
        subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", str(path)])


def create_app(studio, port=PORT):
    logging.getLogger("werkzeug").setLevel(logging.ERROR)
    app = Flask(__name__, static_folder="static", static_url_path="/static")
    app.config["MAX_CONTENT_LENGTH"] = MAX_DOWNLOAD
    online = Online(studio)
    last_export = {}
    hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}

    @app.before_request
    def same_origin_only():
        # Blocks other websites and DNS rebinding from reaching the workspace.
        origin = request.headers.get("Origin")
        if request.host not in hosts or (origin and origin != f"http://{request.host}"):
            raise StudioError("Forbidden", 403)
        if request.method == "POST":
            if request.path == "/import":
                if "X-Filename" not in request.headers:
                    raise StudioError("Missing file name.")
            elif not request.is_json:
                raise StudioError("Expected JSON.", 415)
            elif (request.content_length or 0) > 1024**2:
                raise StudioError("Request too large.", 413)
            elif not isinstance(request.get_json(), dict):
                raise StudioError("Expected a JSON object.")

    @app.after_request
    def headers(r):
        r.headers["Cache-Control"] = "no-store"
        r.headers["X-Frame-Options"] = "DENY"
        return r

    @app.errorhandler(StudioError)
    def studio_error(e):
        return {"error": str(e)}, e.status

    @app.errorhandler(HTTPException)
    def http_error(e):
        return {"error": e.description}, e.code

    @app.errorhandler(Exception)
    def crash(e):
        app.logger.exception("Unhandled error")
        return {"error": f"Something went wrong: {e}"}, 500

    @app.get("/")
    def index():
        return app.send_static_file("index.html")

    @app.get("/about")
    def about():
        return {"app": "fwoomp", "version": __version__, "home": str(studio.home)}

    # Library

    @app.get("/library")
    def library():
        return studio.files

    @app.post("/scan")
    def scan():
        return studio.scan()

    @app.post("/import")
    def import_sound():
        from urllib.parse import unquote

        return studio.import_sound(unquote(request.headers["X-Filename"]), request.stream)

    @app.get("/sound")
    def sound():
        return send_file(studio.sound_path(request.args["src"]))

    @app.get("/peaks")
    def peaks():
        start = max(0.0, float(request.args["from"]))
        span = max(0.00001, min(120.0, float(request.args["span"])))
        size = max(1, min(4096, int(request.args["size"])))
        x, _ = studio.read_source(request.args["src"], start, span)
        if not len(x):
            return [0] * size
        edges = np.floor(np.arange(size) * len(x) / size).astype(int)
        return np.maximum.reduceat(np.max(np.abs(x), axis=1), edges).round(5).tolist()

    # Projects

    @app.get("/state")
    def state():
        return studio.state()

    @app.post("/state")
    def update():
        return studio.commit(request.json)

    @app.get("/project_tree")
    def project_tree():
        return studio.tree()

    @app.get("/project")
    def project():
        return studio.load_project(request.args["name"])

    @app.post("/project_ops")
    def project_ops():
        data = request.json
        actions = {
            "mkdir": lambda: studio.make_folder(data.get("folder")),
            "rmdir": lambda: studio.remove_folder(data.get("folder")),
            "rename_folder": lambda: studio.rename_folder(data.get("src"), data.get("dst")),
            "move": lambda: studio.move_project(data.get("src"), data.get("dst")),
            "delete": lambda: studio.delete_project(data.get("name")),
        }
        if data.get("action") not in actions:
            raise StudioError("Unknown action.")
        actions[data["action"]]()
        return {**studio.tree(), "state": studio.state()}

    # Listening and delivery

    @app.post("/render")
    def render():
        y, reduced = studio.mix(studio.normalize(request.json))
        r = wav_response(y)
        r.headers["X-Limited-Db"] = f"{reduced:.2f}"
        return r

    @app.post("/audition")
    def audition():
        data = request.json
        return wav_response(exporter.audition(studio, studio.normalize(data["project"]), data.get("options")))

    @app.post("/export")
    def export():
        data = request.json
        name = data.get("name")
        target = studio.load_project(name) if name else studio.normalize(data["project"])
        dest = data.get("dest") or None
        # Batch exports honour the settings each project was last exported with.
        options = target.get("export") if name and target.get("export") else data.get("options")
        result = exporter.export(studio, target, options, dest, data.get("region"))
        last_export["folder"] = result["folder"]
        if "dest" in data:
            studio.set_config(export_dest=data["dest"])
        return result

    @app.post("/analyze")
    def analysis():
        return analyze(studio, studio.normalize(request.json))

    @app.post("/credits")
    def credit_list():
        rows = credits.collect(studio, [studio.normalize(request.json)])
        return {"credits": rows, "warnings": credits.warnings(rows), "text": credits.as_text(rows)}

    @app.post("/folder")
    def folder():
        last = last_export.get("folder") if request.json.get("last") else None
        reveal(last or studio.library)
        return {}

    # Settings and online sources

    @app.get("/settings")
    def settings():
        config = studio.config()
        # The key itself is never sent back to the page.
        return {"freesound": bool(online.freesound.key()), "export_dest": config.get("export_dest", "")}

    @app.post("/settings/freesound")
    def freesound_key():
        key = str(request.json.get("key", "")).strip()
        if key:
            online.freesound.call({"query": "click", "page_size": 1, "fields": "id"}, key)
        studio.set_config(freesound_key=key)
        return {"freesound": bool(online.freesound.key())}

    @app.post("/online")
    def search():
        return online.search(request.json)

    @app.post("/online/add")
    def add():
        return online.add(request.json.get("key"), request.json.get("rev"))

    return app
