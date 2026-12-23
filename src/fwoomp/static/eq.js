// Interactive 5-band Parametric EQ + Master EQ + Live FFT Spectrum + A/B Bypass
const EQ_SR = 48000,
  EQ_FMIN = 20,
  EQ_FMAX = 20000,
  EQ_DB = 18
const EQ_COLORS = ['#ff8e72', '#ffd166', '#72efdd', '#82baff', '#d18cff', '#cdf68b', '#f49aba', '#8edef0']
const EQ_TYPE_NAMES = {
  hp: 'HPF',
  ls: 'Low Shelf',
  bell: 'Bell',
  notch: 'Notch',
  hs: 'High Shelf',
  lp: 'LPF',
}
const EQ_TYPE_SHORT = { hp: 'HP', ls: 'LS', bell: 'PK', notch: 'NT', hs: 'HS', lp: 'LP' }
const EQ_TYPE_ORDER = ['hp', 'ls', 'bell', 'notch', 'hs', 'lp']

const EQ_PRESETS = {
  Flat: [
    { type: 'hp', freq: 60, gain: 0, q: 0.71, on: false },
    { type: 'ls', freq: 120, gain: 0, q: 0.71, on: true },
    { type: 'bell', freq: 500, gain: 0, q: 1.2, on: true },
    { type: 'bell', freq: 2800, gain: 0, q: 1.4, on: true },
    { type: 'hs', freq: 8000, gain: 0, q: 0.71, on: true },
  ],
  'Sub Punch': [
    { type: 'hp', freq: 38, gain: 0, q: 0.71, on: true },
    { type: 'bell', freq: 92, gain: 4.2, q: 1.1, on: true },
    { type: 'bell', freq: 340, gain: -3.2, q: 1.5, on: true },
    { type: 'bell', freq: 2400, gain: 1.5, q: 1.2, on: true },
    { type: 'lp', freq: 3200, gain: 0, q: 0.71, on: false },
  ],
  'Clean Air (HPF)': [
    { type: 'hp', freq: 240, gain: 0, q: 0.71, on: true },
    { type: 'ls', freq: 180, gain: -2.0, q: 0.71, on: true },
    { type: 'bell', freq: 650, gain: -1.8, q: 1.4, on: true },
    { type: 'bell', freq: 3800, gain: -1.5, q: 2.2, on: true },
    { type: 'hs', freq: 7500, gain: 3.2, q: 0.71, on: true },
  ],
  'De-Harsh': [
    { type: 'hp', freq: 70, gain: 0, q: 0.71, on: true },
    { type: 'ls', freq: 150, gain: 1.2, q: 0.71, on: true },
    { type: 'bell', freq: 420, gain: -1.5, q: 1.3, on: true },
    { type: 'bell', freq: 3200, gain: -4.8, q: 3.8, on: true },
    { type: 'hs', freq: 9500, gain: 1.8, q: 0.71, on: true },
  ],
  'Warm Gulp / Body': [
    { type: 'hp', freq: 65, gain: 0, q: 0.71, on: true },
    { type: 'bell', freq: 210, gain: 3.0, q: 1.2, on: true },
    { type: 'bell', freq: 580, gain: -2.5, q: 1.6, on: true },
    { type: 'bell', freq: 3600, gain: 2.2, q: 1.5, on: true },
    { type: 'hs', freq: 10000, gain: 1.2, q: 0.71, on: true },
  ],
  'Metallic Shimmer': [
    { type: 'hp', freq: 320, gain: 0, q: 0.71, on: true },
    { type: 'ls', freq: 220, gain: -3.0, q: 0.71, on: true },
    { type: 'bell', freq: 1600, gain: 2.4, q: 1.8, on: true },
    { type: 'bell', freq: 4600, gain: 3.5, q: 2.2, on: true },
    { type: 'hs', freq: 9000, gain: 3.8, q: 0.71, on: true },
  ],
  'Ambience Scoop': [
    { type: 'hp', freq: 45, gain: 0, q: 0.71, on: true },
    { type: 'ls', freq: 110, gain: 2.0, q: 0.71, on: true },
    { type: 'bell', freq: 1100, gain: -3.0, q: 0.85, on: true },
    { type: 'bell', freq: 3200, gain: -2.2, q: 1.6, on: true },
    { type: 'hs', freq: 10500, gain: 1.8, q: 0.71, on: true },
  ],
}

