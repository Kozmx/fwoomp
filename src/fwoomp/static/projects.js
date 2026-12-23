// Searchable, Alphabetical & Folder-Based Project Explorer + Modal Dialog
let projData = { projects: [], folders: [] }
let projPopOpen = false
let projViewMode = localStorage.getItem('ss_proj_mode') || 'folders' // 'folders' | 'alpha'
let projOpenGroups = new Set(JSON.parse(localStorage.getItem('ss_proj_open') || '[]'))
let projKbdIdx = -1

function splitProj(full) {
  let s = String(full || '')
  let idx = s.lastIndexOf('/')
  return idx >= 0 ? { folder: s.slice(0, idx), base: s.slice(idx + 1) } : { folder: '', base: s }
}

function letterOf(name) {
  let ch = String(name || '')
    .trim()
    .charAt(0)
    .toLocaleUpperCase('tr-TR')
  if (!ch) return '#'
  const fold = { Ç: 'C', Ğ: 'G', İ: 'I', I: 'I', Ö: 'O', Ş: 'S', Ü: 'U' }
  let base = fold[ch] || ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  return /^[A-Z]$/.test(base) ? base : '#'
}

function saveOpenGroups() {
  try {
    localStorage.setItem('ss_proj_open', JSON.stringify([...projOpenGroups]))
  } catch {}
}

function buildProjectUI() {
  let pop = el('div')
  pop.id = 'projPop'
  pop.hidden = true
  pop.innerHTML = `
    <div class="projTop">
      <input id="projSearch" placeholder="Search sounds or folders…" autocomplete="off">
      <div class="projModes">
        <button id="pmFolders" class="active" title="Folders + A–Z groups">Folders</button>
        <button id="pmAlpha" title="All projects sorted A–Z">A–Z</button>
      </div>
      <button id="projNewDirBtn" class="newDirBtn" title="Create new folder">＋ Folder</button>
    </div>
    <div class="projAlpha" id="projAlpha"></div>
    <div class="projList" id="projList"></div>
    <div class="projFoot">
      <span id="projStats"></span>
      <div class="gap"></div>
      <button id="projNewInPop" class="act">＋ New sound</button>
    </div>
  `
  document.body.append(pop)

  let dlg = el('dialog')
  dlg.id = 'projDialog'
  dlg.innerHTML = `
    <h3 id="pdTitle">New Sound</h3>
    <div id="pdFolderWrap">
      <label>Folder
        <select id="pdFolderSel"></select>
      </label>
      <label id="pdNewFolderWrap" hidden>New folder name (use / for nested)
        <input id="pdNewFolderIn" placeholder="e.g. ChugTheOcean/Water">
      </label>
    </div>
    <label id="pdNameWrap">Project name
      <input id="pdNameIn" placeholder="e.g. Splash Enter">
    </label>
    <div class="dlgErr" id="pdErr"></div>
    <div class="dlgBtns">
      <button type="button" id="pdCancel">Cancel</button>
      <button type="button" id="pdOk" class="act">Create</button>
    </div>
  `
  document.body.append(dlg)

  $('projBtn').onclick = e => {
    e.stopPropagation()
    toggleProjPop()
  }
  $('pmFolders').onclick = () => setProjMode('folders')
  $('pmAlpha').onclick = () => setProjMode('alpha')
  $('projNewDirBtn').onclick = () => openProjDialog({ mode: 'mkdir' })
  $('projNewInPop').onclick = () => {
    closeProjPop()
    openProjDialog({ mode: 'new', folder: splitProj(p?.name).folder })
  }

  let sIn = $('projSearch')
  sIn.oninput = () => {
    projKbdIdx = -1
    renderProjList()
  }
  sIn.onkeydown = e => {
    let rows = [...$('projList').querySelectorAll('.projRow')]
    if (e.key === 'Escape') {
      e.preventDefault()
      closeProjPop()
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      projKbdIdx = Math.min(rows.length - 1, projKbdIdx + 1)
      highlightKbdRow(rows)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      projKbdIdx = Math.max(0, projKbdIdx - 1)
      highlightKbdRow(rows)
    } else if (e.key === 'Enter' && rows.length) {
      e.preventDefault()
      let idx = projKbdIdx >= 0 ? projKbdIdx : 0
      rows[idx]?.click()
    }
  }

  document.addEventListener(
    'pointerdown',
    e => {
      if (!projPopOpen) return
      if (!$('projPop').contains(e.target) && !$('projBtn').contains(e.target)) closeProjPop()
    },
    true,
  )
  window.addEventListener('resize', () => {
    if (projPopOpen) positionProjPop()
  })
}

