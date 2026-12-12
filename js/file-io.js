// ════════════════════════════════════════════════════════════
//  file-io.js: maps as files on disk
//
//  ⌘/Ctrl+S saves the open map to a .pathfinder file (JSON, the same
//  shape as Download JSON), ⌘/Ctrl+Shift+S saves it under a new name, and
//  ⌘/Ctrl+O opens one, as File, Import does. Where the browser can write
//  files (the File System Access API: Chrome, Edge, the installed app), a
//  map remembers the file it was saved to or opened from, so the next
//  ⌘/Ctrl+S writes that file again with no dialog, the way a desktop
//  diagram tool does. Elsewhere Save downloads the file instead.
//
//  A file dropped on the canvas opens through the same path, and so does
//  a file the installed app is opened with (the manifest's file_handlers,
//  read here through window.launchQueue).
//
//  The browser's own storage stays the map's working copy (autosave): a
//  file is a copy you keep, move between machines and put under version
//  control. Saving one counts as a backup (the pf:exported event).
// ════════════════════════════════════════════════════════════

import { state, ui, canvasMeta, serializeCanvas } from './state.js'
import { showToast } from './utils.js'
import { downloadText } from './neorgon-dom.js'
import { importText } from './ui-panels.js'
import { currentId } from './library.js'
import { modalDialogOpen } from './navigation.js'
import { IMPORT_ERRORS, showRefusal } from './interop.js'

/** The file extension a saved map takes. Its content is Pathfinder JSON. */
export const MAP_EXT = '.pathfinder'
const OPEN_TYPES = [{
  description: 'Pathfinder maps and diagrams',
  accept: {
    'application/json': ['.pathfinder', '.json', '.canvas'],
    'text/plain': ['.mmd', '.md', '.txt'],
  },
}]
const SAVE_TYPES = [{ description: 'Pathfinder map', accept: { 'application/json': [MAP_EXT] } }]

// The file each map was last saved to or opened from, by map id. Kept for
// the session: a handle cannot be put in localStorage, and asking again
// after a reload is what the browser would make us do anyway.
const handles = new Map()

export const canWriteFiles = () => typeof window.showSaveFilePicker === 'function'

/** The text a saved map holds: blocks as an array, as llms.txt documents. */
export function mapFileText() {
  const { meta } = serializeCanvas()
  return JSON.stringify({ blocks: Object.values(state.blocks), arrows: state.arrows, groups: state.groups, meta, savedAt: new Date().toISOString() }, null, 2)
}