let eqOpen = false
let eqTarget = 'track' // 'track' | 'master'
let eqSelBand = 2
let eqDraft = null // local draft during drag before save
let eqSpecData = null
let eqAnimId = 0

function defaultEq() {
  return { on: true, bands: structuredClone(EQ_PRESETS['Flat']) }
}

function hasActiveEq(eq) {
  if (!eq || !eq.on || !Array.isArray(eq.bands)) return false
  return eq.bands.some(
    b => b.on && (b.type === 'hp' || b.type === 'lp' || b.type === 'notch' || Math.abs(+b.gain || 0) >= 0.05),
  )
}

// Exact RBJ Audio EQ Cookbook coefficients (matches studio.py 1:1)
function eqBiquad(b, fs = EQ_SR) {
  let bt = b.type
  let freq = clamp(+b.freq || 1000, 20, fs * 0.47)
  let q = clamp(+b.q || 0.71, 0.3, 18)
  let gain = clamp(+b.gain || 0, -18, 18)
  if ((bt === 'bell' || bt === 'ls' || bt === 'hs') && Math.abs(gain) < 0.01) return null
  let w0 = (2 * Math.PI * freq) / fs,
    c = Math.cos(w0),
    s = Math.sin(w0),
    alpha = s / (2 * q)
  let b0, b1, b2, a0, a1, a2
  if (bt === 'hp') {
    b0 = (1 + c) / 2
    b1 = -(1 + c)
    b2 = (1 + c) / 2
    a0 = 1 + alpha
    a1 = -2 * c
    a2 = 1 - alpha
  } else if (bt === 'lp') {
    b0 = (1 - c) / 2
    b1 = 1 - c
    b2 = (1 - c) / 2
    a0 = 1 + alpha
    a1 = -2 * c
    a2 = 1 - alpha
  } else if (bt === 'notch') {
    b0 = 1
    b1 = -2 * c
    b2 = 1
    a0 = 1 + alpha
    a1 = -2 * c
    a2 = 1 - alpha
  } else if (bt === 'bell') {
    let A = 10 ** (gain / 40)
    b0 = 1 + alpha * A
    b1 = -2 * c
    b2 = 1 - alpha * A
    a0 = 1 + alpha / A
    a1 = -2 * c
    a2 = 1 - alpha / A
  } else if (bt === 'ls') {
    let A = 10 ** (gain / 40),
      sq = 2 * Math.sqrt(A) * alpha
    b0 = A * (A + 1 - (A - 1) * c + sq)
    b1 = 2 * A * (A - 1 - (A + 1) * c)
    b2 = A * (A + 1 - (A - 1) * c - sq)
    a0 = A + 1 + (A - 1) * c + sq
    a1 = -2 * (A - 1 + (A + 1) * c)
    a2 = A + 1 + (A - 1) * c - sq
  } else if (bt === 'hs') {
    let A = 10 ** (gain / 40),
      sq = 2 * Math.sqrt(A) * alpha
    b0 = A * (A + 1 + (A - 1) * c + sq)
    b1 = -2 * A * (A - 1 + (A + 1) * c)
    b2 = A * (A + 1 + (A - 1) * c - sq)
    a0 = A + 1 - (A - 1) * c + sq
    a1 = 2 * (A - 1 - (A + 1) * c)
    a2 = A + 1 - (A - 1) * c - sq
  } else return null
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0]
}

