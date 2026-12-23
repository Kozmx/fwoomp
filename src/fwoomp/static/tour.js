// Hands-on tutorial. Each step waits for the real action, and Next always works too.
// The rifle needs a connection on first launch, so the synthesized project is the fallback.
const TUTORIALS = ['Demo/Breakwater Rifle', 'Tutorial/Treasure Pickup']
const bodyLayer = () => p.tracks.find(t => ['Core', 'Body'].includes(t.label)) || p.tracks[0]
const trackSum = key => p.tracks.reduce((n, t) => n + (+t[key] || 0), 0)
const TOUR = [
  {
    at: '#play',
    title: 'Hear it first',
    text: () =>
      `This ${p.name === TUTORIALS[0] ? 'rifle shot' : 'sound'} is ${p.tracks.length} small sounds stacked on a timeline. Press Play, or tap Space.`,
    done: () => playing,
  },
  {
    at: () =>
      document.querySelectorAll('.strip')[
        lanes.findIndex(ids => ids.includes(p.tracks.indexOf(bodyLayer())))
      ],
    title: 'What does a layer do?',
    text: () =>
      `Mute “${bodyLayer()?.label}” with its M button and play again. The sound loses its punch. If muting a layer changes nothing, delete it.`,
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
  if (!localStorage.getItem('fwoomp_tour') && TUTORIALS.includes(p?.name)) startTour()
}
async function startTour(open = false) {
  let lesson = TUTORIALS.find(n => projData.projects.includes(n))
  if (open && lesson && !TUTORIALS.includes(p.name)) await save({ open: lesson }, false)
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
    el('p', '', typeof step.text === 'function' ? step.text() : step.text),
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
  let at = TOUR[tourStep].at,
    target = typeof at === 'function' ? at() : document.querySelector(at)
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
