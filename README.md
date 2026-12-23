<p align="center"><img src="branding/banner.png" alt="Fwoomp. Layer real sounds into game-ready SFX." width="820"></p>

Fwoomp is a free sound effect studio for indie developers. Stack a few recordings on a timeline, shape them until they feel like one sound, then export a full set of variations straight into your game folder.

It runs on your own computer and needs no account. It also works with AI assistants: Claude Code, Codex, Cursor or any other MCP client can build and edit sounds in the editor you have open.

![The Fwoomp editor with a rifle shot built from 15 layers](docs/images/editor.png)

## Work with your AI assistant

> "Make a heavy stone door for my dungeon. Start with a scrape, then a deep thud when it closes, and keep it under two seconds."

Your assistant searches your library, places the layers and sets levels, fades and EQ. Each change appears on your timeline as a normal, editable clip. Move it, undo it, or ask for another pass.

```sh
claude mcp add fwoomp -- fwoomp mcp      # Claude Code
codex mcp add fwoomp -- fwoomp mcp       # Codex
```

For Cursor and other MCP clients:

```json
{ "mcpServers": { "fwoomp": { "command": "fwoomp", "args": ["mcp"] } } }
```

If you used the Windows installer, replace the `fwoomp` command with the full path to `fwoomp-cli.exe`, normally `%LOCALAPPDATA%\Programs\Fwoomp\fwoomp-cli.exe`.

- **Real recordings, not generated audio.** The assistant arranges sounds from your library, so you still know the source and license of each one.
- **It can check its own work.** Fwoomp measures loudness, timing and frequency balance for every layer, so the assistant can catch late hits, clashing layers and mono problems.
- **Your edits are safe.** If you changed something in the meantime, the assistant's older version is refused.
- **Your audio stays local.** The assistant sees file names, settings and measurements, not the recordings.

An assistant still cannot hear. It gets you to a solid draft, and your ears make the final call. [More about automation](docs/AUTOMATION.md)

## Why use it instead of a DAW?

- **Variations in one click.** One footstep becomes eight that differ in pitch, level and layer timing. You can audition them in a row before exporting.
- **Seamless loops.** The ending is crossfaded into the start, and WAV files carry loop points.
- **Credits that write themselves.** Fwoomp remembers where each online sound came from, writes a credits file, and warns you about licenses that do not allow commercial games.
- **Files your engine expects.** Presets for Godot, Unity, Unreal and web set the format and file naming. Godot sets can include a ready `AudioStreamRandomizer`.
- **The whole project at once.** Re-export every sound in your game from the dialog or with `fwoomp export --all`.

You also get trimming, fades with adjustable curves, pitch, pan, echo, a parametric EQ per clip and on the master, snapping, undo, and up to 64 clips per sound.

## Install

### Windows

Download **[Fwoomp Setup](https://github.com/Kozmx/fwoomp/releases/latest)** and run it. You do not need Python. The installer is not code-signed yet, so Windows may show a SmartScreen warning: choose **More info → Run anyway**.

### macOS, Linux, or from source

You need [Python 3.10 or newer](https://www.python.org/downloads/). Download this repository and run `./run.sh` (or `run.bat` on Windows). With [uv](https://docs.astral.sh/uv/):

```sh
uv tool install "fwoomp[desktop] @ git+https://github.com/Kozmx/fwoomp"
fwoomp
```

`[desktop]` gives Fwoomp its own window. Without it, or with `fwoomp --browser`, it opens in your browser.

### First launch

Fwoomp opens a rifle shot built from 15 layers and a short tutorial that uses it. It fetches about 1.5 MB of recordings from gamesounds.xyz for this. If you are offline, a synthesized treasure pickup opens instead. Set `FWOOMP_OFFLINE=1` to skip the download.

Your workspace is the `Fwoomp` folder in your home directory. Use `fwoomp --home "D:/MyGame/Sound"` to keep one somewhere else.

## Learn it

1. Follow the **Tutorial** button in the app. It takes about three minutes.
2. Read [Your first sound](docs/TUTORIAL.md) to build an effect from nothing and get it into Godot, Unity, Unreal or the web.
3. Read [Designing sounds that feel real](docs/SOUND_DESIGN.md) for the method behind good layers.

![The export dialog with four variations set up for Godot](docs/images/export.png)

## Where sounds come from

| Source | What you get | Setup |
| --- | --- | --- |
| Your files | WAV, OGG, FLAC or MP3. Drop them anywhere in the window. | None |
| [Freesound](https://freesound.org) | High quality previews, with author and license saved | None, but a free [API key](https://freesound.org/apiv2/apply/) is recommended |
| [GameSounds](https://gamesounds.xyz) | Original files from the Sonniss GDC and Kenney collections | Build the file index once |

Licenses belong to each sound, not to Fwoomp. Most libraries let you ship sounds inside a game but not share the raw files, so keep your `Library` folder out of public repositories.

Without a key, Fwoomp reads Freesound's public search page when you search. Freesound asks apps to use its API instead, so this route is temporary and may stop working. Add a key for regular use, and see [their API terms](https://freesound.org/docs/api/terms_of_use.html).

## Command line

The Windows installer includes the same commands as `fwoomp-cli.exe`.

```sh
fwoomp projects                                  # list your sounds
fwoomp export "Water/Splash" --count 6 --format ogg
fwoomp export --all --dest ./game/audio          # rebuild every sound
fwoomp credits --all > CREDITS.md
```

Projects are plain JSON, and a running editor picks up outside changes at once. See [Automation](docs/AUTOMATION.md) for the format.

## Good to know

- Previews and exports use the same 48 kHz engine.
- If layers add up past full scale, the mix is turned down to fit. The export dialog tells you by how much.
- Deleted projects move to `History/Deleted` in your workspace.
- The server only listens on `127.0.0.1` and refuses requests from other websites.

## Contributing

Bug reports and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers setup and the code layout.

Fwoomp is released under the [MIT license](LICENSE). The starter sounds are CC0. The rifle's layers come from the [Sonniss GDC bundles](https://sonniss.com/gameaudiogdc) and keep their own license, so they are downloaded rather than included here.