function highlightKbdRow(rows) {
  rows.forEach((r, i) => r.classList.toggle('kbd', i === projKbdIdx))
  rows[projKbdIdx]?.scrollIntoView({ block: 'nearest' })
}

function setProjMode(mode) {
  projViewMode = mode
  try {
    localStorage.setItem('ss_proj_mode', mode)
  } catch {}
  $('pmFolders').classList.toggle('active', mode === 'folders')
  $('pmAlpha').classList.toggle('active', mode === 'alpha')
  renderProjList()
}

function positionProjPop() {
  let btn = $('projBtn'),
    pop = $('projPop')
  if (!btn || !pop) return
  let r = btn.getBoundingClientRect()
  let left = Math.max(10, Math.min(r.left, window.innerWidth - pop.offsetWidth - 12))
  pop.style.left = left + 'px'
  pop.style.top = r.bottom + 6 + 'px'
}

async function openProjPop() {
  await projectList()
  projPopOpen = true
  projKbdIdx = -1
  $('projPop').hidden = false
  $('projBtn').classList.add('open')
  $('pmFolders').classList.toggle('active', projViewMode === 'folders')
  $('pmAlpha').classList.toggle('active', projViewMode === 'alpha')
  $('projSearch').value = ''
  renderProjList()
  positionProjPop()
  $('projSearch').focus()
}

function closeProjPop() {
  projPopOpen = false
  $('projPop').hidden = true
  $('projBtn')?.classList.remove('open')
}

function toggleProjPop() {
  if (projPopOpen) closeProjPop()
  else openProjPop()
}

function updateProjButton() {
  let btn = $('projBtn')
  if (!btn || !p) return
  let { folder, base } = splitProj(p.name)
  let pathWrap = btn.querySelector('.pPath')
  pathWrap.replaceChildren()
  if (folder) {
    let fEl = el('span', 'pFolder', folder)
    fEl.title = folder
    pathWrap.append(fEl, el('span', 'pSep', '/'))
  }
  let nEl = el('span', 'pName', base || p.name)
  nEl.title = p.name
  pathWrap.append(nEl)
  btn.querySelector('.pCount').textContent = String(projData.projects.length || '')
}

async function projectList() {
  try {
    projData = await send('project_tree')
  } catch {
    let arr = await send('projects')
    projData = { projects: arr, folders: [] }
  }
  updateProjButton()
  if (projPopOpen) renderProjList()
}

function makeProjectRow(fullName, showFolderPill) {
  let { folder, base } = splitProj(fullName)
  let isCur = p && p.name.toLowerCase() === fullName.toLowerCase()
  let row = el('div', 'projRow' + (isCur ? ' cur' : ''))
  row.dataset.name = fullName
  row.append(el('span', 'rDot'), el('span', 'rName', base))
  if (showFolderPill && folder) {
    let pill = el('span', 'rFolder', folder)
    pill.title = folder
    row.append(pill)
  }
  let acts = el('span', 'rActs')
  let mv = button('⇄', () => {
    closeProjPop()
    openProjDialog({ mode: 'move', src: fullName })
  })
  mv.title = 'Move to folder / Rename'
  let del = button(
    '✕',
    async () => {
      if (!confirm(`Delete project "${fullName}"?`)) return
      try {
        let res = await send('project_ops', { action: 'delete', name: fullName })
        projData = { projects: res.projects, folders: res.folders }
        if (res.state && res.state.rev !== p.rev) {
          stop()
          p = res.state
          resetView()
          historyStack = []
          redoStack = []
          draw()
        }
        updateProjButton()
        renderProjList()
        note('Deleted ' + fullName)
      } catch (err) {
        note(err.message)
      }
    },
    'del',
  )
  del.title = 'Delete project'
  acts.append(mv, del)
  row.append(acts)
  row.onclick = () => {
    closeProjPop()
    if (!isCur) save({ open: fullName }, false)
  }
  return row
}

