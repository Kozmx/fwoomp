const sourceTabs = el('div', 'sources'),
  searchBox = el('form', 'tools'),
  go = el('button', 'act', 'Search'),
  hint = el('small', 'hint'),
  tabs = {},
  localBar = $('left').lastElementChild
let site = 'Local',
  page = 1,
  generation = 0,
  lastQuery = '',
  pending = false,
  preview = null
const queries = { Local: '', Freesound: '', GameSounds: '' }
$('query').before(sourceTabs, searchBox)
searchBox.append($('query'), go)
$('query').className = 'gap'
$('query').maxLength = 160
$('query').oninput = () => {
  queries[site] = $('query').value
  if (site === 'Local') list()
}
$('count').after(hint)
$('query').onkeydown = e => {
  if (e.key === 'Enter' && site !== 'Local') {
    e.preventDefault()
    searchOnline(1)
  }
}
searchBox.onsubmit = e => {
  e.preventDefault()
  if (site !== 'Local') searchOnline(1)
}
for (const name in queries) {
  tabs[name] = button(name, () => switchTo(name))
  sourceTabs.append(tabs[name])
}
const filterTools = el('div'),
  criteria = el('div'),
  filterToggle = button('Filters', () => {
    criteria.hidden = !criteria.hidden
    expanded[site] = !criteria.hidden
    badge()
  }),
  filterReset = button('Reset', resetFilters),
  order = el('select')
filterTools.id = 'filterTools'
criteria.id = 'criteria'
filterToggle.id = 'filterToggle'
filterReset.id = 'filterReset'
order.id = 'sortOrder'
order.title = 'Sort by'
order.setAttribute('aria-label', 'Sort by')
filterToggle.setAttribute('aria-controls', 'criteria')
filterTools.append(filterToggle, order, filterReset)
$('packs').after(filterTools, criteria)
let collections = []
const options = { Local: {}, Freesound: {}, GameSounds: {} },
  expanded = {},
  alpha = [
    ['az', 'Name A–Z'],
    ['za', 'Name Z–A'],
  ],
  times = [
    ['short', 'Shortest'],
    ['long', 'Longest'],
  ]
function activeCount() {
  return Object.entries(options[site]).filter(([k, v]) => k !== 'sort' && v).length + Number(!!choices[site])
}
function badge() {
  let count = activeCount()
  filterToggle.textContent = (criteria.hidden ? '▸ ' : '▾ ') + 'Filters' + (count ? ' · ' + count : '')
  filterToggle.setAttribute('aria-expanded', String(!criteria.hidden))
  filterToggle.classList.toggle('active', !!count || !criteria.hidden)
  filterReset.hidden = !count && !options[site].sort && !criteria.querySelector(':invalid')
}
const choices = { Local: null, GameSounds: null }
const packs = $('packs'),
  packSummary = el('summary'),
  packActions = el('div', 'packActions'),
  packRows = el('div', 'packRows')
let packTimer
packs.append(packSummary, packActions, packRows)
packActions.append(
  button('All', () => pick(null)),
  button('None', () => pick(new Set())),
)
function names() {
  return site === 'GameSounds' ? collections : [...new Set(Object.keys(db).map(k => k.split('/')[0]))]
}
function pick(set) {
  const all = names()
  choices[site] = set && all.every(k => set.has(k)) ? null : set
  updatePacks()
  if (site === 'Local') return list()
  generation++
  clearTimeout(packTimer)
  go.disabled = false
  $('items').replaceChildren()
  $('count').textContent = 'Updating…'
  packTimer = setTimeout(() => searchOnline(1), 240)
}
function updatePacks() {
  let selectedPacks = choices[site]
  let boxes = [...packRows.querySelectorAll('input')]
  for (let box of boxes) box.checked = !selectedPacks || selectedPacks.has(box.value)
  let n = boxes.filter(x => x.checked).length
  packSummary.textContent =
    (site === 'Local' ? 'Packs' : 'Collections') + ' · ' + (selectedPacks ? n + ' / ' + boxes.length : 'All')
  packSummary.classList.toggle('limited', !!selectedPacks)
  badge()
}
function fillCollections() {
  packs.hidden = site === 'Freesound'
  if (packs.hidden) return
  let all = names()
  if (choices[site]) choices[site] = new Set(all.filter(k => choices[site].has(k)))
  if (packRows.dataset.keys !== JSON.stringify(all)) {
    packRows.dataset.keys = JSON.stringify(all)
    packRows.replaceChildren()
    for (let name of all) {
      let row = el('div', 'packRow'),
        label = el('label'),
        box = el('input')
      let title =
        site === 'Local'
          ? name.replaceAll('-', ' ')
          : name.startsWith('Kenney')
            ? 'Kenney'
            : name.replace('Sonniss.com - GDC ', 'Sonniss ').replace(' - Game Audio Bundle', '')
      box.type = 'checkbox'
      box.value = name
      box.onchange = () => {
        let set = new Set(choices[site] || names())
        if (box.checked) set.add(name)
        else set.delete(name)
        pick(set)
      }
      label.append(box, el('span', 'name', title))
      label.title = name
      let only = button('Only', () => pick(new Set([name])))
      only.title = 'Show only ' + title
      row.append(label, only)
      packRows.append(row)
    }
  }
  updatePacks()
}

