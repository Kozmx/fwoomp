const $ = id => document.getElementById(id),
  el = (tag, cls = '', txt = '') => {
    let n = document.createElement(tag)
    n.className = cls
    n.textContent = txt
    return n
  }
const button = (txt, fn, cls = '') => {
  let n = el('button', cls, txt)
  n.onclick = e => {
    e.stopPropagation()
    fn()
  }
  return n
}
let p,
  db = {},
  sel = 0,
  duration = 2,
  busy = false,
  drag = false,
  historyStack = [],
  audio = new Audio(),
  url,
  playing = false,
  seq = 0
function note(s) {
  $('note').textContent = s
}
window.onunhandledrejection = e => note(e.reason?.message || 'Something went wrong.')
async function send(path, data) {
  let r = await fetch(
    '/' + path,
    data
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
      : {},
  )
  if (!r.ok)
    throw Object.assign(
      Error((await r.json().catch(() => ({}))).error || 'The server answered ' + r.status),
      { status: r.status },
    )
  return r.headers.get('Content-Type').startsWith('audio') ? r.blob() : r.json()
}
async function library(refresh = false) {
  db = await send(refresh ? 'scan' : 'library', refresh ? {} : null)
  fillCollections()
  list()
  if (p) draw()
}
function list() {
  if (site !== 'Local') return
  let q = $('query').value.toLowerCase(),
    pack = choices.Local,
    items = $('items')
  items.replaceChildren()
  let matches = localFilter(
    Object.keys(db).filter(x => (!pack || pack.has(x.split('/')[0])) && x.toLowerCase().includes(q)),
  )
  $('count').textContent = matches.length + ' sounds · Local library'
  if (!matches.length)
    items.append(
      el(
        'p',
        '',
        Object.keys(db).length ? 'No matching sounds.' : 'Your library is empty. Drop audio files here.',
      ),
    )
  let i = 0
  function more() {
    for (let src of matches.slice(i, i + 80)) {
      let row = el('div', 'row'),
        name = el(
          'span',
          'name',
          src
            .split('/')
            .pop()
            .replace(/\.[^.]+$/, ''),
        )
      row.soundSrc = src
      name.title = src
      row.draggable = true
      row.ondragstart = e => {
        e.dataTransfer.setData('application/x-fwoomp', src)
        e.dataTransfer.effectAllowed = 'copy'
      }
      row.append(
        button('▶', () => {
          stop()
          audio.src = '/sound?src=' + encodeURIComponent(src)
          audio.play()
          $('play').textContent = '■ Stop'
        }),
        name,
        el('small', '', formatDuration(db[src])),
        button('＋', () => {
          selected.clear()
          sel = p.tracks.length
          save({ ...p, tracks: [...p.tracks, { src, start: Math.min(position, 120) }] }).then(reveal)
        }),
      )
      items.append(row)
    }
    i += 80
    if (i < matches.length) {
      let b = button('Load more', () => {
        b.remove()
        more()
      })
      items.append(b)
    }
  }
  more()
}
function change(i, k, v) {
  let next = structuredClone(p)
  next.tracks[i][k] = v
  return save(next)
}
function props() {
  let box = $('props'),
    i = sel,
    t = p.tracks[i]
  box.replaceChildren()
  if (!t) return
  let title = el('input', 'wide')
  title.value = t.label
  title.onchange = () => change(i, 'label', title.value)
  box.append(title, el('small', '', t.src.split('/').pop()))
  for (let [k, txt, min, max, step] of [
    ['db', 'Gain · dB', -60, 12, 0.5],
    ['pan', 'Pan', -1, 1, 0.01],
    ['pitch', 'Pitch · st', -24, 24, 0.1],
    ['start', 'Start · s', 0, 120, 0.001],
    ['trim', 'Source in · s', 0, db[t.src] || 3600, 0.001],
    ['length', 'Length · 0 = full', 0, 120, 0.001],
    ['attack', 'Fade in · s', 0, 5, 0.001],
    ['attackCurve', 'Fade in curve', -1, 1, 0.05],
    ['fade', 'Fade out · s', 0, 10, 0.001],
    ['fadeCurve', 'Fade out curve', -1, 1, 0.05],
    ['cut', 'Low-pass · Hz', 80, 20000, 1],
    ['echo', 'Echo', 0, 0.8, 0.01],
  ]) {
    let row = el('label', 'row'),
      n = el('input'),
      r = el('input')
    row.append(el('span', 'name', txt), n)
    box.append(row)
    Object.assign(n, { type: 'number', min, max, step, value: t[k] ?? 0 })
    n.onchange = () => change(i, k, Math.max(min, Math.min(max, +n.value)))
    n.onkeydown = e => {
      if (e.key === 'Enter') n.blur()
    }
    if (['db', 'pitch', 'pan', 'echo', 'cut', 'attackCurve', 'fadeCurve'].includes(k)) {
      Object.assign(r, { type: 'range', min, max, step, value: t[k] ?? 0 })
      r.oninput = () => (n.value = r.value)
      r.onchange = n.onchange
      box.append(r)
    }
  }
  let tools = el('div', 'tools')
  tools.append(
    button(
      'EQ',
      () => openEq('track', i),
      typeof hasActiveEq === 'function' && hasActiveEq(t.eq) ? 'on' : '',
    ),
    button('Reverse', () => change(i, 'reverse', !t.reverse), t.reverse ? 'on' : ''),
    button('Duplicate', duplicate),
    button('Delete', removeClips),
  )
  box.append(tools)
}
async function sync() {
  if (
    pending ||
    busy ||
    drag ||
    (document.activeElement.tagName === 'INPUT' && document.activeElement.id !== 'query')
  )
    return
  let version = p?.rev
  try {
    let next = await send('state')
    if (!pending && !busy && !drag && version === p?.rev && next.rev !== version) {
      stop()
      if (next.tracks.some(t => !(t.src in db))) await library()
      if (p?.name !== next.name) resetView()
      p = next
      historyStack = []
      redoStack = []
      await projectList()
      draw()
      note('Project loaded')
    } else if (!busy) $('status').textContent = '● Connected · v' + p.rev
  } catch (e) {
    $('status').textContent = 'Disconnected'
  }
}
