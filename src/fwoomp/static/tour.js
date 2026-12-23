// Hands-on tutorial. Each step waits for the real action, and Next always works too.
const TUTORIAL = 'Tutorial/Treasure Pickup'
const trackSum = key => p.tracks.reduce((n, t) => n + (+t[key] || 0), 0)
const TOUR = [
  {
    at: '#play',
    title: 'Hear it first',
    text: 'This treasure pickup is six small sounds stacked on a timeline. Press Play, or tap Space.',
    done: () => playing,
  },
  {
    at: '#lanes .lane:nth-child(3) .strip',
    title: 'What does a layer do?',
    text: 'Mute “Body” with its M button and play again. The pickup loses its weight. If muting a layer changes nothing, delete it.',
    done: s => p.tracks.some((t, i) => t.mute !== s.tracks[i]?.mute),
  },
  {
    at: '#lanes .clip',
    title: 'Timing is the design',
    text: 'Drag any clip left or right. A few milliseconds decide whether layers read as one hit or two. Ctrl + Z brings it back.',
    done: s =>
      p.tracks.length === s.tracks.length && trackSum('start') !== s.tracks.reduce((n, t) => n + t.start, 0),
  },
  {
    at: '#items',
    title: 'Add your own layer',
    text: 'Press ▶ to preview and ＋ to add at the playhead. You can also drop your own audio files anywhere in this window.',
    done: s => p.tracks.length > s.tracks.length,
  },
  {
    at: '#props',
    title: 'Shape the clip',
    text: 'Pitch, fades, low-pass and echo for the selected clip live here. Lower the pitch and it sounds bigger. Press E for the full EQ.',
    done: s =>
      ['pitch', 'cut', 'echo', 'db', 'fade', 'attack', 'pan'].some(
        k => trackSum(k) !== s.tracks.reduce((n, t) => n + (+t[k] || 0), 0),
      ),
  },
  {
    at: '#exportBtn',
    title: 'Ship it',
    text: 'Export makes variations so repeats do not sound robotic, builds seamless loops, and writes a credits file. Open it and try “Audition in a row”.',
    done: () => $('exportDialog').open,
  },
]
const tourBox = el('div')
tourBox.id = 'tour'
tourBox.hidden = true
tourBox.setAttribute('role', 'dialog')
tourBox.setAttribute('aria-label', 'Tutorial')
const tourRing = el('div')
tourRing.id = 'tourRing'
tourRing.hidden = true
document.body.append(tourRing, tourBox)
let tourStep = -1,
  tourBase,
  tourTimer

function maybeStartTour() {
  if (!localStorage.getItem('fwoomp_tour') && p?.name === TUTORIAL) startTour()
}
async function startTour(open = false) {
  if (open && p.name !== TUTORIAL && projData.projects.includes(TUTORIAL))
    await save({ open: TUTORIAL }, false)
  if (site !== 'Local') switchTo('Local')
  showStep(0)
}
function endTour() {
  tourStep = -1
  clearInterval(tourTimer)
  tourBox.hidden = tourRing.hidden = true
  try {
    localStorage.setItem('fwoomp_tour', 'done')
  } catch {}
}
function showStep(i) {
  if (i >= TOUR.length) {
    endTour()
    note('Tutorial finished. Reopen it any time from the header.')
    return
  }
  tourStep = i
  tourBase = structuredClone(p)
  let step = TOUR[i],
    row = el('div', 'tools'),
    next = button(i === TOUR.length - 1 ? 'Finish' : 'Next', () => showStep(i + 1), 'act')
  next.id = 'tourNext'
  row.append(button('Skip', endTour), el('span', 'gap'))
  if (i) row.append(button('Back', () => showStep(i - 1)))
  row.append(next)
  tourBox.replaceChildren(
    el('small', 'tourCount', `${i + 1} of ${TOUR.length}`),
    el('b', '', step.title),
    el('p', '', step.text),
    row,
  )
  tourBox.classList.remove('done')
  tourBox.hidden = tourRing.hidden = false
  placeTour()
  clearInterval(tourTimer)
  tourTimer = setInterval(() => {
    placeTour()
    if (!drag && !busy && !tourBox.classList.contains('done') && step.done(tourBase)) {
      tourBox.classList.add('done')
      tourBox.querySelector('.tourCount').textContent = '✓ Got it'
    }
  }, 200)
}
function placeTour() {
  let target = document.querySelector(TOUR[tourStep].at)
  // Modal dialogs cover the page, so step aside until they close.
  let covered = !target || !!document.querySelector('dialog[open]')
  tourRing.hidden = covered
  tourBox.style.visibility = covered && target ? 'hidden' : ''
  if (covered) return
  let r = target.getBoundingClientRect(),
    pad = 5,
    w = tourBox.offsetWidth,
    h = tourBox.offsetHeight
  Object.assign(tourRing.style, {
    left: r.left - pad + 'px',
    top: r.top - pad + 'px',
    width: r.width + pad * 2 + 'px',
    height: r.height + pad * 2 + 'px',
  })
  let x = r.right + 18,
    y = r.top
  if (x + w > innerWidth - 10) x = r.left - w - 18
  if (r.width > innerWidth * 0.4 || x < 10 || r.bottom < innerHeight * 0.2) {
    x = r.left
    y = r.bottom + 16
  }
  tourBox.style.left = clamp(x, 10, innerWidth - w - 10) + 'px'
  tourBox.style.top = clamp(y, 10, innerHeight - h - 10) + 'px'
}