function buildFilters() {
  criteria.replaceChildren()
  criteria.hidden = !expanded[site]
  let sorts =
    site === 'Freesound'
      ? [...times, ['new', 'Newest'], ['popular', 'Most downloaded'], ['rating', 'Top rated']]
      : site === 'Local'
        ? [...alpha, ...times]
        : alpha
  order.replaceChildren(
    new Option(site === 'Local' ? 'Default' : 'Relevance', ''),
    ...sorts.map(([v, k]) => new Option(k, v)),
  )
  order.value = options[site].sort || ''
  order.onchange = () => applyFilters()
  function field(key, label, values, full = false) {
    let l = el('label', full ? 'full' : '', label),
      c = el(values ? 'select' : 'input')
    c.id = 'opt-' + key
    c.dataset.key = key
    if (values) c.append(new Option('All', ''), ...values.map(([v, k]) => new Option(k, v)))
    else {
      c.type = 'number'
      c.min = '0'
      c.step = 'any'
      c.placeholder = key === 'lo' ? '0' : 'No limit'
      c.oninput = () => {
        $('opt-hi').setCustomValidity('')
      }
      c.onkeydown = e => {
        if (e.key === 'Enter') c.blur()
      }
    }
    c.value = options[site][key] || ''
    c.onchange = applyFilters
    l.append(c)
    criteria.append(l)
  }
  let preset = el('select'),
    label = el('label', 'full', 'Duration')
  preset.id = 'durationPreset'
  for (let [val, txt] of [
    ['', 'Any duration'],
    [':1', 'Up to 1 second'],
    ['1:5', '1–5 seconds'],
    ['5:15', '5–15 seconds'],
    ['15:60', '15–60 seconds'],
    ['60:', '1 minute or longer'],
    ['custom', 'Custom range'],
  ])
    preset.append(new Option(txt, val))
  label.append(preset)
  criteria.append(label)
  {
    field('lo', 'Min (s)')
    field('hi', 'Max (s)')
  }
  preset.onchange = () => {
    if (preset.value === 'custom') return $('opt-lo').focus()
    let [lo, hi] = preset.value.split(':')
    $('opt-lo').value = lo || ''
    $('opt-hi').value = hi || ''
    applyFilters()
  }
  syncPreset()
  field(
    'format',
    site === 'Freesound' ? 'Source format' : 'File format',
    ['wav', 'ogg', 'mp3', 'flac'].map(f => [f, f.toUpperCase()]),
    site !== 'Freesound',
  )
  if (site === 'Freesound') {
    field('channels', 'Channels', [
      ['1', 'Mono'],
      ['2', 'Stereo'],
    ])
    field(
      'license',
      'License',
      [
        ['cc0', 'CC0'],
        ['by', 'CC BY'],
        ['both', 'CC0 or CC BY'],
        ['nc', 'CC BY-NC'],
      ],
      true,
    )
  }
  fillCollections()
  badge()
}
function syncPreset() {
  let lo = $('opt-lo').value,
    hi = $('opt-hi').value,
    sel = $('durationPreset')
  sel.value = lo || hi ? lo + ':' + hi : ''
  if (sel.selectedIndex < 0) sel.value = 'custom'
}
function applyFilters() {
  syncPreset()
  let next = { sort: order.value }
  for (let c of criteria.querySelectorAll('[data-key]')) next[c.dataset.key] = c.value
  let hi = $('opt-hi')
  if (hi)
    hi.setCustomValidity(
      next.lo && next.hi && +next.lo > +next.hi ? 'Maximum must be at least the minimum.' : '',
    )
  let invalid = criteria.querySelector(':invalid')
  if (invalid) {
    invalid.reportValidity()
    badge()
    return
  }
  options[site] = next
  badge()
  filtersChanged()
}
function filtersChanged() {
  if (site === 'Local') return list()
  if (site === 'GameSounds' && !options[site].lo && !options[site].hi) return searchOnline(1)
  generation++
  go.disabled = false
  stop()
  $('items').replaceChildren()
  $('count').textContent = 'Press Search to apply filters.'
}
function resetFilters() {
  options[site] = {}
  if (site !== 'Freesound') choices[site] = null
  buildFilters()
  filtersChanged()
}
function localFilter(files) {
  badge()
  let f = options.Local
  files = files.filter(
    src =>
      (!f.format || src.toLowerCase().endsWith('.' + f.format)) &&
      (!f.lo || db[src] >= +f.lo) &&
      (!f.hi || db[src] <= +f.hi),
  )
  if (['short', 'long'].includes(f.sort)) files.sort((a, b) => (db[a] - db[b]) * (f.sort === 'long' ? -1 : 1))
  if (['az', 'za'].includes(f.sort)) {
    const compare = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare
    files.sort((a, b) => compare(a.split('/').pop(), b.split('/').pop()) * (f.sort === 'az' ? 1 : -1))
  }
  return files
}