function eqMagDb(coeff, freq, fs = EQ_SR) {
  if (!coeff) return 0
  let [b0, b1, b2, a1, a2] = coeff
  let w = (2 * Math.PI * freq) / fs
  let cw = Math.cos(w),
    c2w = Math.cos(2 * w)
  let sw = Math.sin(w),
    s2w = Math.sin(2 * w)
  let nr = b0 + b1 * cw + b2 * c2w,
    ni = -(b1 * sw + b2 * s2w)
  let dr = 1 + a1 * cw + a2 * c2w,
    di = -(a1 * sw + a2 * s2w)
  let mag2 = (nr * nr + ni * ni) / Math.max(1e-18, dr * dr + di * di)
  return 10 * Math.log10(Math.max(1e-12, mag2))
}

function currentEqObj() {
  if (eqDraft) return eqDraft
  if (!p) return defaultEq()
  if (eqTarget === 'master') return p.eq ? structuredClone(p.eq) : defaultEq()
  let t = p.tracks[sel]
  return t?.eq ? structuredClone(t.eq) : defaultEq()
}

function commitEq(eqObj) {
  if (!p) return
  let next = structuredClone(p)
  if (eqTarget === 'master') {
    next.eq = eqObj
  } else if (next.tracks[sel]) {
    next.tracks[sel].eq = eqObj
  }
  eqDraft = null
  save(next)
}

function openEq(target = 'track', trackIdx = null) {
  if (trackIdx !== null && p?.tracks[trackIdx]) {
    sel = trackIdx
    selected = new Set([trackIdx])
    highlight()
  }
  eqTarget = target
  eqOpen = true
  $('eqDrawer').hidden = false
  renderEqUI()
  startEqSpectrumLoop()
}

function toggleEqDrawer() {
  eqOpen = !eqOpen
  $('eqDrawer').hidden = !eqOpen
  $('eqToggleBtn')?.classList.toggle('on', eqOpen)
  if (eqOpen) {
    renderEqUI()
    startEqSpectrumLoop()
  }
}

function freqToX(f, w) {
  return (Math.log10(clamp(f, EQ_FMIN, EQ_FMAX) / EQ_FMIN) / Math.log10(EQ_FMAX / EQ_FMIN)) * w
}
function xToFreq(x, w) {
  return EQ_FMIN * (EQ_FMAX / EQ_FMIN) ** clamp(x / Math.max(1, w), 0, 1)
}
function dbToY(d, h) {
  return h * (0.5 - clamp(d, -EQ_DB, EQ_DB) / (2 * EQ_DB))
}
function yToDb(y, h) {
  return clamp((0.5 - y / Math.max(1, h)) * 2 * EQ_DB, -EQ_DB, EQ_DB)
}
function fmtFreq(f) {
  return f >= 1000 ? (f / 1000).toFixed(f >= 10000 ? 1 : 2) + ' kHz' : Math.round(f) + ' Hz'
}

