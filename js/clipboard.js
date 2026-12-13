// ════════════════════════════════════════════════════════════
//  clipboard.js: copy, cut, paste and duplicate for blocks
//
//  ⌘/Ctrl+C copies the selected blocks with the connections between
//  them, ⌘/Ctrl+X cuts them, ⌘/Ctrl+V puts them back at the pointer (or
//  the centre of the view) in the nearest free space, selected, as one
//  undo step. It works across maps and tabs, and from a view-only link
//  into your own map.
//
//  The clipboard carries two things: plain text (one "Type: Title" line
//  per block, its description indented under it), which reads sensibly
//  pasted into a chat, a doc or Pathfinder's own pasted notes; and the
//  blocks themselves, as a custom type on the same clipboard write. A
//  browser that drops the custom type (Safari across origins) is covered
//  by a copy kept in localStorage, used only while the clipboard's text is
//  still the text this copy wrote, so text copied elsewhere afterwards is
//  never pasted as stale blocks.
//
//  The browser's own copy and paste events drive it, never a keydown, so a
//  text selection anywhere on the page, a field being typed in, a menu or
//  a dialog keeps its own Cmd+C. Duplicate (⌘/Ctrl+D, the menus) shares
//  the paste path: copies land beside their originals, never on a card.
// ════════════════════════════════════════════════════════════

import { state, selection, ui } from './state.js'
import { TYPES, genId, showToast, DEFAULT_WIDTH } from './utils.js'
import { normalizeBlock, normalizeArrow } from './normalize.js'
import { snapshot } from './state.js'
import { mutateBlocks, setSelection, deleteBlocksBatch } from './render.js'
import { updateHint } from './canvas.js'
import { nearestFreeSpot, occupiedRects, blockSize } from './create.js'
import { CARD_GAP } from './layout.js'
import { isTyping, canvasHasFocus, modalDialogOpen, announce } from './navigation.js'
import { isMenuOpen } from './menu.js'