function switchTo(name) {
  clearTimeout(packTimer)
  packs.open = false
  stop()
  generation++
  site = name
  for (let key in tabs) tabs[key].classList.toggle('active', key === site)
  const local = site === 'Local'
  $('query').value = queries[site]
  $('query').placeholder = local
    ? 'Search sounds…'
    : site === 'Freesound'
      ? 'Try ocean, bubble…'
      : 'Try footstep, rain…'
  localBar.style.display = local ? 'flex' : 'none'
  buildFilters()
  go.hidden = local
  hint.hidden = local
  go.disabled = false
  $('items').scrollTop = 0
  $('items').replaceChildren()
  if (local) {
    list()
    return
  }
  hint.textContent =
    site === 'Freesound'
      ? 'High quality previews · CC BY-NC is not for commercial games'
      : 'Original files · Check the source license'
  if (site === 'Freesound' && !settings.freesound)
    hint.append(
      ' · ',
      button('Add API key', () => freesoundForm(), 'linkish'),
    )
  if (site === 'GameSounds') searchOnline(1)
  else $('count').textContent = 'Enter a search term and press Enter.'
}
function freesoundForm(message = '') {
  let form = el('form', 'keyForm'),
    intro = el(
      'p',
      '',
      'Searching works without a key for now. Freesound prefers apps to use a free API key, and it is more reliable. It stays on this computer.',
    ),
    link = el('a', '', 'Get a key at freesound.org ↗'),
    input = el('input'),
    ok = el('button', 'act', 'Save key')
  link.href = 'https://freesound.org/apiv2/apply/'
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  Object.assign(input, { type: 'password', placeholder: 'API key', required: true, autocomplete: 'off' })
  input.setAttribute('aria-label', 'Freesound API key')
  let linkRow = el('p')
  linkRow.append(link)
  form.append(intro, linkRow, input, ok)
  if (message) form.append(el('p', 'nc', message))
  form.onsubmit = async e => {
    e.preventDefault()
    ok.disabled = true
    try {
      await send('settings/freesound', { key: input.value })
      settings.freesound = true
      if (site !== 'Freesound') return
      switchTo('Freesound')
      $('items').replaceChildren()
      $('count').textContent = 'Key saved. Enter a search term and press Enter.'
      $('query').focus()
    } catch (err) {
      if (site === 'Freesound') freesoundForm(err.message)
    }
  }
  $('count').textContent = ''
  $('items').replaceChildren(form)
}
function clearPreview() {
  if (preview) {
    preview.textContent = '▶'
    preview.classList.remove('on')
    preview = null
  }
}
async function listen(item, b) {
  let same = preview === b
  stop()
  if (same) return
  preview = b
  b.textContent = '■'
  b.classList.add('on')
  audio.src = item.url
  $('play').textContent = '■ Stop'
  try {
    await audio.play()
  } catch (e) {
    if (preview === b) {
      stop()
      note('Preview unavailable. Check the source link.')
    }
  }
}
async function addSound(item, b) {
  if (pending || busy) {
    note('Wait for the current operation to finish.')
    return
  }
  pending = true
  let old = p
  b.disabled = true
  b.textContent = '…'
  note('Downloading · ' + item.title)
  try {
    const res = await send('online/add', { key: item.key, rev: old.rev })
    db[res.src] = res.duration
    if (site === 'Local') fillCollections()
    if (p.rev <= res.project.rev) {
      selected.clear()
      redoStack = []
      historyStack.push(old)
      p = res.project
      sel = p.tracks.length - 1
      stop()
      draw()
      reveal()
    }
    if (site === 'Local') list()
    b.textContent = '✓'
    note('Added to library and project · ' + item.title)
  } catch (e) {
    note(e.message)
    b.textContent = '＋'
    if (e.status === 409) library()
  } finally {
    pending = false
    b.disabled = false
    setTimeout(() => (b.textContent = '＋'), 1800)
  }
}
async function searchOnline(n, refresh = false) {
  clearTimeout(packTimer)
  if (criteria.querySelector(':invalid')) {
    criteria.hidden = false
    criteria.querySelector(':invalid').reportValidity()
    return
  }
  let id = ++generation,
    items = $('items')
  if (n === 1) lastQuery = $('query').value.trim()
  stop()
  go.disabled = true
  items.replaceChildren()
  items.scrollTop = 0
  $('count').textContent = 'Searching…'
  try {
    let data = await send('online', {
      site,
      q: lastQuery,
      page: n,
      refresh,
      filters: { ...options[site], collections: choices[site] ? [...choices[site]] : null },
    })
    if (id !== generation) return
    if (data.collections) {
      collections = data.collections
      fillCollections()
    }
    page = n
    $('count').textContent =
      site === 'GameSounds'
        ? data.total +
          ' results · ' +
          data.size +
          ' sounds' +
          (data.building ? ' · Indexing…' : data.errors ? ' · Partial index' : '')
        : 'Freesound · ' + data.items.length + ' sounds · Page ' + page
    if (data.checked !== undefined) {
      $('count').textContent =
        data.items.length +
        ' matches · ' +
        data.checked +
        ' checked · Page ' +
        page +
        (data.unavailable ? ' · ' + data.unavailable + ' unknown' : '')
    }
    if (site === 'GameSounds' && data.checked === undefined) {
      let r = button(
        data.building ? 'Refresh results' : data.size ? 'Refresh index' : 'Build file index',
        () => searchOnline(1, !data.building),
        'wide',
      )
      items.append(r)
    }
    if (!data.items.length)
      items.append(
        el(
          'p',
          '',
          data.checked !== undefined && data.more
            ? 'No matches in this batch. Check the next page.'
            : data.building
              ? 'No matches yet. Try again as indexing continues.'
              : site === 'GameSounds' && !data.size
                ? 'gamesounds.xyz has no search, so Fwoomp lists its file names once. It takes several minutes and downloads no audio.'
                : 'No results found.',
        ),
      )
    for (let item of data.items) {
      let row = el('div', 'remote'),
        mid = el('div', 'name'),
        title = el('div', 'name', item.title),
        link = el('a', 'name', item.license + ' ↗ · ' + item.author)
      title.title = item.title
      link.href = item.source
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      link.title = item.author + ' · ' + item.license
      if (item.license.includes('NC')) link.classList.add('nc')
      if (item.seconds) title.append(el('small', '', '  ' + formatDuration(item.seconds)))
      let playButton = button('▶', () => listen(item, playButton)),
        plus = button('＋', () => addSound(item, plus))
      playButton.title = 'Preview / stop'
      plus.title = 'Save to library and add to project'
      row.soundItem = item
      mid.append(title, link)
      row.append(playButton, mid, plus)
      items.append(row)
    }
    let nav = el('div', 'tools')
    if (n > 1) nav.append(button('‹ Previous', () => searchOnline(n - 1)))
    if (data.more) nav.append(button('Next ›', () => searchOnline(n + 1)))
    items.append(nav)
  } catch (e) {
    if (id === generation) {
      if (site === 'Freesound' && e.status === 401) freesoundForm(settings.freesound ? e.message : '')
      else $('count').textContent = e.message
    }
  } finally {
    if (id === generation) go.disabled = false
  }
}
function formatDuration(s) {
  return s < 1 ? Math.round(s * 1000) + ' ms' : s.toFixed(2) + ' s'
}
switchTo('Local')

audio.addEventListener('error', () => {
  if (preview) {
    stop()
    note('Preview unavailable. Check the file format.')
  }
})
