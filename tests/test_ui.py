"""Browser tests: python -m pytest -m ui   (needs: playwright install chromium)"""

import os
import threading

import pytest

from fwoomp import starter
from fwoomp.server import create_app
from fwoomp.store import Studio

sync_api = pytest.importorskip("playwright.sync_api")
pytestmark = pytest.mark.ui
PORT = 48799


@pytest.fixture(scope="module")
def studio(tmp_path_factory):
    from werkzeug.serving import make_server

    s = Studio(tmp_path_factory.mktemp("ws"))
    starter.install(s)
    server = make_server("127.0.0.1", PORT, create_app(s, PORT), threaded=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield s
    server.shutdown()


@pytest.fixture
def page(studio):
    with sync_api.sync_playwright() as pw:
        browser = pw.chromium.launch(
            channel=os.environ.get("FWOOMP_BROWSER"), args=["--autoplay-policy=no-user-gesture-required"]
        )
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.set_default_timeout(8000)
        yield page
        browser.close()
        assert not errors


def visit(page, tour=False):
    if not tour:
        page.add_init_script("localStorage.setItem('fwoomp_tour','done')")
    page.goto(f"http://127.0.0.1:{PORT}/")
    page.wait_for_selector(".clip")


def test_tutorial_reacts_to_real_actions(page, studio):
    visit(page, tour=True)
    page.wait_for_selector("#tour:not([hidden])")

    def finish():
        page.wait_for_selector("#tour.done")
        page.click("#tourNext")

    page.click("#play")
    finish()
    page.click("#lanes .lane:nth-child(3) .strip button")
    finish()
    box = page.locator(".clip").nth(2).bounding_box()
    page.mouse.move(box["x"] + 20, box["y"] + 25)
    page.mouse.down()
    page.mouse.move(box["x"] + 90, box["y"] + 25, steps=5)
    page.mouse.up()
    finish()
    page.click("#items .row button:last-child")
    finish()
    page.locator("#props input[type=number]").nth(2).fill("-4")
    page.keyboard.press("Enter")
    finish()
    page.click("#exportBtn")
    page.wait_for_selector("#exportDialog[open]")
    page.wait_for_selector("#tour.done", state="attached")
    page.click("#xClose")
    page.wait_for_selector("#tour.done")
    page.click("#tourNext")
    assert page.locator("#tour").is_hidden()
    page.reload()
    page.wait_for_selector(".clip")
    page.wait_for_timeout(400)
    assert page.locator("#tour").is_hidden()


def test_export_dialog(page, studio, tmp_path):
    visit(page)
    page.keyboard.press("Control+e")
    page.wait_for_selector("#exportDialog[open]")
    page.click("[data-engine=godot]")
    page.fill("[data-x=count]", "4")
    page.click("#xAudition")
    page.wait_for_function("audio.currentTime > 0.1")
    page.fill("#xDest", str(tmp_path))
    page.click("#xGo")
    page.wait_for_function("document.querySelectorAll('.xFile').length === 4")
    names = sorted(f.name for f in tmp_path.iterdir())
    assert "tutorial_treasure_pickup.tres" in names and "tutorial_treasure_pickup_04.wav" in names
    assert studio.state()["export"]["count"] == 4


def test_import_undo_and_help(page, studio, tmp_path):
    visit(page)
    before = len(studio.state()["tracks"])
    source = next((studio.library / starter.PACK).glob("Knock 1*"))
    page.set_input_files("#fileInput", str(source))
    page.wait_for_function("document.querySelector('#note').textContent.startsWith('Imported 1')")
    assert (studio.library / "Imported" / source.name).exists()
    page.evaluate("importFiles([new File([new Uint8Array(9)], 'bad.wav')])")
    page.wait_for_function("document.querySelector('#note').textContent.includes('could not be read')")
    page.fill("#query", "Knock 1")
    page.locator("#items .row button:last-child").first.click()
    page.wait_for_function(f"p.tracks.length === {before + 1} && !busy")
    page.locator("#clock").click()
    page.evaluate("document.activeElement.blur()")
    page.keyboard.press("Control+z")
    page.wait_for_function(f"p.tracks.length === {before} && !busy")
    page.keyboard.press("?")
    page.wait_for_selector("#help[open]")


def test_online_tabs(page):
    visit(page)
    page.click(".sources button:nth-child(2)")
    page.click("text=Add API key")
    page.wait_for_selector(".keyForm")
    page.click(".sources button:nth-child(3)")
    page.wait_for_selector("text=Build file index")
    page.click(".sources button:nth-child(1)")
    page.wait_for_selector("#items .row")
