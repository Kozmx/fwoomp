const view = $('viewport'),
  sheet = $('sheet'),
  colors = ['#83debf', '#c1a1ff', '#ffc07c', '#82baff', '#f49aba', '#d1e78b', '#8edef0', '#f9a282']
let position = 0,
  range = null,
  scale = 0,
  autoFit = true,
  selected = new Set(),
  redoStack = [],
  clipboard = [],
  lanes = [],
  looped = false,
  renderFrame,
  gridStep = 0.01
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)),
  round = v => Math.round(v * 1e6) / 1e6
const fadeShape = (p, c) => (p <= 0 ? 0 : p >= 1 ? 1 : Math.abs(c) > 1e-4 ? p ** (4 ** -c) : p)
const clipEnv = (t, u, dur) => {
  let e = 1
  if (t.attack > 0 && u < t.attack) e *= fadeShape(u / t.attack, t.attackCurve ?? 0.35)
  if (t.fade > 0 && dur - u < t.fade) e *= fadeShape((dur - u) / t.fade, t.fadeCurve ?? -0.35)
  return clamp(e, 0, 1)
}
const curveDesc = c =>
  Math.abs(c) < 0.03 ? 'Linear' : (c > 0 ? 'Logarithmic +' : 'Exponential ') + c.toFixed(2)
const head = () => $('layers').offsetWidth,
  width = () => Math.max(100, view.clientWidth - head())
const rate = t => 2 ** (t.pitch / 12),
  span = t => Math.min(t.length || 120, Math.max(0, (db[t.src] || 0) - t.trim)),
  end = t => t.start + span(t) / rate(t)
const timeText = v =>
  String(Math.floor(Math.round(v * 1000) / 60000)).padStart(2, '0') +
  ':' +
  ((Math.round(v * 1000) % 60000) / 1000).toFixed(3).padStart(6, '0')
