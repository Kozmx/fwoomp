import io
import json
import os
import socket
import struct
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from fwoomp import credits, dsp, exporter, sources, starter
from fwoomp.analysis import analyze
from fwoomp.server import create_app
from fwoomp.store import Studio, StudioError


@pytest.fixture
def studio(tmp_path):
    s = Studio(tmp_path / "ws")
    t = np.arange(48000) / 48000
    sf.write(s.library / "tone.wav", 0.5 * np.sin(2 * np.pi * 1000 * t), 48000)
    s.scan()
    return s


@pytest.fixture
def client(studio):
    app = create_app(studio)
    app.config["SERVER_NAME"] = "127.0.0.1:48731"
    return app.test_client()


def project(**clip):
    return {"name": "Test Sound", "tracks": [{"src": "tone.wav", **clip}]}


def commit(studio, **data):
    return studio.commit({**project(), "rev": studio.state()["rev"], **data})


# DSP


def test_pitch_changes_length_and_frequency(studio):
    y, _ = studio.mix(studio.normalize(project(pitch=12)))
    assert abs(len(y) - 24000) <= 2
    spectrum = np.abs(np.fft.rfft(y[:, 0]))
    assert abs(np.argmax(spectrum) * 48000 / len(y) - 2000) < 5


def test_clip_edits_do_not_corrupt_the_cache(studio):
    p = studio.normalize(project(echo=0.5))
    a, _ = studio.mix(p)
    b, _ = studio.mix(p)
    assert np.array_equal(a, b)


def test_solo_mute_and_limiter(studio):
    p = project(db=12)
    p["tracks"].append({"src": "tone.wav", "db": 12, "mute": True})
    y, reduced = studio.mix(studio.normalize(p))
    assert reduced > 0 and np.max(np.abs(y)) <= 0.921
    with pytest.raises(StudioError):
        studio.mix(studio.normalize(project(mute=True)))


def test_loop_joins_without_a_jump():
    t = np.arange(48000 * 2) / 48000
    x = np.repeat((0.5 * np.sin(2 * np.pi * 100.3 * t))[:, None], 2, axis=1).astype(np.float32)
    y = dsp.make_loop(x, 0.25)
    steps = np.max(np.abs(np.diff(x[:, 0])))
    assert abs(y[0, 0] - y[-1, 0]) <= steps * 1.5
    assert len(y) == len(x) - 12000


def test_loudness_matches_the_reference_tone():
    # BS.1770: a 0 dBFS 997 Hz sine in one channel reads -3.01 LUFS.
    t = np.arange(48000) / 48000
    x = np.zeros((48000, 2))
    x[:, 0] = np.sin(2 * np.pi * 997 * t)
    assert abs(dsp.loudness(x) + 3.01) < 0.1


def test_normalize_level_respects_the_ceiling():
    x = np.zeros((48000, 2), np.float32)
    x[100] = 0.2
    y = dsp.normalize_level(x, "lufs", -5)
    assert dsp.gain_to_db(dsp.true_peak(y)) <= -0.99


# Variations


def test_variations_are_repeatable_and_start_on_time(studio):
    p = studio.normalize(project(start=0.5))
    p["tracks"].append({**p["tracks"][0], "start": 0.7})
    options = exporter.clean_options({"count": 5, "timing": 50})
    first, second = (list(exporter.takes(p, options)) for _ in range(2))
    assert first == second and first[0] == p
    assert len({t["tracks"][0]["pitch"] for t in first}) == 5
    for take in first:
        assert min(t["start"] for t in take["tracks"]) == pytest.approx(0.5)


def test_split_pieces_stay_together(studio):
    p = studio.normalize(project(lane="a", length=0.5))
    p["tracks"].append({**p["tracks"][0], "start": 0.5, "trim": 0.5})
    take = dsp.vary(p, np.random.default_rng(1), pitch=3, gain=3, timing=0.05)
    a, b = take["tracks"]
    assert b["start"] - a["start"] == pytest.approx(0.5 / 2 ** (a["pitch"] / 12))
    assert a["db"] == b["db"]


# Export