function makeGroupBox({ id, label, icon, count, isLetter, forceOpen, folderPath, rows }) {
  let det = el('details', 'projGroup' + (isLetter ? ' letter' : ''))
  det.dataset.gid = id
  det.open = forceOpen || projOpenGroups.has(id)
  det.ontoggle = () => {
    if (forceOpen) return
    if (det.open) projOpenGroups.add(id)
    else projOpenGroups.delete(id)
    saveOpenGroups()
  }
  let sum = el('summary')
  sum.append(el('span', 'gArrow', '▸'), el('span', 'gIcon', icon))
  if (!isLetter) sum.append(el('span', '', label))
  else sum.append(el('span', '', `Starting with ${label}`))
  if (folderPath) {
    let acts = el('span', 'gActs')
    let addB = button('＋', () => {
      closeProjPop()
      openProjDialog({ mode: 'new', folder: folderPath })
    })
    addB.title = 'New sound in ' + folderPath
    let renB = button('✎', () => {
      closeProjPop()
      openProjDialog({ mode: 'rename_folder', folder: folderPath })
    })
    renB.title = 'Rename folder'
    acts.append(addB, renB)
    if (count === 0) {
      let rmB = button('✕', async () => {
        try {
          projData = await send('project_ops', { action: 'rmdir', folder: folderPath })
          updateProjButton()
          renderProjList()
          note('Removed empty folder ' + folderPath)
        } catch (err) {
          note(err.message)
        }
      })
      rmB.title = 'Remove empty folder'
      acts.append(rmB)
    }
    sum.append(acts)
  }
  sum.append(el('span', 'gCount', String(count)))
  det.append(sum)
  let body = el('div', 'gRows')
  if (rows.length) rows.forEach(r => body.append(r))
  else body.append(el('small', '', 'Empty folder — click ＋ to add a sound.'))
  det.append(body)
  return det
}

