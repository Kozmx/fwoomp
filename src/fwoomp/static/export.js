// Export dialog: engine presets, variations, loops, loudness, credits and batch export.
const EXPORT_DEFAULTS = {
  format: 'wav24',
  rate: 48000,
  channels: 2,
  count: 1,
  pitch: 1,
  gain: 1.5,
  timing: 8,
  loop: false,
  crossfade: 0.25,
  trim: true,
  level: 'none',
  target: -1,
  naming: 'snake',
  godot: false,
  credits: true,
}
const ENGINES = {
  godot: { format: 'wav16', naming: 'snake', godot: true },
  unity: { format: 'wav24', naming: 'pascal', godot: false },
  unreal: { format: 'wav16', naming: 'pascal', godot: false },
  web: { format: 'ogg', naming: 'kebab', godot: false },
}
let settings = { freesound: false, export_dest: '' }
async function loadSettings() {
  settings = await send('settings')
}

const exportDialog = el('dialog')
exportDialog.id = 'exportDialog'
exportDialog.innerHTML = `
  <h2>Export</h2>
  <div class="xEngines" role="group" aria-label="Engine preset">
    <button type="button" data-engine="godot">Godot</button><button type="button" data-engine="unity">Unity</button>
    <button type="button" data-engine="unreal">Unreal</button><button type="button" data-engine="web">Web</button>
    <small>Presets set format and naming. Change anything below.</small>
  </div>
  <div class="xGrid">
    <fieldset><legend>Variations</legend>
      <label>How many<input type="number" data-x="count" min="1" max="32" step="1"></label>
      <div class="xVary">
        <label>Pitch ± st<input type="number" data-x="pitch" min="0" max="12" step="0.1"></label>
        <label>Level ± dB<input type="number" data-x="gain" min="0" max="12" step="0.5"></label>
        <label>Timing ± ms<input type="number" data-x="timing" min="0" max="200" step="1"></label>
      </div>
      <small>The first file is your mix. The rest shift pitch as a whole, and level and timing per layer.</small>
      <button type="button" id="xAudition">▶ Audition in a row</button>
    </fieldset>
    <fieldset><legend>Loop</legend>
      <label class="xCheck"><input type="checkbox" data-x="loop">Make it loop seamlessly</label>
      <label class="xLoop">Crossfade · s<input type="number" data-x="crossfade" min="0.005" max="10" step="0.05"></label>
      <small class="xLoop">The ending is folded over the start, so the file gets shorter by the crossfade.</small>
      <label class="xCheck xTrim"><input type="checkbox" data-x="trim">Trim silence at both ends</label>
    </fieldset>
    <fieldset><legend>File</legend>
      <label>Format<select data-x="format"><option value="wav24">WAV 24 bit</option><option value="wav16">WAV 16 bit</option><option value="ogg">OGG</option><option value="flac">FLAC</option></select></label>
      <label>Sample rate<select data-x="rate"><option value="48000">48 kHz</option><option value="44100">44.1 kHz</option><option value="22050">22.05 kHz</option></select></label>
      <label>Channels<select data-x="channels"><option value="2">Stereo</option><option value="1">Mono · for 3D sounds</option></select></label>
      <label>File name<select data-x="naming"><option value="snake">snake_case</option><option value="kebab">kebab-case</option><option value="pascal">PascalCase</option><option value="keep">Project name</option></select></label>
    </fieldset>
    <fieldset><legend>Level</legend>
      <label>Match<select data-x="level"><option value="none">Keep my mix level</option><option value="peak">True peak</option><option value="lufs">Loudness</option></select></label>
      <label class="xTarget"><span></span><input type="number" data-x="target" min="-60" max="0" step="0.5"></label>
      <small>Peaks never go above −1 dBTP unless you ask for a higher peak.</small>
      <label class="xCheck"><input type="checkbox" data-x="credits">Write a credits file</label>
      <label class="xCheck"><input type="checkbox" data-x="godot">Godot AudioStreamRandomizer (.tres)</label>
    </fieldset>
  </div>
  <label class="xWide">What<select id="xScope"></select></label>
  <label class="xWide">Folder<input id="xDest" placeholder="Leave empty for the Exports folder, or paste your game's audio folder path" spellcheck="false"></label>
  <small id="xDestHint">Files with the same name in this folder are replaced.</small>
  <div id="xWarn" class="xWarn" hidden></div>
  <div id="xResult" aria-live="polite"></div>
  <div class="dlgBtns">
    <button type="button" id="xOpen" hidden>Open folder ↗</button><button type="button" id="xCredits">Copy credits</button>
    <span class="gap"></span>
    <button type="button" id="xClose">Close</button><button type="button" id="xGo" class="act">Export</button>
  </div>`
document.body.append(exportDialog)
const xFields = [...exportDialog.querySelectorAll('[data-x]')]