function buildEqDrawer() {
  let d = el('div')
  d.id = 'eqDrawer'
  d.hidden = true
  d.innerHTML = `
    <div id="eqHead">
      <div class="eqTabs">
        <button id="eqTabTrack" class="active">Track EQ</button>
        <button id="eqTabMaster">Master EQ</button>
      </div>
      <span class="eqTitle" id="eqTargetName"></span>
      <button id="eqPwrBtn" class="pwrBtn on" title="Toggle this EQ on/off">ON</button>
      <select id="eqPreset" title="Load EQ preset"></select>
      <button id="eqResetBtn" title="Reset to Flat">Flat</button>
      <div class="gap"></div>
      <button id="eqCloseBtn" title="Close EQ · E">✕</button>
    </div>
    <div id="eqCanvasWrap">
      <canvas id="eqCanvas"></canvas>
      <span id="eqHint">Drag: Freq/Gain · Wheel: Q · Dbl-click: Band On/Off · Right-click: Type</span>
    </div>
    <div id="eqControls">
      <div class="eqBandPills" id="eqBandPills"></div>
      <div class="eqParams" id="eqParams"></div>
    </div>
  `
  $('readout').before(d)

  // Add presets
  let ps = $('eqPreset')
  ps.append(new Option('Preset…', ''))
  for (let name of Object.keys(EQ_PRESETS)) ps.append(new Option(name, name))
  ps.onchange = () => {
    if (!ps.value) return
    let eq = currentEqObj()
    eq.on = true
    eq.bands = structuredClone(EQ_PRESETS[ps.value])
    ps.value = ''
    commitEq(eq)
  }

  $('eqTabTrack').onclick = () => {
    eqTarget = 'track'
    eqDraft = null
    renderEqUI()
  }
  $('eqTabMaster').onclick = () => {
    eqTarget = 'master'
    eqDraft = null
    renderEqUI()
  }
  $('eqPwrBtn').onclick = () => {
    let eq = currentEqObj()
    eq.on = !eq.on
    commitEq(eq)
  }
  $('eqResetBtn').onclick = () => commitEq(defaultEq())
  $('eqCloseBtn').onclick = toggleEqDrawer

  // Wire canvas pointer & wheel interactions
  const cv = $('eqCanvas')
  let dragBand = -1

  function hitNode(mx, my) {
    let eq = currentEqObj(),
      r = cv.getBoundingClientRect(),
      w = r.width,
      h = r.height
    let best = -1,
      bestD = 18
    eq.bands.forEach((b, i) => {
      let x = freqToX(b.freq, w)
      let y = b.type === 'hp' || b.type === 'lp' || b.type === 'notch' ? dbToY(0, h) : dbToY(b.gain, h)
      let dist = Math.hypot(mx - x, my - y)
      if (dist < bestD) {
        bestD = dist
        best = i
      }
    })
    return best
  }

  cv.onpointerdown = e => {
    if (e.button === 2 || !p || busy) return
    let r = cv.getBoundingClientRect(),
      mx = e.clientX - r.left,
      my = e.clientY - r.top
    let hit = hitNode(mx, my)
    if (hit < 0) return
    eqSelBand = hit
    eqDraft = currentEqObj()
    let band = eqDraft.bands[hit]
    if (!band.on) band.on = true
    eqDraft.on = true
    dragBand = hit
    renderEqUI()
    capture(
      e,
      m => {
        let rc = cv.getBoundingClientRect()
        let f = xToFreq(m.clientX - rc.left, rc.width)
        let g = yToDb(m.clientY - rc.top, rc.height)
        band.freq = Math.round(clamp(f, EQ_FMIN, EQ_FMAX) * 10) / 10
        if (band.type === 'bell' || band.type === 'ls' || band.type === 'hs') {
          band.gain = Math.round(clamp(g, -EQ_DB, EQ_DB) * 10) / 10
          if (!m.shiftKey && Math.abs(band.gain) < 0.35) band.gain = 0
        }
        renderEqCanvas()
        renderEqParams()
        $('details').textContent =
          `EQ Band ${hit + 1} (${EQ_TYPE_NAMES[band.type]}) · ${fmtFreq(band.freq)} · ${formatDb(band.gain)} · Q ${band.q.toFixed(2)}`
      },
      last => {
        dragBand = -1
        if (last.type === 'pointercancel') {
          eqDraft = null
          renderEqUI()
          return
        }
        if (eqDraft) commitEq(eqDraft)
      },
    )
  }

  cv.ondblclick = e => {
    if (!p || busy) return
    let r = cv.getBoundingClientRect(),
      hit = hitNode(e.clientX - r.left, e.clientY - r.top)
    if (hit < 0) return
    let eq = currentEqObj()
    eqSelBand = hit
    eq.bands[hit].on = !eq.bands[hit].on
    commitEq(eq)
  }

  cv.oncontextmenu = e => {
    e.preventDefault()
    e.stopPropagation()
    if (!p || busy) return
    let r = cv.getBoundingClientRect(),
      hit = hitNode(e.clientX - r.left, e.clientY - r.top)
    if (hit < 0) return
    let eq = currentEqObj()
    eqSelBand = hit
    let cur = EQ_TYPE_ORDER.indexOf(eq.bands[hit].type)
    eq.bands[hit].type = EQ_TYPE_ORDER[(cur + 1) % EQ_TYPE_ORDER.length]
    eq.bands[hit].on = true
    commitEq(eq)
  }

  cv.onwheel = e => {
    if (!p || busy) return
    e.preventDefault()
    e.stopPropagation()
    let r = cv.getBoundingClientRect(),
      hit = hitNode(e.clientX - r.left, e.clientY - r.top)
    let idx = hit >= 0 ? hit : eqSelBand
    let eq = currentEqObj()
    let b = eq.bands[idx]
    if (!b) return
    eqSelBand = idx
    let factor = e.deltaY < 0 ? (e.shiftKey ? 1.04 : 1.15) : e.shiftKey ? 1 / 1.04 : 1 / 1.15
    b.q = Math.round(clamp(b.q * factor, 0.3, 18) * 100) / 100
    b.on = true
    commitEq(eq)
  }

  new ResizeObserver(() => {
    if (eqOpen) renderEqCanvas()
  }).observe($('eqCanvasWrap'))
}

