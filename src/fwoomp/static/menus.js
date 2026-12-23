const popup = el('div')
popup.id = 'context'
popup.hidden = true
popup.setAttribute('role', 'menu')
document.body.append(popup)
function closeMenu() {
  popup.hidden = true
  popup.replaceChildren()
}
function heading(s) {
  popup.append(el('div', 'heading', s))
}
function divider() {
  popup.append(el('hr'))
}
function action(text, run, key = '', enabled = true, cls = '') {
  let item = button(
    text,
    () => {
      closeMenu()
      run()
    },
    cls,
  )
  item.disabled = !enabled
  item.setAttribute('role', 'menuitem')
  if (key) item.append(el('small', '', key))
  item.dataset.action = text
  popup.append(item)
}
function menuEdit(input) {
  let writable = !input.readOnly && !input.disabled
  let canSelect = typeof input.selectionStart === 'number'
  let text = canSelect ? input.value.slice(input.selectionStart, input.selectionEnd) : input.value
  let replace = value => {
    input.focus()
    if (canSelect) input.setRangeText(value, input.selectionStart, input.selectionEnd, 'end')
    else input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }
  action(
    'Cut',
    async () => {
      await navigator.clipboard.writeText(text)
      replace('')
    },
    'Ctrl X',
    writable && !!text,
  )
  action('Copy', () => navigator.clipboard.writeText(text), 'Ctrl C', !!text)
  action('Paste', async () => replace(await navigator.clipboard.readText()), 'Ctrl V', writable)
  action(
    'Select all',
    () => {
      input.focus()
      input.select()
    },
    'Ctrl A',
  )
}
function menuTrack(ids) {
  for (let k of ['mute', 'solo']) {
    let active = ids.every(i => p.tracks[i][k])
    action(
      k === 'mute' ? (active ? 'Unmute track' : 'Mute track') : active ? 'Unsolo track' : 'Solo track',
      () => toggleRow(ids, k),
      k === 'mute' ? 'M' : '',
    )
  }
}
function menuClip(c, e) {
  let i = Number(c.dataset.id),
    t = p.tracks[i],
    when = at(e)
  if (!selected.has(i)) selected = new Set([i])
  sel = i
  highlight()
  heading(selected.size > 1 ? selected.size + ' selected clips' : t.label)
  action('Play clip', () => {
    stop()
    range = [t.start, end(t)]
    seek(t.start)
    play()
  })
  action('Focus selection', focusSelected, 'Z')
  action(
    'Split here',
    () => {
      stop()
      range = null
      seek(when)
      splitClip()
    },
    'S',
    when > t.start + 0.0001 && when < end(t) - 0.0001 && when <= 120,
  )
  action(t.reverse ? 'Restore direction' : 'Reverse clip', () => change(i, 'reverse', !t.reverse))
  action('Rename clip', () => {
    let name = prompt('Clip name', t.label)
    if (name?.trim()) change(i, 'label', name.trim())
  })
  divider()
  action('Copy', () => (clipboard = copyClips()), 'Ctrl C')
  action('Duplicate', () => duplicate(), 'Ctrl D')
  menuTrack(lanes.find(ids => ids.includes(i)))
  divider()
  action('Delete selection', removeClips, 'Del', true, 'danger')
}
function menuTimeline(e) {
  let time = at(e)
  heading(timeText(time))
  action('Play from here', () => {
    stop()
    range = null
    seek(time)
    play()
  })
  action(
    'Paste here',
    () => {
      stop()
      range = null
      seek(time)
      duplicate(true)
    },
    'Ctrl V',
    clipboard.length > 0,
  )
  action('Export range as WAV', extractRange, '', !!range)
  action(
    'Clear range',
    () => {
      stop()
      range = null
      marker()
      readout()
    },
    'Esc',
    !!range,
  )
  divider()
  action('Fit project', fit, 'F')
  action('Zoom in', () =>
    zoom(1.5, clamp(e.clientX - view.getBoundingClientRect().left - head(), 0, width())),
  )
  action('Zoom out', () => zoom(0.66))
}
function menuLibrary(row) {
  let item = row.soundItem,
    src = row.soundSrc
  heading(item?.title || src.split('/').pop())
  action('Preview / stop', () => {
    if (!item && audio.src.endsWith('src=' + encodeURIComponent(src)) && !audio.paused) stop()
    else row.querySelector('button').click()
  })
  action(item ? 'Save and add to project' : 'Add at playhead', () =>
    row.querySelector('button:last-child').click(),
  )
  if (item) {
    action('Open source', () => window.open(item.source, '_blank', 'noopener,noreferrer'))
    action('Copy source link', () => navigator.clipboard.writeText(item.source))
  } else {
    action('Copy filename', () => navigator.clipboard.writeText(src.split('/').pop()))
    action('Open library folder', () => send('folder', {}))
  }
}
document.addEventListener('contextmenu', e => {
  e.preventDefault()
  closeMenu()
  if (!p || drag || document.querySelector('dialog[open]')) return
  let target = e.target,
    c = target.closest('.clip'),
    strip = target.closest('.strip'),
    row = target.closest('#items .row,#items .remote')
  if (target.matches('input:not([type=range]):not([type=checkbox]),textarea')) menuEdit(target)
  else if (row) menuLibrary(row)
  else if (c) menuClip(c, e)
  else if (strip) {
    let ids = lanes[Array.from(document.querySelectorAll('.strip')).indexOf(strip)]
    sel = ids[0]
    selected = new Set(ids)
    highlight()
    heading(p.tracks[sel].label)
    menuTrack(ids)
    action('Focus track', focusSelected)
    action('Duplicate', () => duplicate())
    action('Delete track', removeClips, '', true, 'danger')
  } else if (target.closest('#viewport')) menuTimeline(e)
  else if (target.closest('#left')) {
    action('Search sounds', () => $('query').focus())
    action('Reset filters', resetFilters)
    action('Open library folder', () => send('folder', {}))
  } else {
    action('Undo', () => undo(), 'Ctrl Z', historyStack.length > 0)
    action('Redo', () => undo(true), 'Ctrl Y', redoStack.length > 0)
    action('Fit project', fit, 'F')
    action('Keyboard shortcuts', () => $('help').showModal(), '?')
  }
  popup.hidden = false
  popup.style.left = Math.max(4, Math.min(e.clientX, innerWidth - popup.offsetWidth - 6)) + 'px'
  popup.style.top = Math.max(4, Math.min(e.clientY, innerHeight - popup.offsetHeight - 6)) + 'px'
})
document.addEventListener(
  'pointerdown',
  e => {
    if (!popup.contains(e.target)) closeMenu()
  },
  true,
)
document.addEventListener(
  'scroll',
  e => {
    if (!popup.contains(e.target)) closeMenu()
  },
  true,
)
window.addEventListener('blur', closeMenu)
window.addEventListener('resize', closeMenu)
document.addEventListener(
  'keydown',
  e => {
    if (popup.hidden) return
    if (e.key === 'Escape') {
      e.stopImmediatePropagation()
      e.preventDefault()
      closeMenu()
      return
    }
    if (['ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault()
      e.stopImmediatePropagation()
      let buttons = [...popup.querySelectorAll('button:enabled')],
        i = buttons.indexOf(document.activeElement)
      buttons[(i + (e.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length]?.focus()
    } else if (e.key === 'Enter' && popup.contains(document.activeElement)) {
      e.preventDefault()
      e.stopImmediatePropagation()
      document.activeElement.click()
    } else closeMenu()
  },
  true,
)