/** The clipboard type the blocks travel under. */
export const CLIP_MIME = 'application/x-pathfinder+json'
const CLIP_KEY = 'pathfinder-clip'
const CLIP_KIND = 'pathfinder-clip'

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`

// ── What a copy holds ────────────────────────────────────────

/**
 * The blocks `ids` and the connections running between them, as plain
 * data. Copies leave their frame: a frame is a deliberate grouping, and
 * one stretched over pasted cards would be a grouping nobody made.
 */
export function clipPayload(ids) {
  const live = ids.filter(id => state.blocks[id])
  const keep = new Set(live)
  return {
    kind: CLIP_KIND, v: 1,
    blocks: live.map(id => ({ ...JSON.parse(JSON.stringify(state.blocks[id])), groupId: null })),
    arrows: state.arrows.filter(a => keep.has(a.from) && keep.has(a.to)).map(a => JSON.parse(JSON.stringify(a))),
  }
}

/** The plain text a copy writes beside the blocks: "Goal: Ship it", details indented. */
export function clipText(payload) {
  return payload.blocks.map(b => {
    const label = TYPES[b.type]?.label || 'Note'
    const head = `${label}: ${(b.title || '').trim() || 'Untitled'}`
    const desc = String(b.description || '').trim()
    return desc ? head + '\n' + desc.split('\n').map(l => '  ' + l).join('\n') : head
  }).join('\n')
}

/** Read a payload back, or null when `raw` is not one. */
export function parseClip(raw) {
  try {
    const p = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!p || p.kind !== CLIP_KIND || !Array.isArray(p.blocks) || !p.blocks.length) return null
    return { kind: CLIP_KIND, v: 1, blocks: p.blocks, arrows: Array.isArray(p.arrows) ? p.arrows : [] }
  } catch (_) { return null }
}

function remember(payload, text) {
  try { localStorage.setItem(CLIP_KEY, JSON.stringify({ text, payload })) } catch (_) {}
}

/**
 * The blocks on a paste's clipboard: its custom type first, else the copy
 * kept in this browser while the clipboard's text is still what that copy
 * wrote. `text` alone (the canvas menu reads only text) checks the kept copy.
 */
export function clipFrom({ data = null, text = null } = {}) {
  let custom = null
  try { custom = data?.getData?.(CLIP_MIME) } catch (_) {}
  const fromCustom = custom ? parseClip(custom) : null
  if (fromCustom) return fromCustom
  const plain = text ?? (data?.getData?.('text/plain') || '')
  if (!plain) return null
  try {
    const kept = JSON.parse(localStorage.getItem(CLIP_KEY) || 'null')
    if (kept && kept.text === plain) return parseClip(kept.payload)
  } catch (_) {}
  return null
}

// ── Putting blocks on the map ────────────────────────────────

/**
 * Add a payload's blocks to the map, with fresh ids and their connections,
 * as one undo step. `at` (world px) is where the group's top left should
 * land, before the nearest free space is found for the group as a whole,
 * so a pasted flow keeps its shape. Returns the new ids.
 */
export function placeClip(payload, at, { undo = true } = {}) {
  if (ui.readOnly || !payload) return []
  const idOf = new Map()
  const blocks = []
  payload.blocks.forEach(raw => {
    const b = normalizeBlock(raw)
    if (!b) return
    const nid = genId()
    idOf.set(b.id, nid)
    blocks.push({ ...b, id: nid, groupId: null })
  })
  if (!blocks.length) return []
  if (undo) snapshot()
  const minX = Math.min(...blocks.map(b => b.x)), minY = Math.min(...blocks.map(b => b.y))
  const ox = Math.round((at?.x ?? minX) - minX), oy = Math.round((at?.y ?? minY) - minY)
  blocks.forEach(b => { b.x = Math.round(b.x + ox); b.y = Math.round(b.y + oy); state.blocks[b.id] = b })
  payload.arrows.forEach(raw => {
    const a = normalizeArrow(raw)
    if (!a || !idOf.has(a.from) || !idOf.has(a.to)) return
    state.arrows.push({ ...a, id: genId(), from: idOf.get(a.from), to: idOf.get(a.to) })
  })
  const fresh = blocks.map(b => b.id)
  // Rendered first, so the free space is found for the cards' real sizes.
  mutateBlocks(fresh, {}, { undo: false })
  settle(fresh)
  updateHint()
  setSelection(fresh)
  return fresh
}

// The group as a whole moves to the nearest place where no card of it
// lands within CARD_GAP of a card already there.
function settle(ids) {
  const rects = ids.map(id => { const b = state.blocks[id]; const s = blockSize(id); return { x: b.x, y: b.y, w: s.w || DEFAULT_WIDTH, h: s.h } })
  const x1 = Math.min(...rects.map(r => r.x)), y1 = Math.min(...rects.map(r => r.y))
  const x2 = Math.max(...rects.map(r => r.x + r.w)), y2 = Math.max(...rects.map(r => r.y + r.h))
  const spot = nearestFreeSpot(x1, y1, x2 - x1, y2 - y1, occupiedRects(ids), { gap: CARD_GAP, step: 20 })
  const dx = spot.x - x1, dy = spot.y - y1
  if (!dx && !dy) return
  ids.forEach(id => { const b = state.blocks[id]; b.x = Math.round(b.x + dx); b.y = Math.round(b.y + dy) })
  mutateBlocks(ids, {}, { undo: false })
}

/**
 * Duplicate blocks: copies beside the originals, with the connections
 * between them, selected, as one undo step. Returns the new ids.
 */
export function duplicateBlocks(ids, { toast = true } = {}) {
  const payload = clipPayload(ids)
  if (!payload.blocks.length || ui.readOnly) return []
  const minX = Math.min(...payload.blocks.map(b => b.x)), minY = Math.min(...payload.blocks.map(b => b.y))
  const fresh = placeClip(payload, { x: minX + 32, y: minY + 32 })
  if (fresh.length) {
    announce(`Duplicated ${plural(fresh.length, 'block')}`)
    if (toast && fresh.length > 1) showToast(`Duplicated ${fresh.length} blocks.`, 'success', 1400)
  }
  return fresh
}

// ── The browser's copy, cut and paste ────────────────────────

let pointer = null   // the last pointer position over the canvas, in world px
export function pointerWorld() { return pointer }

// Whether a copy or cut is the canvas's: blocks are selected, nothing is
// being typed, no text is selected on the page, and no menu or dialog has
// the keyboard.
function canvasClipboardTarget() {
  if (!selection.ids.size) return false
  if (isTyping() || modalDialogOpen() || isMenuOpen()) return false
  const sel = window.getSelection?.()
  if (sel && !sel.isCollapsed && String(sel).trim()) return false
  const ae = document.activeElement
  return canvasHasFocus() || !ae || ae === document.body
}

/** Write the selection to a copy event's clipboard. Returns the payload, or null. */
export function writeClip(e) {
  const payload = clipPayload([...selection.ids])
  if (!payload.blocks.length) return null
  const text = clipText(payload)
  try {
    e.clipboardData.setData('text/plain', text)
    e.clipboardData.setData(CLIP_MIME, JSON.stringify(payload))
  } catch (_) {}
  e.preventDefault()
  remember(payload, text)
  return payload
}

/** Paste blocks from a clipboard; returns the new ids (none when it held no blocks). */
export function pasteBlocks(payload, at = null) {
  if (!payload || ui.readOnly) return []
  const here = at || pointer || centreOfView()
  // Centred on where they land, so a paste at the pointer surrounds it.
  const xs = payload.blocks.map(b => +b.x || 0), ys = payload.blocks.map(b => +b.y || 0)
  const w = Math.max(...xs) - Math.min(...xs) + DEFAULT_WIDTH
  const h = Math.max(...ys) - Math.min(...ys) + 100
  const fresh = placeClip(payload, { x: here.x - w / 2, y: here.y - h / 2 })
  if (fresh.length) {
    announce(`Pasted ${plural(fresh.length, 'block')}`)
    showToast(`Pasted ${plural(fresh.length, 'block')}.`, 'success', 1400)
  }
  return fresh
}

let centreOfView = () => ({ x: 0, y: 0 })

let wired = false
/** Wire copy, cut and pointer tracking. `centre()` gives the view's centre in world px. */
export function setupClipboard({ centre, toWorld } = {}) {
  if (wired) return
  wired = true
  if (centre) centreOfView = centre
  const vp = document.getElementById('canvasViewport')
  vp?.addEventListener('pointermove', e => {
    if (!toWorld) return
    const r = vp.getBoundingClientRect()
    pointer = toWorld(e.clientX - r.left, e.clientY - r.top)
  }, { passive: true })
  vp?.addEventListener('pointerleave', () => { pointer = null })

  document.addEventListener('copy', e => {
    if (!canvasClipboardTarget()) return
    const p = writeClip(e)
    if (!p) return
    announce(`Copied ${plural(p.blocks.length, 'block')}`)
    showToast(`Copied ${plural(p.blocks.length, 'block')}${p.arrows.length ? ` and ${plural(p.arrows.length, 'connection')}` : ''}.`, 'success', 1400)
  })
  document.addEventListener('cut', e => {
    if (ui.readOnly || !canvasClipboardTarget()) return
    const p = writeClip(e)
    if (!p) return
    // Its toast says what went and offers Undo.
    deleteBlocksBatch([...selection.ids], { verb: 'Cut' })
    document.getElementById('canvasViewport')?.focus({ preventScroll: true })
  })
}
