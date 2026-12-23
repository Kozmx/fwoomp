# Automation

## AI assistants

`fwoomp mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) server. The README has the setup commands. It uses the editor you have open. If none is running, it starts one at <http://127.0.0.1:48731>.

| Tool | What it does |
| --- | --- |
| `guide` | Teaches the assistant the workflow and every clip field |
| `get_project`, `list_projects`, `open_project` | Read and switch projects |
| `search_library` | Find local sounds |
| `search_online`, `add_online_sound` | Search Freesound or GameSounds, with licenses |
| `update_project` | Change the open project or create a new one |
| `analyze` | Levels, timing and frequency balance per layer |
| `export`, `credits` | Render files, list sources and licenses |

Prompts that work well name the object, the motion, the length and how often the sound plays:

- "Make a coin pickup under 400 ms. It plays constantly, so keep it soft, and export 6 variations as OGG."
- "My explosion sounds thin. Analyze it, tell me which layer should carry the body, and fix it in a copy."
- "Only use CC0 sounds. Find three wooden creaks and build a rope bridge loop."
- "Check every layer of this project and remove the ones that add nothing."

Assistants without MCP can use the commands below.

## Edit the open project from a script

A running editor reloads outside changes within about a second.

```sh
fwoomp search splash            # find sounds and their lengths
fwoomp state > draft.json       # read the open project
# edit draft.json
fwoomp apply draft.json         # send it back
fwoomp open "Water/Splash"      # switch projects
```

Every change raises `rev`. If the project changed since you read it, `apply` fails instead of overwriting the newer version. Read the state again and repeat your edit.

`export`, `credits`, `analyze`, `projects` and `search` also work while the editor is closed.

## Project format

```json
{
  "name": "Water/Splash",
  "rev": 12,
  "tracks": [
    { "src": "Imported/splash.wav", "label": "Splash", "start": 0.02, "db": -6, "pitch": -2 }
  ]
}
```

Only `src` is required. It is the path inside the `Library` folder.

| Field | Range | Default |
| --- | --- | --- |
| `start`, `length` | 0–120 s. A length of 0 uses the whole sound. | 0 |
| `trim` | 0–3600 s into the source | 0 |
| `db` | −60 to 12 | 0 |
| `pan` | −1 to 1 | 0 |
| `pitch` | −24 to 24 semitones. This also changes the duration. | 0 |
| `attack`, `fade` | 0–5 s, 0–10 s | 0.003, 0.03 |
| `attackCurve`, `fadeCurve` | −1 to 1 | 0.35, −0.35 |
| `cut` | Low-pass, 80–20000 Hz | 20000 |
| `echo` | 0–0.8 | 0 |
| `mute`, `solo`, `reverse` | `true` or `false` | `false` |
| `lane` | Clips with the same text share a track | |
| `eq` | `{"on": true, "bands": [{"type": "bell", "freq": 1000, "gain": -3, "q": 1, "on": true}]}` | |

EQ types are `hp`, `ls`, `bell`, `notch`, `hs` and `lp`. The project itself also accepts `eq` and `master` (−60 to 12 dB).

`trim` and `length` count source seconds, before pitch changes the speed.

## Export in a build script

```sh
fwoomp --home ./sound export --all --dest ./game/audio
```

Each project uses the settings it was last exported with. Flags such as `--format ogg` override them. The command exits with 1 if anything fails.

## Settings

| Setting | How |
| --- | --- |
| Workspace folder | `--home` or `FWOOMP_HOME` |
| Port | `--port`, default 48731 |
| Freesound key | In the app, or `FREESOUND_API_KEY` |
| Window | `--browser` uses your browser, `--no-browser` starts only the server |
| No first-launch download | `FWOOMP_OFFLINE=1` |
