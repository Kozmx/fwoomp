// Bring your own files in: a file picker, or drag and drop anywhere in the window.
const fileInput = el('input')
Object.assign(fileInput, { type: 'file', multiple: true, accept: '.wav,.ogg,.flac,.mp3', hidden: true })
fileInput.id = 'fileInput'
document.body.append(fileInput)
fileInput.onchange = () => {
  importFiles([...fileInput.files])
  fileInput.value = ''
}
function pickFiles() {
  fileInput.click()
}

// `start` is a time on the timeline, or null to only add the files to the library.
async function importFiles(files, start = null) {
  if (!files.length) return
  let added = [],
    failed = []
  for (let [i, file] of files.entries()) {
    note(`Importing ${i + 1} of ${files.length} · ${file.name}`)
    try {
      let r = await fetch('/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) },
        body: file,
      })
      let data = await r.json()
      if (!r.ok) throw Error(data.error)
      db[data.src] = data.duration
      added.push(data.src)
    } catch (e) {
      failed.push(file.name + ': ' + e.message)
    }
  }
  if (site !== 'Local') switchTo('Local')
  fillCollections()
  list()
  let message = `Imported ${added.length} ${added.length === 1 ? 'sound' : 'sounds'} into Library/Imported`
  if (added.length && start !== null) {
    if (p.tracks.length + added.length > 64) failed.push('Maximum of 64 clips, so nothing was placed.')
    else {
      selected.clear()
      sel = p.tracks.length
      if (await save({ ...p, tracks: [...p.tracks, ...added.map(src => ({ src, start }))] })) reveal()
    }
  }
  note(failed.length ? failed.join(' · ') : message)
}

const dropVeil = el('div', '', 'Drop to import · on the timeline to place it there')
dropVeil.id = 'dropVeil'
dropVeil.hidden = true
document.body.append(dropVeil)
const hasFiles = e => e.dataTransfer?.types.includes('Files')
document.addEventListener('dragover', e => {
  if (!hasFiles(e)) return
  e.preventDefault()
  dropVeil.hidden = false
})
document.addEventListener('dragleave', e => {
  if (!e.relatedTarget) dropVeil.hidden = true
})
document.addEventListener('drop', e => {
  dropVeil.hidden = true
  if (!hasFiles(e)) return
  e.preventDefault()
  importFiles([...e.dataTransfer.files], p && view.contains(e.target) ? dropTime(e) : null)
})