@pytest.mark.parametrize(
    "fmt,subtype", [("wav24", "PCM_24"), ("wav16", "PCM_16"), ("ogg", "VORBIS"), ("flac", "PCM_24")]
)
def test_formats(studio, fmt, subtype):
    r = exporter.export(studio, studio.normalize(project()), {"format": fmt, "rate": 44100, "channels": 1})
    info = sf.info(r["files"][0]["path"])
    assert (info.subtype, info.samplerate, info.channels) == (subtype, 44100, 1)
    assert abs(info.duration - 1) < 0.02


def test_export_set_for_godot(studio, tmp_path):
    game = tmp_path / "game"
    game.mkdir()
    r = exporter.export(studio, studio.normalize(project()), {"count": 3, "godot": True}, str(game))
    names = sorted(p.name for p in game.iterdir())
    assert names == [
        "test_sound.credits.md",
        "test_sound.tres",
        "test_sound_01.wav",
        "test_sound_02.wav",
        "test_sound_03.wav",
    ]
    text = (game / "test_sound.tres").read_text()
    assert "streams_count = 3" in text and 'path="test_sound_03.wav"' in text
    assert len(r["files"]) == 3


def test_loop_points_are_valid_riff(studio):
    r = exporter.export(studio, studio.normalize(project()), {"loop": True})
    path = r["files"][0]["path"]
    data = open(path, "rb").read()
    assert struct.unpack("<I", data[4:8])[0] == len(data) - 8
    at = data.index(b"smpl")
    assert struct.unpack("<I", data[at + 8 + 28 : at + 12 + 28])[0] == 1
    assert struct.unpack("<I", data[at + 8 + 48 : at + 12 + 48])[0] == sf.info(path).frames - 1


def test_naming():
    assert exporter.file_stem("Water/Big Splash", "snake") == "water_big_splash"
    assert exporter.file_stem("Water/Big Splash", "pascal") == "WaterBigSplash"
    assert exporter.file_stem("Water/Big Splash", "kebab") == "water-big-splash"


def test_bad_export_options(studio):
    for bad in ({"format": "exe"}, {"count": 99}, {"target": "nan"}, {"format": "flac", "godot": True}):
        with pytest.raises(StudioError):
            exporter.export(studio, studio.normalize(project()), bad)
    with pytest.raises(StudioError):
        exporter.export(studio, studio.normalize(project()), {}, "relative/folder")


# Projects


def test_revisions_and_names(studio):
    commit(studio)
    with pytest.raises(StudioError) as e:
        studio.commit({**project(), "rev": 1})
    assert e.value.status == 409
    commit(studio, name="Other")
    with pytest.raises(StudioError):
        commit(studio)


def test_paths_cannot_escape(studio):
    for name in ("../evil", "a/../../b", "C:\\x", "", "a/b/c/d/e/f"):
        with pytest.raises(StudioError):
            studio.project_path(name)
    with pytest.raises(StudioError):
        studio.sound_path("../current.json")


def test_missing_sounds_do_not_lock_the_project(studio):
    commit(studio)
    commit(studio, name="Second")
    (studio.library / "tone.wav").unlink()
    studio.scan()
    p = studio.commit({"rev": studio.state()["rev"], "open": "Test Sound"})
    assert studio.missing(p) == ["tone.wav"]
    studio.commit({**p, "master": -3})
    with pytest.raises(StudioError, match="Missing sounds"):
        studio.mix(p, strict=True)
    with pytest.raises(StudioError, match="not found"):
        studio.commit({**studio.state(), "tracks": [{"src": "typo.wav"}]})


def test_move_rename_and_recoverable_delete(studio):
    commit(studio)
    studio.move_project("Test Sound", "Water/Splash")
    assert studio.state()["name"] == "Water/Splash"
    studio.rename_folder("Water", "Sea")
    assert studio.state()["name"] == "Sea/Splash"
    with pytest.raises(StudioError):
        studio.delete_project("Sea/Splash")
    commit(studio, name="Second")
    studio.delete_project("Second")
    assert studio.state()["name"] == "Sea/Splash"
    assert len(list((studio.history / "Deleted").iterdir())) == 1


