# Contributing

```sh
python -m venv .venv
.venv/bin/pip install -e ".[dev]"        # Windows: .venv\Scripts\pip
python -m pytest -m "not ui"             # a few seconds
python -m playwright install chromium
python -m pytest -m ui                   # drives the real editor
ruff check . && ruff format .
```

Set `FWOOMP_BROWSER=chrome` to run the browser tests with an installed Chrome.

## Where things are

| File | Job |
| --- | --- |
| `src/fwoomp/dsp.py` | Audio maths only. No disk, no network. |
| `src/fwoomp/store.py` | Workspace, projects, validation, clip cache |
| `src/fwoomp/exporter.py` | Variations, formats, loops, Godot resources |
| `src/fwoomp/sources.py` | Freesound API and GameSounds index |
| `src/fwoomp/credits.py` | Source and license tracking |
| `src/fwoomp/mcp.py`, `analysis.py` | Tools and measurements for AI assistants |
| `src/fwoomp/starter.py`, `demo.py` | First-launch sounds and projects |
| `src/fwoomp/desktop.py`, `packaging/` | App window, Windows build and installer |
| `src/fwoomp/server.py`, `cli.py` | Thin layers over the modules above |
| `src/fwoomp/static/` | The editor: plain JavaScript, no build step |

`eq.js` and `dsp.py` contain the same filter maths. Change them together.

## Before opening a pull request

- Never commit audio you did not make. The starter pack is synthesized for that reason.
- If you change how things sound, say so and describe what you listened to.
- Online sources: prefer official APIs. The Freesound page reader is a stopgap for people without a key. Do not extend it, and never add bulk or background requests.
- Format JavaScript with `npx prettier --no-semi --single-quote --print-width 110 --arrow-parens avoid`.

## Releasing

Set the version in `src/fwoomp/__init__.py`, update CHANGELOG.md, then push a tag such as `v1.0.1`. GitHub Actions builds the Windows installer and publishes the release.

## Ideas worth building

- Linked library folders outside the workspace
- A macOS app bundle, and code signing for Windows
- Reverb and a simple compressor
- Automation curves for pitch and level
- A Unity package that imports a set as an Audio Random Container
