"""Render every logo size and the social banner: python branding/render.py (needs playwright, pillow)."""

import os
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

here = Path(__file__).parent
icon = (here.parent / "src/fwoomp/static/icon.svg").read_text()
clips = [
    (60, 0, 250, "#8edef0"), (300, 1, 90, "#ffc07c"), (306, 2, 300, "#cdf68b"),
    (350, 3, 420, "#83debf"), (470, 4, 390, "#c1a1ff"), (540, 5, 520, "#f49aba"),
]  # fmt: skip


def wave(width, seed):
    bars = []
    for i in range(int(width / 8)):
        x = i / (width / 8)
        h = 4 + 34 * (1 - x) ** 1.6 * (0.45 + 0.55 * abs(((i * 37 + seed * 53) % 19) / 9.5 - 1))
        bars.append(
            f'<rect x="{10 + i * 8}" y="{26 - h / 2:.1f}" width="4" height="{h:.1f}" rx="2"/>'
            if i * 8 < width - 18
            else ""
        )
    return "".join(bars)


lanes = "".join(
    f'<g transform="translate({x} {row * 64})" fill="{c}"><rect width="{w}" height="52" rx="8" fill-opacity=".16" stroke="{c}" stroke-opacity=".7"/>{wave(w, row)}</g>'
    for x, row, w, c in clips
)
banner = f"""<body style="margin:0;width:1280px;height:640px;background:#101216;color:#f0f3ee;font-family:'Segoe UI',system-ui,sans-serif;overflow:hidden;position:relative">
<div style="position:absolute;left:84px;top:78px;display:flex;align-items:center;gap:22px"><div style="width:92px">{icon}</div>
<b style="font-size:86px;letter-spacing:-4px;line-height:1">fwoomp</b></div>
<div style="position:absolute;left:86px;top:196px;font-size:31px;color:#b9c2cd">Layer real sounds into game-ready SFX. By hand or with your AI assistant.</div>
<svg style="position:absolute;left:86px;top:282px" width="1194" height="400">{lanes}<rect x="305" y="-14" width="3" height="420" fill="#e6f5ca"/><path d="M297-14h19l-9.500 12z" fill="#cdf68b"/></svg></body>"""

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel=os.environ.get("FWOOMP_BROWSER"))
    page = browser.new_page(viewport={"width": 1024, "height": 1024})
    page.set_content(f'<body style="margin:0">{icon.replace("<svg ", "<svg width=1024 height=1024 ")}</body>')
    page.screenshot(path=here / "icon-1024.png", omit_background=True)
    page.set_viewport_size({"width": 1280, "height": 640})
    page.set_content(banner)
    page.screenshot(path=here / "banner.png")
    browser.close()
big = Image.open(here / "icon-1024.png")
for size in (512, 64):
    big.resize((size, size), Image.LANCZOS).save(here / f"icon-{size}.png")
big.save(here.parent / "src/fwoomp/static/fwoomp.ico", sizes=[(s, s) for s in (16, 24, 32, 48, 64, 128, 256)])
