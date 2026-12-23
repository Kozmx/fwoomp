"""Retake the images used by the README and tutorial: python docs/screenshots.py"""

import os
import sys
import tempfile
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright
from werkzeug.serving import make_server

sys.path.insert(0, str(Path(__file__).parents[1] / "src"))
from fwoomp import starter
from fwoomp.server import create_app
from fwoomp.store import Studio

out = Path(__file__).parent / "images"
studio = Studio(tempfile.mkdtemp())
starter.install(studio)
server = make_server("127.0.0.1", 48798, create_app(studio, 48798), threaded=True)
threading.Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel=os.environ.get("FWOOMP_BROWSER"))
    page = browser.new_page(viewport={"width": 1440, "height": 860})
    page.goto("http://127.0.0.1:48798/")
    page.wait_for_selector("#tour:not([hidden])")
    page.wait_for_timeout(700)
    page.screenshot(path=out / "tutorial.png")
    page.evaluate("endTour(); sel = 3; selected = new Set([3]); highlight(); seek(0.3)")
    page.wait_for_timeout(300)
    page.screenshot(path=out / "editor.png")
    page.keyboard.press("e")
    page.select_option("#eqPreset", "Metallic Shimmer")
    page.wait_for_timeout(600)
    page.screenshot(path=out / "eq.png")
    page.keyboard.press("Control+z")
    page.wait_for_timeout(400)
    page.keyboard.press("Control+e")
    page.click("[data-engine=godot]")
    page.fill("[data-x=count]", "4")
    page.click("#xGo")
    page.wait_for_selector(".xFile >> nth=3")
    page.wait_for_timeout(200)
    page.locator("#exportDialog").screenshot(path=out / "export.png")
    browser.close()
server.shutdown()