function exportOptions() {
  let o = {}
  for (let f of xFields) {
    let k = f.dataset.x
    o[k] = f.type === 'checkbox' ? f.checked : typeof EXPORT_DEFAULTS[k] === 'number' ? +f.value : f.value
  }
  return o
}
function fillExport(o) {
  for (let f of xFields) {
    let v = o[f.dataset.x]
    if (f.type === 'checkbox') f.checked = v
    else f.value = v
  }
  refreshExport()
}
function refreshExport() {
  let o = exportOptions(),
    show = (cls, on) => exportDialog.querySelectorAll(cls).forEach(n => (n.hidden = !on))
  show('.xVary', o.count > 1)
  show('.xLoop', o.loop)
  show('.xTrim', !o.loop)
  show('.xTarget', o.level !== 'none')
  exportDialog.querySelector('.xTarget span').textContent =
    o.level === 'lufs' ? 'Loudest moment · LUFS' : 'Peak · dBTP'
  $('xAudition').textContent = o.loop ? '▶ Hear the loop repeat' : '▶ Audition in a row'
  $('xDestHint').hidden = !$('xDest').value.trim()
  for (let b of exportDialog.querySelectorAll('[data-engine]'))
    b.classList.toggle(
      'on',
      Object.entries(ENGINES[b.dataset.engine]).every(([k, v]) => o[k] === v),
    )
}
xFields.forEach(
  f =>
    (f.oninput = () => {
      if (f.dataset.x === 'level') {
        let t = xFields.find(x => x.dataset.x === 'target')
        t.value = f.value === 'lufs' ? -18 : -1
      }
      refreshExport()
    }),
)
$('xDest').oninput = refreshExport
exportDialog
  .querySelectorAll('[data-engine]')
  .forEach(b => (b.onclick = () => fillExport({ ...exportOptions(), ...ENGINES[b.dataset.engine] })))

async function openExport() {
  if (!p || exportDialog.open) return
  stop()
  fillExport({ ...EXPORT_DEFAULTS, ...(p.export || {}) })
  $('xDest').value = settings.export_dest
  $('xResult').replaceChildren()
  $('xOpen').hidden = true
  let folder = splitProj(p.name).folder,
    inside = projData.projects.filter(n => folder && n.startsWith(folder + '/')).length,
    scope = $('xScope')
  scope.replaceChildren(new Option('This project · ' + p.name, 'one'))
  if (inside > 1) scope.append(new Option(`Folder ${folder} · ${inside} projects`, 'folder'))
  if (projData.projects.length > 1)
    scope.append(new Option(`Everything · ${projData.projects.length} projects`, 'all'))
  refreshExport()
  exportDialog.showModal()
  let warn = $('xWarn')
  warn.hidden = true
  try {
    let c = await send('credits', p)
    warn.textContent = c.warnings.join('\n')
    warn.hidden = !c.warnings.length
  } catch (e) {
    warn.textContent = e.message
    warn.hidden = false
  }
}
$('xClose').onclick = () => exportDialog.close()
exportDialog.onclose = () => stop()
$('xOpen').onclick = () => send('folder', { last: true })
$('xCredits').onclick = async () => {
  let c = await send('credits', p)
  await navigator.clipboard.writeText(c.text)
  $('xCredits').textContent = '✓ Copied'
  setTimeout(() => ($('xCredits').textContent = 'Copy credits'), 1500)
}

function invalidField() {
  let bad = xFields.find(f => !f.closest('[hidden]') && !f.checkValidity())
  bad?.reportValidity()
  return !!bad
}
let auditionId = 0
$('xAudition').onclick = async () => {
  if (invalidField()) return
  let was = !audio.paused,
    id = ++auditionId
  stop()
  if (was) return
  try {
    let blob = await send('audition', { project: p, options: exportOptions() })
    if (id !== auditionId || !exportDialog.open) return
    URL.revokeObjectURL(url)
    url = URL.createObjectURL(blob)
    audio.src = url
    await audio.play()
  } catch (e) {
    showExportError(e.message)
  }
}
function showExportError(message) {
  $('xResult').append(el('p', 'xWarn', message))
}
function showExported(r) {
  let box = $('xResult')
  for (let f of r.files) {
    let row = el('div', 'xFile')
    row.append(
      el('span', 'name', f.path.split(/[\\/]/).pop()),
      el('small', '', `${formatDuration(f.seconds)} · ${f.peak.toFixed(1)} dBTP · ${f.lufs.toFixed(1)} LUFS`),
    )
    if (f.limited > 0.1) {
      let tag = el('small', 'xLimited', `turned down ${f.limited.toFixed(1)} dB`)
      tag.title =
        'The layers added up past full scale, so the whole mix was lowered. Lower some clips to avoid it.'
      row.append(tag)
    }
    box.append(row)
  }
}
$('xGo').onclick = async () => {
  if (invalidField() || busy || pending) return
  let options = exportOptions(),
    dest = $('xDest').value.trim(),
    go = $('xGo'),
    scope = $('xScope').value,
    folder = splitProj(p.name).folder
  $('xResult').replaceChildren()
  go.disabled = true
  try {
    if (
      JSON.stringify(options) !== JSON.stringify(p.export) &&
      !(await save({ ...p, export: options }, false))
    )
      throw Error($('note').textContent || 'Could not save the export settings.')
    let names = projData.projects.filter(n => scope === 'all' || n.startsWith(folder + '/')),
      done = 0,
      failed = 0
    if (scope === 'one') names = [p.name]
    for (let name of names) {
      go.textContent = names.length > 1 ? `${done + failed + 1} / ${names.length}` : 'Exporting…'
      try {
        // Projects exported before keep the settings saved with them.
        showExported(await send('export', { name, options, dest }))
        done++
      } catch (e) {
        failed++
        showExportError(names.length > 1 ? name + ': ' + e.message : e.message)
        if (names.length === 1) break
      }
    }
    settings.export_dest = dest
    $('xOpen').hidden = !done
    note(`Exported ${done} ${done === 1 ? 'project' : 'projects'}` + (failed ? ` · ${failed} failed` : ''))
    $('xResult').scrollIntoView({ block: 'nearest' })
  } catch (e) {
    showExportError(e.message)
  } finally {
    go.disabled = false
    go.textContent = 'Export'
  }
}
