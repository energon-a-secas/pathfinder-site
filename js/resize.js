// ════════════════════════════════════════════════════════════
//  resize.js: a card's width
//
//  Cards size their height to what they hold (the lines are routed to
//  that height), so a person sets the width: by the handle at the card's
//  bottom right corner (events.js), which resizes every selected card by
//  the same amount when the card is part of a selection, snaps to the grid
//  while snapping is on, and goes back to the default width on a
//  double-click; or by [ and ] on the keyboard, 20px a press (a grid step
//  while snapping), Shift for 60px. Locked cards keep their width.
// ════════════════════════════════════════════════════════════

import { state, ui, GRID, snapshotOnce } from './state.js'
import { DEFAULT_WIDTH, clamp, getBlockEl } from './utils.js'
import { mutateBlocks } from './render.js'
import { announce } from './navigation.js'
import { movable } from './lock.js'

export const MIN_WIDTH = 140
export const MAX_WIDTH = 500
const STEP = 20, BIG_STEP = 60

export const widthOf = id => state.blocks[id]?.width || DEFAULT_WIDTH

/** A width a card may take: whole pixels in range, a grid multiple while snapping. */
export function fitWidth(w, snapping = ui.snapToGrid) {
  const snapped = snapping ? Math.round(w / GRID) * GRID : Math.round(w)
  return clamp(snapped, MIN_WIDTH, MAX_WIDTH)
}

/**
 * Widths for a drag of `dx` world px from `start` (Map id -> width): each
 * card grows by the same amount, so a selection keeps its differences.
 */
export function dragWidths(start, dx, snapping = ui.snapToGrid) {
  const out = new Map()
  start.forEach((w, id) => out.set(id, fitWidth(w + dx, snapping)))
  return out
}

/** Write widths straight to the cards during a drag (no undo, no save). */
export function paintWidths(widths) {
  widths.forEach((w, id) => {
    const b = state.blocks[id]; if (!b) return
    b.width = w
    const el = getBlockEl(id)
    if (el) el.style.width = w + 'px'
  })
}

/** Back to the default width, one undo step. Returns how many changed. */
export function resetWidths(ids) {
  const live = movable(ids).filter(id => state.blocks[id].width != null && state.blocks[id].width !== DEFAULT_WIDTH)
  if (ui.readOnly || !live.length) return 0
  mutateBlocks(live, { width: null })
  announce(`Width reset to ${DEFAULT_WIDTH} pixels`)
  return live.length
}

let burst = 0, last = { t: 0, key: '' }
/**
 * Narrower (-1) or wider (+1) by a step, for the keyboard. Presses in a
 * quick burst on one selection are one undo step, as nudging is.
 */
export function stepWidths(ids, dir, big = false) {
  const live = movable(ids)
  if (ui.readOnly || !live.length) return 0
  const step = ui.snapToGrid ? GRID * (big ? 3 : 1) : (big ? BIG_STEP : STEP)
  const next = new Map(live.map(id => [id, fitWidth(widthOf(id) + dir * step)]))
  const changed = live.filter(id => next.get(id) !== widthOf(id))
  if (!changed.length) { announce(dir > 0 ? `Widest is ${MAX_WIDTH} pixels` : `Narrowest is ${MIN_WIDTH} pixels`); return 0 }
  const key = live.slice().sort().join(',')
  const now = performance.now()
  if (now - last.t > 1000 || last.key !== key) burst++
  last = { t: now, key }
  snapshotOnce('width:' + burst)
  mutateBlocks(changed, b => ({ width: next.get(b.id) }), { undo: false })
  announce(changed.length === 1 ? `Width ${next.get(changed[0])} pixels` : `${changed.length} blocks ${dir > 0 ? 'wider' : 'narrower'}`)
  return changed.length
}