function renderEqUI() {
  if (!p || !$('eqDrawer')) return
  $('eqToggleBtn')?.classList.toggle('on', eqOpen)
  if (eqTarget === 'track' && !p.tracks[sel]) eqTarget = 'master'
  $('eqTabTrack').classList.toggle('active', eqTarget === 'track')
  $('eqTabMaster').classList.toggle('active', eqTarget === 'master')
  $('eqTabTrack').disabled = !p.tracks.length
  let eq = currentEqObj()
  eqSelBand = clamp(eqSelBand, 0, eq.bands.length - 1)
  $('eqTargetName').textContent = eqTarget === 'master' ? 'Master Output' : p.tracks[sel]?.label || 'Track'
  let pwr = $('eqPwrBtn')
  pwr.classList.toggle('on', !!eq.on)
  pwr.textContent = eq.on ? 'ON' : 'OFF'

  // Band pills
  let pills = $('eqBandPills')
  pills.replaceChildren()
  eq.bands.forEach((b, i) => {
    let btn = el('button', 'eqBandPill' + (b.on ? ' enabled' : '') + (i === eqSelBand ? ' active' : ''))
    btn.style.setProperty('--bc', EQ_COLORS[i % EQ_COLORS.length])
    let dot = el('span', 'dot')
    dot.title = 'Click to toggle band on/off'
    dot.onclick = e => {
      e.stopPropagation()
      let cur = currentEqObj()
      cur.bands[i].on = !cur.bands[i].on
      commitEq(cur)
    }
    btn.append(dot, document.createTextNode(`${i + 1} ${EQ_TYPE_SHORT[b.type] || b.type}`))
    btn.onclick = () => {
      eqSelBand = i
      renderEqUI()
    }
    pills.append(btn)
  })

  renderEqParams()
  renderEqCanvas()
}