function resetView() {
  position = 0
  range = null
  selected.clear()
  sel = 0
  autoFit = true
  view.scrollLeft = 0
  view.scrollTop = 0
}
async function save(next, remember = true) {
  if (busy || pending) {
    note('Operation in progress.')
    return false
  }
  busy = true
  stop()
  $('status').textContent = 'Saving…'
  try {
    let old = p
    p = await send('state', { ...next, rev: p.rev })
    if (remember) {
      historyStack.push(old)
      if (historyStack.length > 80) historyStack.shift()
      redoStack = []
    }
    if (old.name !== p.name || next.open) {
      resetView()
      historyStack = []
      redoStack = []
      await projectList()
    }
    note('')
    return true
  } catch (e) {
    note(e.message)
    p = await send('state')
    await projectList()
    return false
  } finally {
    busy = false
    draw()
  }
}
async function undo(redo = false) {
  let from = redo ? redoStack : historyStack,
    to = redo ? historyStack : redoStack
  if (busy || pending || !from.length) return
  let old = p
  selected.clear()
  if (await save(from.at(-1), false)) {
    from.pop()
    to.push(old)
    buttons()
  }
}
function buttons() {
  $('back').disabled = !historyStack.length
  $('forward').disabled = !redoStack.length
  let t = p?.tracks[sel]
  $('split').disabled = !t || position <= t.start + 0.0001 || position >= end(t) - 0.0001
}
const formatDb = v => (Math.abs(v) < 0.005 ? '0 dB' : (v > 0 ? '+' : '') + Number(v.toFixed(2)) + ' dB')
function makeKnob({ value = 0, min = -60, max = 12, color = '', cls = '', title = '', onInput, onCommit }) {
  const NS = 'http://www.w3.org/2000/svg',
    svgEl = (tag, attrs = {}) => {
      let n = document.createElementNS(NS, tag)
      for (let [k, v] of Object.entries(attrs)) n.setAttribute(k, v)
      return n
    }
  const pt = (deg, r = 10.5) => {
    let a = (deg * Math.PI) / 180
    return [14 + r * Math.sin(a), 14 - r * Math.cos(a)]
  }
  const arcPath = (a0, a1, r = 10.5) => {
    if (Math.abs(a1 - a0) < 0.5) return ''
    let [x0, y0] = pt(a0, r),
      [x1, y1] = pt(a1, r),
      lg = Math.abs(a1 - a0) > 180 ? 1 : 0
    return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${lg} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`
  }
  let wrap = el('span', 'vknob' + (cls ? ' ' + cls : '')),
    svg = svgEl('svg', { viewBox: '0 0 28 28' })
  if (color) wrap.style.setProperty('--kc', color)
  wrap.title = title || 'Drag up/down · Scroll · Double-click to reset 0 dB'
  let bg = svgEl('circle', { class: 'k-bg', cx: 14, cy: 14, r: 8.4 })
  let track = svgEl('path', { class: 'k-track', d: arcPath(-135, 135) })
  let arc = svgEl('path', { class: 'k-arc' })
  let [zx, zy] = pt(-135 + ((0 - min) / (max - min)) * 270, 12.5)
  let zero = svgEl('circle', { class: 'k-zero', cx: zx.toFixed(2), cy: zy.toFixed(2), r: 1.25 })
  let needle = svgEl('line', { class: 'k-needle', x1: 14, y1: 14, x2: 14, y2: 7 })
  svg.append(track, arc, zero, bg, needle)
  wrap.append(svg)
  let cur = clamp(+value || 0, min, max)
  function set(v) {
    cur = clamp(+v || 0, min, max)
    let ang = -135 + ((cur - min) / (max - min)) * 270
    arc.setAttribute('d', arcPath(-135, ang))
    let [nx, ny] = pt(ang, 7.1)
    needle.setAttribute('x2', nx.toFixed(2))
    needle.setAttribute('y2', ny.toFixed(2))
  }
  set(cur)
  wrap.onclick = e => e.stopPropagation()
  wrap.ondblclick = e => {
    e.stopPropagation()
    if (busy || pending) return
    let prev = cur
    set(0)
    onInput?.(0, prev)
    onCommit?.(0, prev)
  }
  wrap.onwheel = e => {
    e.preventDefault()
    e.stopPropagation()
    if (busy || pending) return
    let prev = cur,
      step = e.shiftKey ? 0.2 : 1,
      v = clamp(Math.round((cur - Math.sign(e.deltaY) * step) * 100) / 100, min, max)
    set(v)
    onInput?.(v, prev)
    onCommit?.(v, prev)
  }
  wrap.onpointerdown = e => {
    if (e.button || busy || pending) return
    let startY = e.clientY,
      startVal = cur,
      moved = false
    wrap.classList.add('dragging')
    capture(
      e,
      m => {
        let dy = startY - m.clientY
        if (!moved && Math.abs(dy) < 2) return
        moved = true
        let sens = m.shiftKey ? 0.08 : 0.32
        let v = clamp(Math.round((startVal + dy * sens) * 20) / 20, min, max)
        if (!m.shiftKey && Math.abs(v) < 0.25) v = 0
        set(v)
        onInput?.(v, startVal)
      },
      last => {
        wrap.classList.remove('dragging')
        if (last.type === 'pointercancel') {
          set(startVal)
          onInput?.(startVal, startVal)
          return
        }
        if (moved && cur !== startVal) onCommit?.(cur, startVal)
      },
    )
  }
  wrap.set = set
  wrap.get = () => cur
  return wrap
}
function draw() {
  if (typeof closeMenu === 'function') closeMenu()
  sel = clamp(sel, 0, Math.max(0, p.tracks.length - 1))
  selected = new Set([...selected].filter(i => p.tracks[i]))
  if (!selected.has(sel)) selected = new Set(p.tracks.length ? [sel] : [])
  $('status').textContent = '● Connected · v' + p.rev
  duration = Math.max(0.1, ...p.tracks.map(t => end(t) + (t.echo ? 0.465 : 0)))
  $('total').textContent = '/ ' + timeText(duration)
  let groups = new Map()
  p.tracks.forEach((t, i) => {
    let id = t.lane || 'auto-' + i
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push(i)
  })
  lanes = [...groups.values()]
  let masterVal = +(p.master || 0),
    layers = $('layers')
  layers.replaceChildren()
  let meta = el('span', 'meta', lanes.length + ' tracks · ' + p.tracks.length + ' clips')
  let mrow = el('div', 'masterRow'),
    mlbl = el('span', 'mlabel', 'Total'),
    mdb = el('small', 'masterDb', formatDb(masterVal))
  mdb.title = 'Total volume · Scroll or drag knob · Double-click to reset 0 dB'
  let mknob = makeKnob({
    value: masterVal,
    color: 'var(--lime)',
    cls: 'master',
    title: 'Total volume · Drag up/down · Scroll · Double-click 0 dB',
    onInput: v => {
      mdb.textContent = formatDb(v)
      $('details').textContent = 'Total volume  ' + formatDb(v)
      if (masterGain && context) {
        let delta = v - bufferMaster
        masterGain.gain.setTargetAtTime(v <= -60 ? 0 : 10 ** (delta / 20), context.currentTime, 0.015)
      }
    },
    onCommit: v => {
      save({ ...p, master: round(v) })
    },
  })
  mdb.onwheel = e => mknob.onwheel(e)
  mdb.ondblclick = e => mknob.ondblclick(e)
  let meqBtn = button(
    'EQ',
    () => openEq('master'),
    typeof hasActiveEq === 'function' && hasActiveEq(p.eq) ? 'active' : '',
  )
  meqBtn.id = 'eqMasterBtn'
  meqBtn.title = 'Master Parametric EQ'
  mrow.append(mlbl, mknob, meqBtn, mdb)
  layers.append(meta, mrow)
  let root = $('lanes')
  root.replaceChildren()
  lanes.forEach((ids, row) => {
    let t = p.tracks[ids[0]],
      lane = el('div', 'lane'),
      strip = el('div', 'strip'),
      bed = el('div', 'bed'),
      tools = el('div', 'tools')
    lane.style.setProperty('--c', colors[row % colors.length])
    let name = el('div', 'name', t.label)
    name.title = t.label
    strip.append(name, tools)
    for (let key of ['mute', 'solo']) {
      let active = ids.every(i => p.tracks[i][key]),
        b = button(key === 'mute' ? 'M' : 'S', () => toggleRow(ids, key), active ? 'on' : '')
      b.title = key === 'mute' ? 'Mute track' : 'Solo track'
      tools.append(b)
    }
    let curIdx = () => (ids.includes(sel) ? sel : ids[0])
    let eqOn = typeof hasActiveEq === 'function' && ids.some(i => hasActiveEq(p.tracks[i].eq))
    let eqBtn = button('EQ', () => openEq('track', curIdx()), 'eqBadge' + (eqOn ? ' active' : ''))
    eqBtn.title = 'Track Parametric EQ'
    tools.append(eqBtn)
    let gain = el('small', '', formatDb(p.tracks[curIdx()].db))
    gain.title = 'Track volume · Drag knob or scroll · Double-click 0 dB'
    let origDbs = null
    let knob = makeKnob({
      value: p.tracks[curIdx()].db,
      title: 'Track volume · Drag up/down · Scroll · Double-click 0 dB',
      onInput: (v, startVal) => {
        if (!origDbs) origDbs = Object.fromEntries(ids.map(i => [i, p.tracks[i].db]))
        let delta = v - startVal
        gain.textContent = formatDb(v)
        $('details').textContent = p.tracks[curIdx()].label + '  ' + formatDb(v)
        for (let i of ids) {
          let clipEl = document.querySelector('.clip[data-id="' + i + '"]')
          if (clipEl) place(clipEl, { ...p.tracks[i], db: clamp(round(origDbs[i] + delta), -60, 12) })
        }
      },
      onCommit: (v, startVal) => {
        let base = origDbs || Object.fromEntries(ids.map(i => [i, p.tracks[i].db]))
        origDbs = null
        let delta = v - startVal,
          next = structuredClone(p)
        for (let i of ids) next.tracks[i].db = clamp(round(base[i] + delta), -60, 12)
        save(next)
      },
    })
    gain.onwheel = e => knob.onwheel(e)
    gain.ondblclick = e => knob.ondblclick(e)
    lane._setKnob = v => {
      knob.set(v)
      gain.textContent = formatDb(v)
    }
    tools.append(knob, gain)
    strip.onclick = e => {
      sel = ids[0]
      selected = new Set(e.ctrlKey ? [...selected, ...ids] : ids)
      highlight()
    }
    bed.onpointerdown = scrub
    for (let i of ids) {
      let c = el('div', 'clip'),
        t = p.tracks[i]
      c.dataset.id = i
      c.title = t.label + ' · ' + timeText(t.start) + ' – ' + timeText(end(t))
      let lost = !(t.src in db)
      if (lost) {
        c.classList.add('missing')
        c.title = 'Missing from the library: ' + t.src
      }
      c.append(el('div', 'caption', (lost ? '⚠ Missing · ' : '') + t.label), el('canvas'))
      for (let [k, cls, txt] of [
        ['in', 'grip', 'Trim start'],
        ['out', 'grip', 'Trim end'],
        ['attack', 'knob', 'Fade in'],
        ['fade', 'knob', 'Fade out'],
        ['attackCurve', 'curveHandle', 'Fade in curve · Drag up/down · Scroll · Dbl-click Linear'],
        ['fadeCurve', 'curveHandle', 'Fade out curve · Drag up/down · Scroll · Dbl-click Linear'],
      ]) {
        let h = el('span', cls + ' ' + k)
        h.dataset.mode = k
        h.title = txt
        if (cls === 'curveHandle') {
          h.ondblclick = ev => {
            ev.stopPropagation()
            if (busy || pending) return
            let cur = +(p.tracks[i][k] ?? (k === 'fadeCurve' ? -0.35 : 0.35))
            let def = k === 'fadeCurve' ? -0.35 : 0.35
            change(i, k, Math.abs(cur) < 0.04 ? def : 0)
          }
          h.onwheel = ev => {
            ev.preventDefault()
            ev.stopPropagation()
            if (busy || pending) return
            let cur = +(p.tracks[i][k] ?? (k === 'fadeCurve' ? -0.35 : 0.35))
            let step = ev.shiftKey ? 0.03 : 0.1
            change(i, k, round(clamp(cur - Math.sign(ev.deltaY) * step, -1, 1)))
          }
        }
        c.append(h)
      }
      c.onpointerdown = e => editPointer(e, i, c)
      c.ondblclick = () => {
        autoFit = false
        scale = Math.min(50000, (width() * 0.85) / Math.max(0.001, end(t) - t.start))
        paint()
        view.scrollLeft = t.start * scale - width() * 0.06
        paint()
      }
      bed.append(c)
    }
    lane.append(strip, bed)
    root.append(lane)
  })
  if (!p.tracks.length) root.append(el('p', '', '　Click ＋ in the library to add a sound.'))
  if (typeof updateProjButton === 'function') updateProjButton()
  highlight()
  paint()
}
function toggleRow(ids, k) {
  let next = structuredClone(p),
    active = ids.every(i => next.tracks[i][k])
  ids.forEach(i => (next.tracks[i][k] = !active))
  save(next)
}
function highlight() {
  document.querySelectorAll('.clip').forEach(c => {
    let i = +c.dataset.id,
      t = p.tracks[i]
    c.classList.toggle('chosen', selected.has(i))
    c.style.opacity = t.mute || (!t.solo && p.tracks.some(x => x.solo)) ? 0.43 : 1
  })
  document.querySelectorAll('.lane').forEach((l, j) => {
    l.classList.toggle('sel', lanes[j].includes(sel))
    let v = p.tracks[lanes[j].includes(sel) ? sel : lanes[j][0]].db
    if (l._setKnob) l._setKnob(v)
    else l.querySelector('small').textContent = formatDb(v)
  })
  props()
  buttons()
  readout()
  if (typeof renderEqUI === 'function' && eqOpen) renderEqUI()
}
function reveal() {
  document.querySelector('.clip.chosen')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
function readout() {
  let t = p?.tracks[sel]
  $('details').textContent = range
    ? 'Selection  ' + range.map(timeText).join(' — ') + '  ·  ' + (range[1] - range[0]).toFixed(3) + ' s'
    : selected.size > 1
      ? selected.size + ' clips selected'
      : t
        ? 'In ' +
          t.start.toFixed(3) +
          '   Out ' +
          end(t).toFixed(3) +
          '   Duration ' +
          (end(t) - t.start).toFixed(3) +
          ' s'
        : ''
}
function marker() {
  overviewPaint()
  $('clock').textContent = timeText(position)
  let x = position * scale
  $('cursor').style.left = head() + x + 'px'
  $('cursor').hidden = x < view.scrollLeft - 0.01
  $('extract').hidden = !range
  $('range').hidden = !range
  if (range) {
    $('range').style.left = head() + range[0] * scale + 'px'
    $('range').style.width = (range[1] - range[0]) * scale + 'px'
  }
  buttons()
}
function niceStep(v) {
  let n = 10 ** Math.floor(Math.log10(v))
  return [1, 2, 5, 10].find(f => f * n >= v) * n
}
function paint() {
  if (!p) return
  if (autoFit) scale = (width() * 0.94) / duration
  let major = niceStep(75 / scale)
  gridStep = +$('grid').value || major / 5
  let total = Math.max(width(), Math.ceil(duration * scale + (autoFit ? 0 : width() * 0.3)))
  sheet.style.width = head() + total + 'px'
  let left = view.scrollLeft,
    w = width(),
    ticks = $('ticks')
  ticks.style.left = head() + left + 'px'
  ticks.width = w
  ticks.height = 47
  let ctx = ticks.getContext('2d')
  ctx.font = '11px ui-monospace, Consolas, monospace'
  for (let j = Math.floor(left / scale / major) * 5; ((j * major) / 5) * scale <= left + w; j++) {
    let x = Math.round(((j * major) / 5) * scale - left)
    ctx.fillStyle = j % 5 ? '#414952' : '#abb6c4'
    ctx.fillRect(x, j % 5 ? 39 : 31, 1, 16)
    if (!(j % 5))
      ctx.fillText(((j * major) / 5).toFixed(clamp(Math.ceil(-Math.log10(major)), 0, 4)) + 's', x + 4, 24)
  }
  $('resolution').textContent = (gridStep * 1000).toFixed(gridStep < 0.001 ? 1 : 0) + ' ms'
  document
    .querySelectorAll('.bed')
    .forEach(b => (b.style.backgroundSize = (gridStep * scale >= 6 ? gridStep : major) * scale + 'px 100%'))
  document.querySelectorAll('.clip').forEach(c => place(c, p.tracks[+c.dataset.id]))
  marker()
}
const peaks = new Map()
function place(c, t) {
  let x = t.start * scale,
    w = Math.max(1, (end(t) - t.start) * scale)
  c.classList.toggle('tiny', w < 25)
  c.style.left = x + 'px'
  c.style.width = w + 'px'
  for (let k of ['attack', 'fade'])
    c.querySelector('.' + k).style[k === 'attack' ? 'left' : 'right'] =
      clamp(t[k] * scale - 4, 0, Math.max(0, w - 10)) + 'px'
  let dur = w / scale
  for (let [fk, ck, isIn] of [
    ['attack', 'attackCurve', true],
    ['fade', 'fadeCurve', false],
  ]) {
    let ch = c.querySelector('.' + ck)
    if (!ch) continue
    let fpx = Math.min(t[fk] * scale, w)
    if (fpx < 14 || w < 25) {
      ch.hidden = true
      continue
    }
    ch.hidden = false
    let crv = t[ck] ?? (isIn ? 0.35 : -0.35)
    let midEnv = fadeShape(0.5, crv)
    let yPct = 98 - midEnv * 95
    ch.style.top = `calc(16px + (100% - 16px) * ${(yPct / 100).toFixed(4)})`
    if (isIn) {
      ch.style.left = clamp(fpx * 0.5, 6, w - 6) + 'px'
      ch.style.right = 'auto'
    } else {
      ch.style.right = clamp(fpx * 0.5, 6, w - 6) + 'px'
      ch.style.left = 'auto'
    }
  }
  let offset = Math.max(0, Math.floor(view.scrollLeft - x)),
    n = Math.ceil(Math.min(w - offset, width() + view.scrollLeft - x - offset))
  let canvas = c.querySelector('canvas')
  if (n <= 0) {
    canvas.hidden = true
    return
  }
  canvas.hidden = false
  canvas.style.left = offset + 'px'
  canvas.style.width = n + 'px'
  let sourceFrom = t.trim + ((t.reverse ? Math.max(0, w - offset - n) : offset) / scale) * rate(t),
    sourceSpan = Math.min(span(t), (n / scale) * rate(t))
  let key =
    'peaks?' +
    new URLSearchParams({
      src: t.src,
      from: sourceFrom.toFixed(6),
      span: sourceSpan.toFixed(6),
      size: Math.min(n, 4096),
    })
  let token = (canvas.token = Symbol())
  function plot(a) {
    if (canvas.token !== token || !c.isConnected) return
    canvas.width = n
    canvas.height = 100
    let g = canvas.getContext('2d'),
      gain = 10 ** (t.db / 20),
      dur = w / scale
    g.fillStyle = getComputedStyle(c).color
    g.globalAlpha = 0.5
    g.fillRect(0, 50, n, 1)
    g.globalAlpha = 1
    const env = u => clipEnv(t, u, dur)
    for (let j = 0; j < n; j++) {
      let i = Math.floor((j / n) * a.length),
        amp = a[t.reverse ? a.length - 1 - i : i]
      let h = Math.min(49, amp * Math.sqrt(gain) * env((j + offset) / scale) * 80)
      g.fillRect(j, 50 - h, 1, h * 2)
    }
    // Subtle shaded fade area above the curved envelope
    g.fillStyle = 'rgba(8,10,14,0.34)'
    g.beginPath()
    g.moveTo(0, 0)
    for (let j = 0; j < n; j++) g.lineTo(j, 98 - env((j + offset) / scale) * 95)
    g.lineTo(n - 1, 0)
    g.closePath()
    g.fill()
    g.strokeStyle = '#ffffffcc'
    g.lineWidth = 1.6
    g.beginPath()
    for (let j = 0; j < n; j++) {
      let y = 98 - env((j + offset) / scale) * 95
      if (j === 0) g.moveTo(j, y)
      else g.lineTo(j, y)
    }
    g.stroke()
  }
  clearTimeout(canvas.timer)
  if (peaks.has(key)) {
    plot(peaks.get(key))
    return
  }
  canvas.timer = setTimeout(
    async () => {
      if (!c.isConnected) return
      try {
        let data = await send(key)
        if (peaks.size > 256) peaks.delete(peaks.keys().next().value)
        peaks.set(key, data)
        plot(data)
      } catch {
        if (c.isConnected) note('Unable to read waveform.')
      }
    },
    drag ? 65 : 20,
  )
}
function fit() {
  autoFit = true
  view.scrollLeft = 0
  paint()
}
function zoom(f, anchor = clamp(position * scale - view.scrollLeft, 0, width())) {
  let t = (anchor + view.scrollLeft) / scale
  autoFit = false
  scale = clamp(scale * f, (width() * 0.5) / duration, 50000)
  paint()
  view.scrollLeft = t * scale - anchor
  paint()
}
function resizeLanes() {
  $('editor').style.setProperty('--row', $('height').value + 'px')
  paint()
}
view.onwheel = e => {
  if (e.ctrlKey || e.metaKey) {
    e.preventDefault()
    zoom(e.deltaY < 0 ? 1.3 : 1 / 1.3, Math.max(0, e.clientX - view.getBoundingClientRect().left - head()))
  } else if (e.shiftKey) {
    e.preventDefault()
    view.scrollLeft += e.deltaY || e.deltaX
  }
}
view.onscroll = () => {
  cancelAnimationFrame(renderFrame)
  renderFrame = requestAnimationFrame(paint)
}
new ResizeObserver(() => paint()).observe(view)

function snap(v, e, edges = false) {
  if (e.altKey || !$('snap').classList.contains('on')) return v
  let target = Math.round(v / gridStep) * gridStep
  if (edges) {
    let dist = 6 / scale
    p.tracks.forEach((t, i) => {
      if (!selected.has(i))
        for (let edge of [t.start, end(t)])
          if (Math.abs(edge - v) < dist) {
            target = edge
            dist = Math.abs(edge - v)
          }
    })
  }
  return round(target)
}
function at(e) {
  return clamp(
    (e.clientX - view.getBoundingClientRect().left - head() + view.scrollLeft) / scale,
    0,
    duration,
  )
}
function capture(e, move, finish) {
  e.preventDefault()
  e.stopPropagation()
  drag = true
  let node = e.currentTarget
  node.setPointerCapture(e.pointerId)
  node.onpointermove = move
  node.onpointerup = node.onpointercancel = last => {
    node.onpointermove = node.onpointerup = node.onpointercancel = null
    drag = false
    finish(last)
  }
}
async function extractRange() {
  if (!range) return
  try {
    let options = { ...(p.export || {}), count: 1, loop: false },
      r = await send('export', { project: p, options, region: range })
    note('Saved ' + r.files[0].path)
  } catch (e) {
    note(e.message)
  }
}
function goTime() {
  let v = prompt('Position in seconds', position.toFixed(3))
  if (v !== null && Number.isFinite(+v.replace(',', '.'))) {
    range = null
    seek(+v.replace(',', '.'))
    view.scrollLeft = Math.max(0, position * scale - width() / 2)
  }
}
function dropTime(e) {
  return clamp(
    snap(Math.max(0, (e.clientX - view.getBoundingClientRect().left - head() + view.scrollLeft) / scale), e),
    0,
    120,
  )
}
view.ondragover = e => {
  if (!e.dataTransfer.types.includes('application/x-fwoomp')) return
  e.preventDefault()
  e.dataTransfer.dropEffect = 'copy'
  $('cursor').hidden = false
  $('cursor').style.left = head() + dropTime(e) * scale + 'px'
  $('details').textContent = 'New clip · ' + timeText(dropTime(e))
}
view.ondragleave = () => {
  marker()
  readout()
}
view.ondrop = e => {
  e.preventDefault()
  let src = e.dataTransfer.getData('application/x-fwoomp')
  if (!Object.hasOwn(db, src) || busy || pending) return
  let start = dropTime(e)
  stop()
  range = null
  selected.clear()
  sel = p.tracks.length
  save({ ...p, tracks: [...p.tracks, { src, start }] }).then(reveal)
}
function scrub(e) {
  if (e.button || !p) return
  let first = at(e),
    was = playing
  stop()
  range = null
  seek(first)
  capture(
    e,
    m => {
      let last = at(m)
      range = Math.abs(last - first) * scale > 3 ? [Math.min(first, last), Math.max(first, last)] : null
      seek(range ? range[0] : last)
      readout()
    },
    () => {
      if (was) play()
    },
  )
}
$('ticks').onpointerdown = scrub
function crop(t, left, right) {
  let r = rate(t),
    len = right - left
  return {
    ...t,
    start: round(left),
    trim: Math.max(0, round(t.trim + (t.reverse ? end(t) - right : left - t.start) * r)),
    length: Math.min(120, round(len * r)),
    attack: Math.min(t.attack, len),
    fade: Math.min(t.fade, len),
  }
}
function movement(delta) {
  let ts = [...selected].map(i => p.tracks[i])
  return clamp(delta, -Math.min(...ts.map(t => t.start)), 120 - Math.max(...ts.map(t => t.start)))
}
function editPointer(e, i, c) {
  e.stopPropagation()
  if (e.button || busy || pending) return
  let mode = e.target.dataset.mode || 'move'
  if (e.ctrlKey || e.metaKey) {
    if (selected.has(i) && selected.size > 1) {
      selected.delete(i)
      sel = [...selected][0]
    } else {
      selected.add(i)
      sel = i
    }
    highlight()
    return
  }
  if (!selected.has(i) || mode !== 'move') selected = new Set([i])
  sel = i
  highlight()
  let t = p.tracks[i],
    base = e.clientX,
    baseY = e.clientY,
    originalScroll = view.scrollLeft,
    next = structuredClone(p),
    moved = false
  let startCurve =
    mode === 'attackCurve' ? (t.attackCurve ?? 0.35) : mode === 'fadeCurve' ? (t.fadeCurve ?? -0.35) : 0
  capture(
    e,
    m => {
      let isCurve = mode === 'attackCurve' || mode === 'fadeCurve'
      if (!moved && (isCurve ? Math.abs(m.clientY - baseY) < 2 : Math.abs(m.clientX - base) < 3)) return
      if (!moved) {
        stop()
        autoFit = false
      }
      moved = true
      let dx = (m.clientX - base + view.scrollLeft - originalScroll) / scale,
        r = rate(t),
        limit = db[t.src],
        dur = end(t) - t.start
      if (isCurve) {
        let dy = baseY - m.clientY,
          sens = m.shiftKey ? 0.004 : 0.016
        let v = clamp(Math.round((startCurve + dy * sens) * 100) / 100, -1, 1)
        if (!m.shiftKey && Math.abs(v) < 0.05) v = 0
        next.tracks[i][mode] = v
      } else if (mode === 'move') {
        let delta = movement(snap(t.start + dx, m, true) - t.start)
        for (let j of selected) next.tracks[j].start = round(p.tracks[j].start + delta)
      } else if (mode === 'in') {
        let min = Math.max(0, end(t) - 120 / r, t.start - (t.reverse ? limit - t.trim - span(t) : t.trim) / r)
        next.tracks[i] = crop(
          t,
          clamp(snap(t.start + dx, m, true), min, Math.min(120, end(t) - 0.001)),
          end(t),
        )
      } else if (mode === 'out') {
        let max = t.start + Math.min(120, t.reverse ? t.trim + span(t) : limit - t.trim) / r
        next.tracks[i] = crop(t, t.start, clamp(snap(end(t) + dx, m, true), t.start + 0.001, max))
      } else
        next.tracks[i][mode] = round(
          clamp(t[mode] + dx * (mode === 'fade' ? -1 : 1), 0, Math.min(dur, mode === 'fade' ? 10 : 5)),
        )
      for (let j of selected) place(document.querySelector('.clip[data-id="' + j + '"]'), next.tracks[j])
      let a = next.tracks[i]
      $('details').textContent = isCurve
        ? (mode === 'attackCurve' ? 'Fade in curve  ' : 'Fade out curve  ') + curveDesc(a[mode])
        : (mode === 'attack'
            ? 'Fade in ' + a.attack.toFixed(3)
            : mode === 'fade'
              ? 'Fade out ' + a.fade.toFixed(3)
              : 'In ' +
                a.start.toFixed(3) +
                '   Out ' +
                end(a).toFixed(3) +
                '   Duration ' +
                (end(a) - a.start).toFixed(3)) + ' s'
    },
    last => {
      if (last.type === 'pointercancel') return paint()
      if (moved) save(next)
      else if (mode === 'move') {
        range = null
        seek(at(last))
        readout()
      }
    },
  )
}
function splitClip() {
  if (!p || busy) return
  let count = 0,
    tracks = [],
    focus = sel
  p.tracks.forEach((t, i) => {
    if (!selected.has(i) || position <= t.start + 0.0001 || position >= end(t) - 0.0001 || position > 120) {
      tracks.push(t)
      return
    }
    let lane = t.lane || crypto.randomUUID()
    let a = crop(t, t.start, position),
      b = crop(t, position, end(t))
    a.fade = 0
    b.attack = 0
    a.lane = b.lane = lane
    tracks.push(a, b)
    count++
    focus = tracks.length - 1
  })
  if (!count) return note('Place the playhead inside a selected clip.')
  if (tracks.length > 64) return note('Maximum of 64 clips.')
  sel = focus
  selected.clear()
  save({ ...p, tracks })
}
function removeClips() {
  if (!selected.size) return
  let tracks = p.tracks.filter((_, i) => !selected.has(i))
  selected.clear()
  save({ ...p, tracks })
}
function copyClips() {
  return p.tracks.filter((_, i) => selected.has(i)).map(t => ({ ...t }))
}
function duplicate(paste = false) {
  let clips = paste === true ? clipboard : copyClips()
  if (!clips.length) return
  if (p.tracks.length + clips.length > 64) return note('Maximum of 64 clips.')
  let offset = paste === true ? position - Math.min(...clips.map(t => t.start)) : 0
  if (clips.some(t => t.start + offset > 120)) return note('Clips must start within 120 seconds.')
  sel = p.tracks.length
  selected.clear()
  let tracks = clips.map((t, j) => {
    selected.add(sel + j)
    return { ...t, lane: '', start: round(t.start + offset) }
  })
  save({ ...p, tracks: [...p.tracks, ...tracks] }).then(reveal)
}
function nudge(delta) {
  let move = movement(delta),
    next = structuredClone(p)
  for (let i of selected) next.tracks[i].start = round(next.tracks[i].start + move)
  save(next)
}
let context,
  buffer,
  bufferRev = -1,
  bufferMaster = 0,
  node,
  masterGain,
  started,
  origin,
  analyser,
  samples,
  anchorTime = 0
function seek(t) {
  let resume = playing
  if (resume) stop()
  position = clamp(t, 0, duration)
  anchorTime = position
  marker()
  readout()
  if (resume) play()
}
function stop() {
  clearPreview()
  seq++
  playing = false
  if (node) {
    node.onended = null
    node.stop()
    node.disconnect()
    node = null
  }
  audio.pause()
  audio.loop = false
  $('play').textContent = '▶ Play'
  $('meter').getContext('2d').clearRect(0, 0, 110, 18)
  position = anchorTime
  if (p) marker()
}
audio.onended = stop
function toggleLoop() {
  looped = !looped
  $('loop').classList.toggle('on', looped)
  if (node) {
    let t = position
    stop()
    position = t
    play()
  }
}
async function play() {
  if (!p || busy) return
  if (playing || !audio.paused) {
    let pos = position
    stop()
    position = pos
    marker()
    return
  }
  let resumeAt = position
  stop()
  position = resumeAt
  let id = seq
  playing = true
  try {
    context ??= new AudioContext()
    await context.resume()
    if (id !== seq) return
    $('play').textContent = '…'
    if (bufferRev !== p.rev) {
      let b = await send('render', p),
        decoded = await context.decodeAudioData(await b.arrayBuffer())
      if (id !== seq) return
      buffer = decoded
      bufferRev = p.rev
      bufferMaster = +(p.master || 0)
    }
    let lo = Math.min(range?.[0] || 0, buffer.duration),
      hi = Math.min(range?.[1] ?? buffer.duration, buffer.duration)
    if (hi <= lo) throw Error('Selection is outside the active audio.')
    if (position < lo || position >= hi - 0.0001) position = lo
    origin = position
    started = context.currentTime
    node = context.createBufferSource()
    node.buffer = buffer
    node.loop = looped
    node.loopStart = lo
    node.loopEnd = hi
    if (!analyser) {
      analyser = context.createAnalyser()
      analyser.fftSize = 1024
      analyser.connect(context.destination)
      samples = new Float32Array(1024)
    }
    if (!masterGain) {
      masterGain = context.createGain()
      masterGain.connect(analyser)
    }
    masterGain.gain.setValueAtTime(1, context.currentTime)
    node.connect(masterGain)
    node.onended = () => {
      if (id === seq) stop()
    }
    if (looped) node.start(0, origin)
    else node.start(0, origin, hi - origin)
    $('play').textContent = 'Ⅱ Pause'
    function tick() {
      if (id !== seq || !node) return
      let pos = origin + context.currentTime - started
      if (!looped && pos >= hi) return stop()
      position = pos >= hi ? lo + ((pos - lo) % (hi - lo)) : pos
      if (position * scale > view.scrollLeft + width() || position * scale < view.scrollLeft)
        view.scrollLeft = Math.max(0, position * scale - width() * 0.14)
      marker()
      analyser.getFloatTimeDomainData(samples)
      let peak = 0
      for (let v of samples) peak = Math.max(peak, Math.abs(v))
      let g = $('meter').getContext('2d')
      g.clearRect(0, 0, 110, 18)
      for (let j = 0; j < 22; j++) {
        g.fillStyle = j > 19 ? '#ff8268' : j > 16 ? '#ffcb73' : '#b9ea89'
        g.globalAlpha = peak > 10 ** (((j - 21) * 2) / 20) ? 1 : 0.12
        g.fillRect(j * 5, 2, 4, 14)
      }
      requestAnimationFrame(tick)
    }
    tick()
  } catch (e) {
    if (id === seq) {
      stop()
      note(e.message)
    }
  }
}
document.onkeydown = e => {
  if (!p || document.querySelector('dialog[open]') || e.target.matches('input,select,textarea') || drag)
    return
  let key = e.key.toLowerCase(),
    cmd = e.ctrlKey || e.metaKey
  let actions = cmd
    ? {
        z: () => undo(e.shiftKey),
        y: () => undo(true),
        d: () => duplicate(),
        c: () => (clipboard = copyClips()),
        v: () => duplicate(true),
        e: openExport,
        p: () => {
          if (typeof openProjPop === 'function') openProjPop()
        },
        a: () => {
          selected = new Set(p.tracks.map((_, i) => i))
          highlight()
        },
      }
    : {
        ' ': play,
        escape: () => {
          if (typeof projPopOpen !== 'undefined' && projPopOpen) {
            closeProjPop()
            return
          }
          stop()
          range = null
          marker()
          readout()
        },
        home: () => {
          stop()
          seek(0)
          view.scrollLeft = 0
        },
        s: splitClip,
        l: toggleLoop,
        g: () => $('snap').click(),
        e: () => {
          if (typeof toggleEqDrawer === 'function') toggleEqDrawer()
        },
        '?': () => $('help').showModal(),
        m: () => {
          let row = lanes.find(a => a.includes(sel))
          if (row) toggleRow(row, 'mute')
        },
        delete: removeClips,
        backspace: removeClips,
        f: fit,
        z: focusSelected,
        '+': () => zoom(1.5),
        '=': () => zoom(1.5),
        '-': () => zoom(0.66),
        arrowleft: () => nudge(e.shiftKey ? -0.01 : -0.001),
        arrowright: () => nudge(e.shiftKey ? 0.01 : 0.001),
      }
  if (Object.hasOwn(actions, key)) {
    e.preventDefault()
    actions[key]()
  }
}

const overview = el('canvas')
overview.id = 'overview'
overview.title = 'Overview · Click to seek or drag to scroll'
$('editbar').after(overview)
function overviewPaint() {
  let w = (overview.width = overview.clientWidth),
    h = (overview.height = 30),
    g = overview.getContext('2d')
  lanes.forEach((row, j) => {
    g.fillStyle = colors[j % colors.length]
    for (let i of row) {
      let t = p.tracks[i]
      g.fillRect(
        (t.start / duration) * w,
        3 + (j * 24) / lanes.length,
        Math.max(1, ((end(t) - t.start) / duration) * w),
        Math.max(1, 24 / lanes.length - 1),
      )
    }
  })
  let x = (w * view.scrollLeft) / scale / duration,
    r = (w * width()) / scale / duration
  g.fillStyle = '#090b10aa'
  g.fillRect(0, 0, x, h)
  g.fillRect(x + r, 0, Math.max(0, w - x - r), h)
  g.strokeStyle = '#a3b3c6'
  g.strokeRect(x + 0.5, 0.5, Math.min(w - x - 1, r), h - 1)
  g.fillStyle = '#dafa98'
  g.fillRect((position / duration) * w, 0, 2, h)
}
overview.onpointerdown = e => {
  let w = overview.clientWidth,
    link = (duration * scale) / w
  let x = (e.clientX - overview.getBoundingClientRect().left) * link
  let offset = x - view.scrollLeft,
    scroll = view.scrollLeft
  function shift(m) {
    view.scrollLeft = scroll + (m.clientX - e.clientX) * link
  }
  let moved = false
  capture(
    e,
    m => {
      if (Math.abs(m.clientX - e.clientX) > 2) {
        moved = true
        shift(m)
      }
    },
    () => {
      if (!moved) {
        range = null
        seek(x / scale)
        view.scrollLeft = x - width() / 2
      }
    },
  )
}
function focusSelected() {
  let clips = [...selected].map(i => p.tracks[i]).filter(Boolean)
  if (!clips.length) return
  let a = Math.min(...clips.map(t => t.start)),
    b = Math.max(...clips.map(end))
  autoFit = false
  scale = Math.min(50000, (width() * 0.85) / Math.max(0.001, b - a))
  paint()
  view.scrollLeft = Math.max(0, a * scale - width() * 0.06)
  paint()
}
