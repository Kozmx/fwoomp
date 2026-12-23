# Your first sound

This guide builds a chest-opening sound from the starter pack, makes variations and puts them in a game. It assumes Fwoomp is running and you have clicked through the in-app tutorial.

![The in-app tutorial](images/tutorial.png)

## 1. Say what happens

Write one sentence before you touch the timeline: *a small wooden chest unlatches, the lid swings up, and something shiny is inside.*

That sentence already lists the layers: a latch, a wooden body, moving air and a sparkle.

## 2. Start a project

Click **＋ New**, choose a folder such as `Chest` and name it `Open`. Everything saves automatically.

## 3. Build the layers

Search the Local library, press **▶** to preview, and drag each sound onto the timeline at the time shown.

| Sound | Start | Job | Change |
| --- | --- | --- | --- |
| Click 2 | 0.00 s | Latch | Gain −2 |
| Knock 2 | 0.03 s | Wooden body | Gain −6, pitch −5 |
| Whoosh 1 | 0.05 s | Lid moving | Gain −18, fade in 0.1 |
| Crystal 2 | 0.45 s | Something shiny | Gain −14, echo 0.25 |

Select a clip to change these values on the right. For small moves, use the arrow keys: each press is 1 ms, or 10 ms with Shift.

## 4. Take something away

Press **M** on a track and listen again. If you do not miss the layer, delete it. Fewer layers read better on phone speakers and under music.

Then check the balance:

- If the latch gets lost, open the EQ with **E** and cut the wooden body around 2–4 kHz. That usually beats turning the latch up.
- If the sound feels small, lower the pitch of the body before adding bass.
- If two layers blur together, move one by 20–40 ms.

![The parametric EQ on a clip](images/eq.png)

## 5. Make variations

A chest opens once, but footsteps, hits and pickups repeat all day. Press **Ctrl + E** and set **How many** to 5.

- **Pitch** shifts the whole sound, so tuned layers stay in tune. Try 0.5–1.5 semitones.
- **Level** and **timing** move each layer separately. Try 1–2 dB and 5–15 ms.

Press **Audition in a row**. If you notice a pattern, raise the ranges. If one take sounds wrong, lower them. The same project always produces the same set, so you can re-export safely.

## 6. Export into your game

Pick your engine at the top, paste your game's audio folder into **Folder**, and press **Export**. Next time, the same dialog replaces those files.

Use **Mono** for anything positioned in 3D and stereo for music, ambience and interface sounds.

### Godot 4

The Godot preset also writes a `.tres` file when you export two or more variations. Drag it onto an `AudioStreamPlayer` as its stream. Every `play()` then picks a different take.

For loops, open the WAV's Import tab and set Loop Mode to **Detect From WAV**.

### Unity

In Unity 2023.2 or newer, create an **Audio Random Container**, add the exported clips, and assign it to an `AudioSource`. In older versions, use a short script:

```csharp
using UnityEngine;

public class RandomSound : MonoBehaviour
{
    [SerializeField] AudioSource source;
    [SerializeField] AudioClip[] clips;
    int last = -1;

    public void Play()
    {
        if (clips.Length == 0) return;
        int i = Random.Range(0, clips.Length);
        if (i == last) i = (i + 1) % clips.Length;
        last = i;
        source.PlayOneShot(clips[i]);
    }
}
```

### Unreal

Import the WAV files, select them all, right-click and create a **Sound Cue** with a Random node. In MetaSounds, use a **Random Get** node on a wave asset array.

### Web

```js
const context = new AudioContext()
const load = url => fetch(url).then(r => r.arrayBuffer()).then(b => context.decodeAudioData(b))
const takes = await Promise.all([1, 2, 3, 4].map(n => load(`audio/chest-open-0${n}.ogg`)))

function playChest() {
  const node = context.createBufferSource()
  node.buffer = takes[Math.floor(Math.random() * takes.length)]
  node.connect(context.destination)
  node.start()
}
```

Older Safari versions cannot decode OGG. Export WAV if you need to support them.

## 7. Loops

For rain, engines or a magic hum, build 5–20 seconds, press **Ctrl + E** and tick **Make it loop seamlessly**. Press **Hear the loop repeat** and listen for a bump. A longer crossfade hides changes in texture. A shorter one keeps rhythm.

## 8. Before you release

Run `fwoomp credits --all > CREDITS.md`, or use **Copy credits** in the export dialog. Replace anything marked as not cleared for commercial games, unless your game is noncommercial and the license allows it.