function renderProjList() {
  let list = $('projList'),
    alpha = $('projAlpha')
  if (!list || !alpha) return
  list.replaceChildren()
  alpha.replaceChildren()

  let q = ($('projSearch')?.value || '').trim().toLowerCase()
  let allProjects = [...projData.projects].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' }),
  )
  let filtered = q ? allProjects.filter(x => x.toLowerCase().includes(q)) : allProjects
  let allFolders = [...projData.folders].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' }),
  )

  $('projStats').textContent =
    `${projData.projects.length} sounds` + (allFolders.length ? ` · ${allFolders.length} folders` : '')

  // Track which letters exist for the quick-jump ribbon
  let availableLetters = new Set()
  let curFolder = splitProj(p?.name).folder

  if (projViewMode === 'folders') {
    // 1. Real Folders (sorted A -> Z)
    let byFolder = new Map()
    for (let f of allFolders) byFolder.set(f, [])
    let rootItems = []
    for (let name of filtered) {
      let { folder } = splitProj(name)
      if (folder) {
        if (!byFolder.has(folder)) byFolder.set(folder, [])
        byFolder.get(folder).push(name)
      } else {
        rootItems.push(name)
      }
    }

    let shownFolders = [...byFolder.keys()]
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
      .filter(f => !q || f.toLowerCase().includes(q) || byFolder.get(f).length > 0)

    if (shownFolders.length) {
      list.append(el('div', 'projSection', 'Folders'))
      for (let f of shownFolders) {
        let items = byFolder.get(f)
        let L = letterOf(f)
        availableLetters.add(L)
        let openIt = !!q || f.toLowerCase() === curFolder.toLowerCase()
        let box = makeGroupBox({
          id: 'dir:' + f,
          label: f,
          icon: '📁',
          count: items.length,
          isLetter: false,
          forceOpen: openIt,
          folderPath: f,
          rows: items.map(n => makeProjectRow(n, false)),
        })
        box.dataset.letter = L
        list.append(box)
      }
    }

    // 2. Root projects automatically grouped alphabetically A -> Z
    if (rootItems.length) {
      if (shownFolders.length) list.append(el('div', 'projSection', 'Unfiled · A–Z'))
      let byLetter = new Map()
      for (let name of rootItems) {
        let L = letterOf(name)
        if (!byLetter.has(L)) byLetter.set(L, [])
        byLetter.get(L).push(name)
        availableLetters.add(L)
      }
      let curL = curFolder ? '' : letterOf(p?.name)
      for (let [L, items] of [...byLetter.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        let openIt = !!q || L === curL || byLetter.size <= 5
        let box = makeGroupBox({
          id: 'az:' + L,
          label: L,
          icon: L,
          count: items.length,
          isLetter: true,
          forceOpen: openIt,
          folderPath: '',
          rows: items.map(n => makeProjectRow(n, false)),
        })
        box.dataset.letter = L
        list.append(box)
      }
    }
  } else {
    // Pure A -> Z view across all folders & root projects
    let sortedByBase = [...filtered].sort((a, b) =>
      splitProj(a).base.localeCompare(splitProj(b).base, undefined, { sensitivity: 'base' }),
    )
    let byLetter = new Map()
    for (let name of sortedByBase) {
      let L = letterOf(splitProj(name).base)
      if (!byLetter.has(L)) byLetter.set(L, [])
      byLetter.get(L).push(name)
      availableLetters.add(L)
    }
    let curL = letterOf(splitProj(p?.name).base)
    for (let [L, items] of [...byLetter.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      let openIt = !!q || L === curL || byLetter.size <= 5
      let box = makeGroupBox({
        id: 'all:' + L,
        label: L,
        icon: L,
        count: items.length,
        isLetter: true,
        forceOpen: openIt,
        folderPath: '',
        rows: items.map(n => makeProjectRow(n, true)),
      })
      box.dataset.letter = L
      list.append(box)
    }
  }

  if (!list.children.length) {
    let empty = el('p', '', 'No matching projects.')
    empty.style.padding = '12px'
    empty.style.color = '#8e99a8'
    list.append(empty)
  }

  // Render A-Z quick jump ribbon
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
  if (availableLetters.has('#')) letters.push('#')
  for (let L of letters) {
    let has = availableLetters.has(L)
    let b = el('button', has ? 'has' : '', L)
    b.disabled = !has
    b.onclick = () => {
      let target = list.querySelector(`.projGroup[data-letter="${L}"]`)
      if (target) {
        target.open = true
        projOpenGroups.add(target.dataset.gid)
        saveOpenGroups()
        target.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
    }
    alpha.append(b)
  }
}

// Clean modal dialog for New / Save As / Move-Rename / New Folder / Rename Folder
function openProjDialog({ mode, folder = '', src = '' }) {
  let dlg = $('projDialog')
  let title = $('pdTitle'),
    fWrap = $('pdFolderWrap'),
    fSel = $('pdFolderSel')
  let nfWrap = $('pdNewFolderWrap'),
    nfIn = $('pdNewFolderIn')
  let nWrap = $('pdNameWrap'),
    nIn = $('pdNameIn'),
    err = $('pdErr'),
    ok = $('pdOk')

  err.textContent = ''
  nfIn.value = ''
  nfWrap.hidden = true

  // Populate folder dropdown
  fSel.replaceChildren()
  fSel.append(new Option('(Root)', ''))
  for (let f of projData.folders) fSel.append(new Option('📁 ' + f, f))
  fSel.append(new Option('＋ Create new folder…', '__NEW__'))
  fSel.onchange = () => {
    nfWrap.hidden = fSel.value !== '__NEW__'
    if (!nfWrap.hidden) nfIn.focus()
  }

  if (mode === 'mkdir') {
    title.textContent = 'New Folder'
    fWrap.hidden = true
    nWrap.hidden = false
    nWrap.firstChild.textContent = 'Folder name (use / for nested)'
    nIn.value = folder || ''
    nIn.placeholder = 'e.g. Ambience or Water/Splashes'
    ok.textContent = 'Create Folder'
  } else if (mode === 'rename_folder') {
    title.textContent = 'Rename Folder'
    fWrap.hidden = true
    nWrap.hidden = false
    nWrap.firstChild.textContent = 'New folder path'
    nIn.value = folder
    ok.textContent = 'Rename'
  } else {
    fWrap.hidden = false
    nWrap.hidden = false
    nWrap.firstChild.textContent = 'Sound project name'
    let sp = splitProj(src || p?.name || '')
    let initFolder = mode === 'new' ? folder : sp.folder
    fSel.value = projData.folders.includes(initFolder) ? initFolder : ''
    nIn.value = mode === 'new' ? '' : mode === 'saveas' ? sp.base + ' Copy' : sp.base
    nIn.placeholder = 'e.g. Splash Enter'
    title.textContent =
      mode === 'new' ? 'New Sound Project' : mode === 'saveas' ? 'Save Copy As' : 'Move / Rename Project'
    ok.textContent = mode === 'new' ? 'Create' : mode === 'saveas' ? 'Save Copy' : 'Apply'
  }

  async function submit() {
    err.textContent = ''
    let nameVal = nIn.value.trim()
    if (!nameVal) {
      err.textContent = 'Please enter a name.'
      nIn.focus()
      return
    }
    try {
      if (mode === 'mkdir') {
        projData = await send('project_ops', { action: 'mkdir', folder: nameVal })
        dlg.close()
        updateProjButton()
        openProjPop()
        note('Folder created: ' + nameVal)
        return
      }
      if (mode === 'rename_folder') {
        let res = await send('project_ops', { action: 'rename_folder', src: folder, dst: nameVal })
        projData = { projects: res.projects, folders: res.folders }
        if (res.state && res.state.rev !== p.rev) {
          p = res.state
          draw()
        }
        dlg.close()
        updateProjButton()
        note('Folder renamed')
        return
      }
      let targetFolder = fSel.value === '__NEW__' ? nfIn.value.trim() : fSel.value
      if (fSel.value === '__NEW__' && !targetFolder) {
        err.textContent = 'Please enter a folder name.'
        nfIn.focus()
        return
      }
      let fullName = targetFolder ? `${targetFolder.replace(/^\/+|\/+$/g, '')}/${nameVal}` : nameVal
      if (mode === 'move') {
        let res = await send('project_ops', { action: 'move', src, dst: fullName })
        projData = { projects: res.projects, folders: res.folders }
        if (res.state && res.state.rev !== p.rev) {
          p = res.state
          draw()
        }
        dlg.close()
        updateProjButton()
        note('Moved to ' + fullName)
      } else {
        let copy = mode === 'saveas'
        let okSave = await save(
          {
            name: fullName,
            tracks: copy ? p.tracks : [],
            ...(copy && p.master ? { master: p.master } : {}),
            ...(copy && p.eq ? { eq: p.eq } : {}),
          },
          false,
        )
        if (okSave) dlg.close()
        else err.textContent = $('note').textContent || 'Could not save project.'
      }
    } catch (e) {
      err.textContent = e.message
    }
  }

  ok.onclick = submit
  $('pdCancel').onclick = () => dlg.close()
  nIn.onkeydown = e => {
    if (e.key === 'Enter') {
      e.preventDefault()
      submit()
    }
  }
  nfIn.onkeydown = e => {
    if (e.key === 'Enter') {
      e.preventDefault()
      nIn.focus()
    }
  }
  dlg.showModal()
  nIn.focus()
  if (mode !== 'new') nIn.select()
}

// Override create(copy) so header buttons use the clean folder modal
function create(copy) {
  openProjDialog({ mode: copy ? 'saveas' : 'new', folder: splitProj(p?.name).folder })
}

buildProjectUI()
