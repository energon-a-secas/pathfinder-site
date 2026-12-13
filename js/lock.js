// ════════════════════════════════════════════════════════════
//  lock.js: a card's position, locked
//
//  A locked card stays where it is: a drag, a nudge, a resize, Align,
//  Distribute, a frame being dragged and Tidy all leave it in place. It
//  can still be selected, edited, connected, copied and deleted: the lock
//  is about the layout, not the content, so a card you anchored a layout
//  on cannot be knocked out of place by a stray drag.
//
//  ⌘/Ctrl+Shift+L and Lock position (the Appearance group of the block
//  and selection menus, so the palette and the inspector's More list it
//  too) toggle it, as one undo step. In a selection the toggle locks all
//  of them unless every one is locked already.
// ════════════════════════════════════════════════════════════

import { state, ui } from './state.js'
import { showToast } from './utils.js'
import { mutateBlocks } from './render.js'
import { announce } from './navigation.js'

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`

export const isLocked = id => !!state.blocks[id]?.locked

/** The blocks of `ids` that may move (exist and are not locked). */
export const movable = ids => ids.filter(id => state.blocks[id] && !state.blocks[id].locked)

/** Whether a toggle on `ids` would lock (true) or unlock (false) them. */
export const wouldLock = ids => ids.some(id => state.blocks[id] && !state.blocks[id].locked)

/**
 * Lock or unlock `ids` (`lock` omitted: lock unless all are locked), as
 * one undo step. Returns how many changed.
 */
export function toggleLock(ids, lock = wouldLock(ids)) {
  if (ui.readOnly) return 0
  const live = ids.filter(id => state.blocks[id] && !!state.blocks[id].locked !== lock)
  if (!live.length) return 0
  // `locked` is written only while true, like every optional field.
  mutateBlocks(live, lock ? { locked: true } : { locked: undefined })
  live.forEach(id => { if (!lock) delete state.blocks[id].locked })
  const what = live.length === 1 ? `"${(state.blocks[live[0]].title || 'Untitled').slice(0, 40)}"` : plural(live.length, 'block')
  const msg = lock ? `Locked ${what} in place.` : `Unlocked ${what}.`
  announce(msg)
  showToast(msg, 'success', 1600)
  return live.length
}

// A drag on a locked card says why nothing moves, once per press.
let saidAt = 0
export function sayLocked() {
  const now = Date.now()
  if (now - saidAt < 1500) return
  saidAt = now
  showToast('This block is locked in place. Unlock it with ⌘/Ctrl+Shift+L or the right-click menu.', 'info', 2600)
}