def test_starter_only_fills_an_empty_workspace(tmp_path, studio):
    assert not starter.install(studio)
    fresh = Studio(tmp_path / "new")
    assert starter.install(fresh)
    assert fresh.state()["name"] == starter.TUTORIAL
    y, _ = fresh.mix(fresh.state(), strict=True)
    assert np.max(np.abs(y)) > 0.1


# Credits


def test_credits_warn_about_licenses(studio):
    side = {"title": "Tone", "author": "sam", "license": "CC BY-NC", "source": "https://example.com"}
    (studio.library / "tone.wav.json").write_text(json.dumps(side))
    rows = credits.collect(studio, [studio.normalize(project())])
    assert "sam" in credits.as_text(rows)
    assert "commercial" in credits.warnings(rows)[0]


# Server


def test_other_origins_are_refused(client):
    assert client.get("/state").status_code == 200
    assert client.get("/state", headers={"Origin": "http://evil.example"}).status_code == 403
    assert client.get("/state", headers={"Host": "evil.example:48731"}).status_code == 403
    assert client.post("/state", data="x").status_code == 415


def test_import_and_render(client, studio):
    data = (studio.library / "tone.wav").read_bytes()
    ok = client.post("/import", data=data, headers={"X-Filename": "..%2F..%2Fmy%20tone.wav"})
    assert ok.json["src"] == "Imported/my tone.wav"
    again = client.post("/import", data=data, headers={"X-Filename": "my%20tone.wav"})
    assert again.json["src"] == ok.json["src"]
    assert client.post("/import", data=b"nope", headers={"X-Filename": "x.wav"}).status_code == 400
    assert not list(studio.library.rglob("*.part"))
    r = client.post("/render", json=project())
    assert r.mimetype == "audio/wav" and len(r.data) > 100000
    assert client.post("/audition", json={"project": project(), "options": {"count": 4}}).status_code == 200
    r = client.post("/export", json={"project": project(), "options": {"count": 2}, "region": [0, 0.5]})
    assert [f["seconds"] for f in r.json["files"]] == [0.5, 0.5]


def test_errors_are_json(client):
    r = client.post("/render", json={"name": "x", "tracks": []})
    assert r.status_code == 400 and r.json["error"] == "No active clips."
    assert client.get("/nope").json["error"]


# Freesound (offline)


def test_freesound_uses_the_official_api(studio, monkeypatch):
    online, calls = sources.Online(studio), []
    studio.set_config(freesound_key="secret")

    def call(params, key=None):
        calls.append(params)
        return {
            "count": 1,
            "next": None,
            "results": [
                {
                    "id": 1,
                    "name": "Splash.wav",
                    "username": "sam",
                    "duration": 1.0,
                    "license": "http://creativecommons.org/publicdomain/zero/1.0/",
                    "url": "https://freesound.org/s/1/",
                    "previews": {
                        "preview-hq-mp3": "https://cdn.freesound.org/previews/1.mp3",
                        "preview-hq-ogg": "https://cdn.freesound.org/previews/1.ogg",
                    },
                }
            ],
        }

    monkeypatch.setattr(online.freesound, "call", call)
    r = online.search({"site": "Freesound", "q": "splash", "filters": {"license": "cc0", "hi": "2", "sort": "short"}})
    assert calls[0]["filter"] == 'license:"Creative Commons 0" duration:[0 TO 2.0]'
    assert calls[0]["sort"] == "duration_asc"
    assert r["items"][0]["license"] == "CC0"

    monkeypatch.setattr(sources, "fetch", lambda url, **k: open(studio.library / "tone.wav", "rb"))
    done = online.add(r["items"][0]["key"], studio.state()["rev"])
    assert done["src"].startswith("Freesound/Splash")
    assert credits.lookup(studio, done["src"])["author"] == "sam"


PAGE = """<title>Search</title><div class="bw-search__result">
<div class="bw-player" data-sound-id="7" data-username="sam" data-title="Creak.wav" data-duration="1.5"
 data-mp3="https://cdn.freesound.org/previews/0/7_1-lq.mp3"></div><i title="License: Creative Commons 0"></i></div>
<a href="/search/?q=x&page=2">2</a>"""