/** A file name from the map's title: "Checkout 500s investigation.pathfinder". */
export function mapFileName(title = canvasMeta.title) {
  const base = String(title || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
  return (base || 'Untitled map') + MAP_EXT
}

export function linkedFile(id = currentId()) { return handles.get(id) || null }

function saved(name) {
  window.dispatchEvent(new CustomEvent('pf:exported', { detail: { kind: 'file' } }))
  showToast(`Saved to ${name}.`, 'success', 1800)
}

async function writeTo(handle) {
  const w = await handle.createWritable()
  await w.write(mapFileText())
  await w.close()
}

/**
 * Save the open map to a file. `as`: always ask where (Save as). Resolves
 * to the file's name, or null when nothing was written.
 */
export async function saveMapFile({ as = false } = {}) {
  if (ui.embed) return null
  if (!Object.keys(state.blocks).length) { showToast('Add a block first: there is nothing to save yet.', 'info', 2200); return null }
  const id = currentId()
  if (!canWriteFiles()) {
    const name = mapFileName()
    downloadText(mapFileText(), name, 'application/json')
    window.dispatchEvent(new CustomEvent('pf:exported', { detail: { kind: 'file' } }))
    showToast(`Downloaded ${name}.`, 'success', 1800)
    return name
  }
  let handle = as ? null : handles.get(id)
  try {
    if (handle && (await handle.queryPermission?.({ mode: 'readwrite' })) === 'denied') handle = null
    if (!handle) handle = await window.showSaveFilePicker({ suggestedName: mapFileName(), types: SAVE_TYPES, id: 'pathfinder-maps' })
    await writeTo(handle)
  } catch (err) {
    if (err?.name === 'AbortError') return null   // the person closed the dialog
    showRefusal(`Could not save the file. Try File, Export, Download JSON instead.`, 'error')
    return null
  }
  handles.set(id, handle)
  saved(handle.name)
  return handle.name
}

/**
 * Open a file as File, Import does. With the File System Access API the
 * map then remembers the file, so ⌘/Ctrl+S writes it back.
 */
export async function openMapFile() {
  if (ui.readOnly) return null
  if (typeof window.showOpenFilePicker !== 'function') {
    const input = document.getElementById('importFile')
    if (input) { input.value = ''; input.click() }
    return null
  }
  let handle
  try { [handle] = await window.showOpenFilePicker({ types: OPEN_TYPES, id: 'pathfinder-maps', multiple: false }) }
  catch (err) { return null }   // closed the dialog
  return openHandle(handle)
}

/** Open a file handle (the picker, a drop, the installed app's launch). */
export async function openHandle(handle) {
  let file
  try { file = await handle.getFile() } catch (_) { showRefusal(IMPORT_ERRORS.readFailed(), 'error'); return null }
  return openFile(file, handle)
}

/** Open a File object; `handle` (optional) is remembered for Save. */
export async function openFile(file, handle = null) {
  let text
  try { text = await file.text() } catch (_) { showRefusal(IMPORT_ERRORS.readFailed(), 'error'); return null }
  const r = await importText(text, file.name)
  // Only a file that became this map is this map's file: a merge put its
  // blocks into another one.
  if (r && handle && r.mode !== 'merge' && /\.(pathfinder|json)$/i.test(file.name)) handles.set(currentId(), handle)
  return r
}

// ── Dropping a file on the canvas ────────────────────────────

const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files')

function setupDrop() {
  const vp = document.getElementById('canvasViewport')
  if (!vp) return
  let depth = 0
  const show = on => vp.classList.toggle('file-drop', on)
  vp.addEventListener('dragenter', e => { if (!hasFiles(e) || ui.readOnly) return; depth++; show(true) })
  vp.addEventListener('dragleave', e => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) show(false) })
  vp.addEventListener('dragover', e => {
    if (!hasFiles(e) || ui.readOnly) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  })
  vp.addEventListener('drop', async e => {
    if (!hasFiles(e)) return
    e.preventDefault()
    depth = 0; show(false)
    if (ui.readOnly) return
    const item = [...(e.dataTransfer.items || [])].find(i => i.kind === 'file')
    // A handle, where the browser gives one, so ⌘/Ctrl+S writes the file back.
    let handle = null
    try { handle = item?.getAsFileSystemHandle ? await item.getAsFileSystemHandle() : null } catch (_) {}
    if (handle?.kind === 'file') { openHandle(handle); return }
    const file = e.dataTransfer.files?.[0]
    if (file) openFile(file)
  })
}

// ── The installed app opened with a file ─────────────────────

function setupLaunchQueue() {
  if (!('launchQueue' in window) || ui.embed) return
  window.launchQueue.setConsumer(params => {
    const handle = params?.files?.[0]
    if (handle) openHandle(handle)
  })
}

// ── Keys ─────────────────────────────────────────────────────

let wired = false
export function setupFiles() {
  if (wired) return
  wired = true
  document.addEventListener('keydown', e => {
    const mod = (e.metaKey || e.ctrlKey) && !e.altKey
    if (!mod || modalDialogOpen() || ui.embed) return
    const k = e.key.toLowerCase()
    // The browser's own Save page and Open file never help here: a saved
    // page is the app, not the map.
    if (k === 's') { e.preventDefault(); saveMapFile({ as: e.shiftKey }); return }
    if (k === 'o' && !e.shiftKey && !ui.readOnly) { e.preventDefault(); openMapFile() }
  })
  setupDrop()
  setupLaunchQueue()
}