function renderEqParams() {
  let box = $('eqParams')
  if (!box) return
  box.replaceChildren()
  let eq = currentEqObj(),
    b = eq.bands[eqSelBand]
  if (!b) return

  let onBtn = button(
    b.on ? 'Band ON' : 'Band OFF',
    () => {
      let cur = currentEqObj()
      cur.bands[eqSelBand].on = !cur.bands[eqSelBand].on
      commitEq(cur)
    },
    b.on ? 'on' : '',
  )
  onBtn.style.padding = '3px 7px'
  onBtn.style.fontSize = '11px'

  let typeSel = el('select')
  for (let k of EQ_TYPE_ORDER) typeSel.append(new Option(EQ_TYPE_NAMES[k], k))
  typeSel.value = b.type
  typeSel.onchange = () => {
    let cur = currentEqObj()
    cur.bands[eqSelBand].type = typeSel.value
    cur.bands[eqSelBand].on = true
    commitEq(cur)
  }

  let fLbl = el('label', '', 'Hz'),
    fIn = el('input')
  Object.assign(fIn, { type: 'number', min: 20, max: 20000, step: 1, value: Math.round(b.freq) })
  fIn.onchange = () => {
    let cur = currentEqObj()
    cur.bands[eqSelBand].freq = clamp(+fIn.value || 100, 20, 20000)
    cur.bands[eqSelBand].on = true
    commitEq(cur)
  }
  fLbl.append(fIn)

  let hasGain = b.type === 'bell' || b.type === 'ls' || b.type === 'hs'
  let gLbl = el('label', '', 'dB'),
    gIn = el('input')
  Object.assign(gIn, {
    type: 'number',
    min: -18,
    max: 18,
    step: 0.1,
    value: Number(b.gain.toFixed(1)),
    disabled: !hasGain,
  })
  gIn.onchange = () => {
    let cur = currentEqObj()
    cur.bands[eqSelBand].gain = clamp(+gIn.value || 0, -18, 18)
    cur.bands[eqSelBand].on = true
    commitEq(cur)
  }
  gLbl.append(gIn)

  let qLbl = el('label', '', 'Q'),
    qIn = el('input')
  Object.assign(qIn, { type: 'number', min: 0.3, max: 18, step: 0.05, value: Number(b.q.toFixed(2)) })
  qIn.onchange = () => {
    let cur = currentEqObj()
    cur.bands[eqSelBand].q = clamp(+qIn.value || 0.71, 0.3, 18)
    cur.bands[eqSelBand].on = true
    commitEq(cur)
  }
  qLbl.append(qIn)

  box.append(onBtn, typeSel, fLbl, gLbl, qLbl)
}