def test_freesound_without_a_key_reads_the_search_page(studio, monkeypatch):
    urls = []

    def fetch(url, **k):
        urls.append(url)
        return io.BytesIO(PAGE.encode())

    monkeypatch.setattr(sources, "fetch", fetch)
    r = sources.Online(studio).search({"site": "Freesound", "q": "x", "filters": {"license": "cc0", "format": "wav"}})
    item = r["items"][0]
    assert r["more"] and len(urls) == 1 and "Creative+Commons+0" in urls[0]
    assert (item["license"], item["author"], item["seconds"]) == ("CC0", "sam", 1.5)
    assert item["download"].endswith("7_1-hq.ogg")


def test_remote_slice_matches_the_file(studio, monkeypatch):
    raw = (studio.library / "tone.wav").read_bytes()
    chunk = staticmethod(lambda url, start, size: (raw[start : start + size], len(raw)))
    monkeypatch.setattr(sources.Durations, "chunk", chunk)
    x, rate = sources.read_slice("https://example", 0.25, 0.1)
    full, _ = sf.read(studio.library / "tone.wav", always_2d=True)
    assert rate == 48000 and np.array_equal(x, full[12000:16800])


def test_demo_recipe_is_complete(studio, monkeypatch):
    noise = np.random.default_rng(1).normal(size=(9600, 2)) * 0.1
    monkeypatch.setattr(starter.demo, "read_slice", lambda *a: (noise, 48000))
    monkeypatch.delenv("FWOOMP_OFFLINE")
    fresh = Studio(studio.home / "fresh")
    assert starter.install(fresh)
    assert fresh.state()["name"] == starter.demo.NAME
    assert not fresh.missing(fresh.state())
    assert "Sonniss" in credits.as_text(credits.collect(fresh, [fresh.state()]))


def test_downloads_only_from_known_hosts():
    for url in ("http://freesound.org/x", "https://evil.example/x", "https://freesound.org@evil.example/x"):
        with pytest.raises(ValueError):
            sources.fetch(url)


# Assistants


def test_analysis_describes_each_layer(studio):
    p = project(start=0.25)
    p["tracks"].append({"src": "tone.wav", "mute": True})
    r = analyze(studio, studio.normalize(p))
    assert r["layers"][0]["audible_from"] == pytest.approx(0.25, abs=0.01)
    assert r["layers"][0]["bands_percent"]["mid"] > 95
    assert r["layers"][1]["silent"]
    assert abs(r["mono_change_db"]) < 0.1


def test_mcp_over_stdio(tmp_path):
    """The real process, the way an assistant starts it."""
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    env = {**os.environ, "PYTHONPATH": str(Path(__file__).parents[1] / "src")}
    args = [sys.executable, "-m", "fwoomp", "--home", str(tmp_path / "ws"), "--port", str(port), "mcp"]
    proc = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8", env=env)

    def ask(method, **params):
        proc.stdin.write(json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}) + "\n")
        proc.stdin.flush()
        return json.loads(proc.stdout.readline())["result"]

    def tool(tool_name, /, **arguments):
        r = ask("tools/call", name=tool_name, arguments=arguments)
        text = r["content"][0]["text"]
        return text if r["isError"] or tool_name == "guide" else json.loads(text)

    try:
        assert ask("initialize", protocolVersion="2025-06-18")["serverInfo"]["name"] == "fwoomp"
        assert {t["name"] for t in ask("tools/list")["tools"]} >= {"guide", "analyze", "update_project"}
        assert "rev" in tool("guide")
        src = next(iter(tool("search_library", query="knock")["sounds"]))
        old = tool("get_project")
        new = tool(
            "update_project", rev=old["rev"], name="Agent/Knock", tracks=[{"src": src}, {"src": src, "start": 0.1}]
        )
        assert new["name"] == "Agent/Knock" and new["rev"] == old["rev"] + 1
        assert len(tool("analyze")["layers"]) == 2
        assert "changed" in tool("update_project", rev=old["rev"], tracks=[])
        assert len(tool("export", options={"count": 2, "format": "ogg"})["files"]) == 2
        assert "Agent/Knock" in tool("list_projects")
        assert "Missing" in tool("open_project")
    finally:
        proc.stdin.close()
        assert proc.wait(10) == 0
        proc.stdout.close()
