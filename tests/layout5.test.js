// ============================================================
//  layout5.test.js -- laying a map out by hand: card widths
//  (js/resize.js), locked positions (js/lock.js), and Align and
//  Distribute from the keyboard (ALIGN_KEYS in js/align.js)
// ============================================================

import { describe, it, assert, cleanupMockEls } from './test-utils.js'
import { state, ui, getUndoHistory, getRedoFuture, GRID } from '../js/state.js'
import { DEFAULT_WIDTH, $, getBlockEl } from '../js/utils.js'
import { undo, deselectAll, setSelection, renderBlock } from '../js/render.js'
import { normalizeBlock } from '../js/normalize.js'
import { toggleLock, movable, wouldLock } from '../js/lock.js'
import { fitWidth, dragWidths, stepWidths, resetWidths, MIN_WIDTH, MAX_WIDTH } from '../js/resize.js'
import { planAlign, planDistribute, ALIGN_KEYS } from '../js/align.js'
import { nudgeSelection } from '../js/navigation.js'
import { SHORTCUTS } from '../js/ui-panels.js'
import { blockMenuItems } from '../js/context-menu.js'

function reset() {
  cleanupMockEls()
  state.blocks = {}; state.arrows = []; state.groups = {}
  ui.readOnly = false; ui.snapToGrid = false
  getUndoHistory().length = 0; getRedoFuture().length = 0
  deselectAll()
  $.canvasRoot()?.querySelectorAll('.block').forEach(el => el.remove())
}
function block(id, x, y, extra = {}) {
  state.blocks[id] = { id, type: 'goal', title: id, description: '', notes: '', x, y,
    actions: [], questions: [], docRef: null, width: null, color: null,
    collapsed: false, groupId: null, status: null, priority: null, ...extra }
}

describe('layout5: card widths', () => {
  it('a width is whole pixels in range, a grid multiple while snapping', () => {
    assert.eq(fitWidth(300.4, false), 300)
    assert.eq(fitWidth(10, false), MIN_WIDTH)
    assert.eq(fitWidth(9000, false), MAX_WIDTH)
    assert.eq(fitWidth(300, true) % GRID, 0)
  })

  it('a drag grows every card of a selection by the same amount', () => {
    const w = dragWidths(new Map([['a', 200], ['b', 300]]), 40, false)
    assert.eq(w.get('a'), 240); assert.eq(w.get('b'), 340)
  })

  it('[ and ] step the width, a burst is one undo step, and a locked card keeps its width', () => {
    reset()
    block('a', 0, 0); block('b', 400, 0, { locked: true })
    stepWidths(['a', 'b'], 1); stepWidths(['a', 'b'], 1)
    assert.eq(state.blocks.a.width, DEFAULT_WIDTH + 40)
    assert.eq(state.blocks.b.width, null, 'locked')
    assert.eq(getUndoHistory().length, 1, 'one step for the burst')
    undo()
    assert.eq(state.blocks.a.width || DEFAULT_WIDTH, DEFAULT_WIDTH)
  })

  it('the handle\'s double-click puts the default width back, one undo step', () => {
    reset()
    block('a', 0, 0, { width: 360 })
    assert.eq(resetWidths(['a']), 1)
    assert.eq(state.blocks.a.width, null)
    assert.eq(resetWidths(['a']), 0, 'nothing to do the second time')
    assert.eq(getUndoHistory().length, 1)
  })
})

describe('layout5: locked positions', () => {
  it('a lock is kept through a save and dropped when false', () => {
    assert.eq(normalizeBlock({ id: 'a', type: 'goal', locked: true }).locked, true)
    assert.ok(!('locked' in normalizeBlock({ id: 'a', type: 'goal', locked: false })))
  })

  it('toggles as one undo step: locks all unless all are locked, and the card says so', () => {
    reset()
    block('a', 0, 0); block('b', 400, 0, { locked: true })
    assert.ok(wouldLock(['a', 'b']))
    toggleLock(['a', 'b'])
    assert.ok(state.blocks.a.locked && state.blocks.b.locked)
    const el = getBlockEl('a')
    assert.ok(el.classList.contains('locked'))
    assert.ok(el.querySelector('.block-lock-badge'), 'a lock in the header')
    assert.ok(!el.querySelector('.block-resize-handle'), 'no width handle')
    assert.eq(getUndoHistory().length, 1)
    toggleLock(['a', 'b'])
    assert.ok(!('locked' in state.blocks.a), 'unlocking removes the field')
    assert.deepEq(movable(['a', 'b']), ['a', 'b'])
  })

  it('the arrow keys leave a locked card where it is', () => {
    reset()
    block('a', 0, 0, { locked: true }); block('b', 400, 0)
    setSelection(['a', 'b'])
    nudgeSelection('right')
    assert.eq(state.blocks.a.x, 0, 'locked')
    assert.eq(state.blocks.b.x, 401, 'moved')
  })

  it('Align lines the rest up with a locked card, which stays put', () => {
    reset()
    block('a', 100, 0, { locked: true }); block('b', 0, 300); block('c', 50, 600)
    ;['a', 'b', 'c'].forEach(renderBlock)
    const plan = planAlign(['a', 'b', 'c'], 'left')
    assert.eq(plan.get('a').x, 100)
    assert.eq(plan.get('b').x, 100, 'to the locked card, not the leftmost')
    assert.eq(plan.get('c').x, 100)
  })

  it('Distribute keeps a locked card in place', () => {
    reset()
    block('a', 0, 0); block('b', 100, 0, { locked: true }); block('c', 900, 0)
    ;['a', 'b', 'c'].forEach(renderBlock)
    assert.eq(planDistribute(['a', 'b', 'c'], 'h').get('b').x, 100)
  })

  it('the block menu offers Lock position with its key', () => {
    reset()
    block('a', 0, 0)
    const row = blockMenuItems('a').find(i => i && i.ctx === 'lock')
    assert.ok(row, 'a Lock position row')
    assert.eq(row.label, 'Lock position')
    assert.match(row.shortcut, /L$/)
  })
})

describe('layout5: Align and Distribute keys', () => {
  it('every align mode and both distributions have one key, and the sheet names them', () => {
    const kinds = Object.values(ALIGN_KEYS).map(k => k.join(':')).sort()
    assert.deepEq(kinds, ['align:bottom', 'align:hcenter', 'align:left', 'align:right', 'align:top', 'align:vcenter', 'distribute:h', 'distribute:v'])
    const keys = SHORTCUTS.flatMap(g => g.keys.map(k => k[0]))
    ;['[ / ]', '⌘/Ctrl + Shift + L', 'Alt + Shift + A / D / W / S', 'Alt + Shift + H / V', 'Alt + Shift + [ / ]'].forEach(k => assert.ok(keys.includes(k), k))
  })
})