function renderEqCanvas() {
  let cv = $('eqCanvas')
  if (!cv || !eqOpen) return
  let dpr = Math.min(window.devicePixelRatio || 1, 2)
  let w = cv.clientWidth,
    h = cv.clientHeight
  if (!w || !h) return
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr)
    cv.height = Math.round(h * dpr)
  }
  let g = cv.getContext('2d')
  g.setTransform(dpr, 0, 0, dpr, 0, 0)
  g.clearRect(0, 0, w, h)

  // Grid: frequencies
  const fGrid = [30, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 16000]
  g.font = '10px ui-monospace, Consolas, monospace'
  for (let f of fGrid) {
    let x = Math.round(freqToX(f, w)) + 0.5
    g.strokeStyle = f === 100 || f === 1000 || f === 10000 ? '#2b323e' : '#1d222b'
    g.lineWidth = 1
    g.beginPath()
    g.moveTo(x, 0)
    g.lineTo(x, h)
    g.stroke()
    g.fillStyle = '#6c7789'
    g.fillText(f >= 1000 ? f / 1000 + 'k' : String(f), x + 3, h - 5)
  }
  // Grid: dB
  for (let d of [-12, -6, 0, 6, 12]) {
    let y = Math.round(dbToY(d, h)) + 0.5
    g.strokeStyle = d === 0 ? '#3a4250' : '#1e232c'
    g.lineWidth = d === 0 ? 1.2 : 1
    g.beginPath()
    g.moveTo(0, y)
    g.lineTo(w, y)
    g.stroke()
    if (d !== 0) {
      g.fillStyle = '#5e687a'
      g.fillText((d > 0 ? '+' : '') + d, 4, y - 3)
    }
  }

  // Live FFT spectrum analyzer behind EQ curves when playing!
  if (playing && analyser && context) {
    if (!eqSpecData || eqSpecData.length !== analyser.frequencyBinCount) {
      eqSpecData = new Float32Array(analyser.frequencyBinCount)
    }
    analyser.getFloatFrequencyData(eqSpecData)
    let nyq = context.sampleRate / 2
    g.beginPath()
    let started = false
    for (let px = 0; px <= w; px += 2) {
      let f = xToFreq(px, w)
      let bin = Math.round((f / nyq) * (eqSpecData.length - 1))
      let dbVal = clamp(eqSpecData[clamp(bin, 0, eqSpecData.length - 1)] || -100, -90, 0)
      let norm = (dbVal + 90) / 90
      let py = h - norm * h * 0.92
      if (!started) {
        g.moveTo(px, h)
        g.lineTo(px, py)
        started = true
      } else g.lineTo(px, py)
    }
    g.lineTo(w, h)
    g.closePath()
    g.fillStyle = 'rgba(205,246,139,0.12)'
    g.fill()
    g.strokeStyle = 'rgba(205,246,139,0.35)'
    g.lineWidth = 1
    g.stroke()
  }

  let eq = currentEqObj()
  let active = !!eq.on
  let coeffs = eq.bands.map(b => (b.on ? eqBiquad(b) : null))

  // Draw selected band tinted fill
  let sb = eq.bands[eqSelBand],
    sc = coeffs[eqSelBand]
  if (sb && sc) {
    let col = EQ_COLORS[eqSelBand % EQ_COLORS.length]
    g.beginPath()
    let y0 = dbToY(0, h)
    g.moveTo(0, y0)
    for (let px = 0; px <= w; px += 2) {
      let dbv = eqMagDb(sc, xToFreq(px, w))
      g.lineTo(px, dbToY(dbv, h))
    }
    g.lineTo(w, y0)
    g.closePath()
    g.fillStyle = col + '26'
    g.fill()
    g.strokeStyle = col + '99'
    g.lineWidth = 1.2
    g.stroke()
  }

  // Draw composite EQ curve
  g.beginPath()
  for (let px = 0; px <= w; px += 2) {
    let f = xToFreq(px, w),
      tot = 0
    for (let c of coeffs) if (c) tot += eqMagDb(c, f)
    let py = dbToY(tot, h)
    if (px === 0) g.moveTo(px, py)
    else g.lineTo(px, py)
  }
  g.strokeStyle = active ? '#cdf68b' : '#7a8494'
  g.lineWidth = active ? 2.2 : 1.5
  if (!active) g.setLineDash([5, 4])
  g.stroke()
  g.setLineDash([])

  // Draw band nodes
  eq.bands.forEach((b, i) => {
    let x = freqToX(b.freq, w)
    let y = b.type === 'hp' || b.type === 'lp' || b.type === 'notch' ? dbToY(0, h) : dbToY(b.gain, h)
    let col = EQ_COLORS[i % EQ_COLORS.length]
    let isSel = i === eqSelBand
    g.beginPath()
    g.arc(x, y, isSel ? 8.5 : 6.5, 0, Math.PI * 2)
    g.fillStyle = b.on ? (isSel ? col : '#181c24') : '#14171d'
    g.fill()
    g.lineWidth = isSel ? 2.2 : 1.8
    g.strokeStyle = b.on ? col : '#586272'
    g.stroke()
    g.fillStyle = b.on && isSel ? '#111419' : b.on ? col : '#768091'
    g.font = 'bold 9px ui-monospace, Consolas, monospace'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(String(i + 1), x, y + 0.5)
    g.textAlign = 'left'
    g.textBaseline = 'alphabetic'
  })
}

function startEqSpectrumLoop() {
  cancelAnimationFrame(eqAnimId)
  function loop() {
    if (!eqOpen) return
    if (playing) renderEqCanvas()
    eqAnimId = requestAnimationFrame(loop)
  }
  eqAnimId = requestAnimationFrame(loop)
}

buildEqDrawer()
