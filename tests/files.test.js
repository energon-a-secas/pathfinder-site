// ============================================================
//  files.test.js -- what a diagram tool is expected to have:
//  copy, cut, paste and duplicate for blocks (js/clipboard.js),
//  maps as files (js/file-io.js) and the installed, offline app
//  (js/offline.js, sw.js, site.webmanifest)
// ============================================================

import { describe, it, assert, cleanupMockEls } from './test-utils.js'
import { state, ui, selection, getUndoHistory, getRedoFuture, canvasMeta } from '../js/state.js'
import { DEFAULT_WIDTH, $ } from '../js/utils.js'
import { undo, deselectAll, setSelection } from '../js/render.js'
import { CARD_GAP } from '../js/layout.js'
import { clipPayload, clipText, parseClip, clipFrom, placeClip, pasteBlocks,
         duplicateBlocks, writeClip, CLIP_MIME } from '../js/clipboard.js'
import { mapFileName, mapFileText, MAP_EXT } from '../js/file-io.js'
import { readIncoming } from '../js/interop.js'
import { offlineWanted } from '../js/offline.js'
import { SHORTCUTS } from '../js/ui-panels.js'
import { fileMenuItems } from '../js/view-menu.js'

const H = 100

function reset() {
  cleanupMockEls()
  state.blocks = {}; state.arrows = []; state.groups = {}
  ui.readOnly = false
  getUndoHistory().length = 0; getRedoFuture().length = 0
  deselectAll()
  $.canvasRoot()?.querySelectorAll('.block').forEach(el => el.remove())
}

function block(id, type, x, y, extra = {}) {
  state.blocks[id] = { id, type, title: id, description: '', notes: '', x, y,
    actions: [], questions: [], docRef: null, width: null, color: null,
    collapsed: false, groupId: null, status: null, priority: null, ...extra }
}

// Whether two cards keep CARD_GAP apart, at the default card size.
const clear = (a, b) => a.x + DEFAULT_WIDTH + CARD_GAP <= b.x || b.x + DEFAULT_WIDTH + CARD_GAP <= a.x ||
  a.y + H + CARD_GAP <= b.y || b.y + H + CARD_GAP <= a.y

function noneOverlap() {
  const all = Object.values(state.blocks)
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const a = all[i], b = all[j]
    const hit = a.x < b.x + DEFAULT_WIDTH && a.x + DEFAULT_WIDTH > b.x && a.y < b.y + H && a.y + H > b.y
    if (hit) return `${a.title} (${a.x},${a.y}) on ${b.title} (${b.x},${b.y})`
  }
  return ''
}

function copyEvent() {
  const dt = new DataTransfer()
  const e = new ClipboardEvent('copy', { clipboardData: dt, cancelable: true })
  return { e, dt }
}

describe('files: copy and paste blocks', () => {
  it('a copy holds the blocks and only the connections between them, out of their frame', () => {
    reset()
    block('a', 'goal', 0, 0, { groupId: 'g' }); block('b', 'requirement', 400, 0); block('c', 'risk', 800, 0)
    state.arrows = [{ id: 'x', from: 'a', to: 'b' }, { id: 'y', from: 'b', to: 'c' }]
    const p = clipPayload(['a', 'b'])
    assert.deepEq(p.blocks.map(b => b.id), ['a', 'b'])
    assert.deepEq(p.arrows.map(a => a.id), ['x'], 'the connection to c stays behind')
    assert.eq(p.blocks[0].groupId, null, 'a copy leaves its frame')
    assert.eq(state.blocks.a.groupId, 'g', 'the original keeps it')
  })

  it('writes readable text beside the blocks: one "Type: Title" line each, details indented', () => {
    reset()
    block('a', 'goal', 0, 0, { title: 'Ship it', description: 'by Friday\nno regressions' }); block('b', 'risk', 400, 0, { title: 'Late' })
    assert.eq(clipText(clipPayload(['a', 'b'])), 'Goal: Ship it\n  by Friday\n  no regressions\nRisk: Late')
  })

  it('a copy event carries the blocks under their own type and plain text, and is the canvas\'s', () => {
    reset()
    block('a', 'goal', 0, 0, { title: 'Ship it' })
    setSelection(['a'])
    const { e, dt } = copyEvent()
    const p = writeClip(e)
    assert.ok(p && e.defaultPrevented, 'the page does not copy its own text')
    assert.eq(dt.getData('text/plain'), 'Goal: Ship it')
    assert.ok(parseClip(dt.getData(CLIP_MIME)), 'the blocks ride along')
    assert.ok(clipFrom({ data: dt }), 'and read back from the clipboard')
  })

  it('without the custom type, the kept copy is used only while the clipboard still holds its text', () => {
    reset()
    block('a', 'goal', 0, 0, { title: 'Ship it' })
    setSelection(['a'])
    writeClip(copyEvent().e)
    assert.ok(clipFrom({ text: 'Goal: Ship it' }), 'the same text: the blocks')
    assert.eq(clipFrom({ text: 'something copied elsewhere since' }), null, 'other text is pasted as notes')
    assert.eq(parseClip('{"kind":"other"}'), null)
    assert.eq(parseClip('not json'), null)
  })

  it('a paste adds fresh blocks and their connection, selected, as one undo step, on no card', () => {
    reset()
    block('a', 'goal', 0, 0); block('b', 'requirement', 400, 0)
    state.arrows = [{ id: 'x', from: 'a', to: 'b' }]
    const p = clipPayload(['a', 'b'])
    const fresh = pasteBlocks(p, { x: 200, y: 50 })   // right on top of the originals
    assert.eq(fresh.length, 2)
    assert.ok(fresh.every(id => !['a', 'b'].includes(id)), 'new ids')
    assert.eq(state.arrows.length, 2)
    const copy = state.arrows.find(a => a.id !== 'x')
    assert.ok(fresh.includes(copy.from) && fresh.includes(copy.to), 'the connection joins the copies')
    assert.deepEq([...selection.ids].sort(), [...fresh].sort(), 'the copies are selected')
    assert.eq(noneOverlap(), '', 'nothing lands on a card')
    assert.ok(fresh.every(id => clear(state.blocks[id], state.blocks.a) && clear(state.blocks[id], state.blocks.b)), 'CARD_GAP from every card')
    const dx = state.blocks[fresh[1]].x - state.blocks[fresh[0]].x
    assert.eq(dx, 400, 'the copies keep their shape')
    assert.eq(getUndoHistory().length, 1, 'one undo step')
    undo()
    assert.deepEq(Object.keys(state.blocks).sort(), ['a', 'b'])
    assert.eq(state.arrows.length, 1)
  })

  it('a paste of a damaged block skips it, and a view-only link pastes nothing', () => {
    reset()
    const p = { kind: 'pathfinder-clip', v: 1, blocks: [{ id: 'q', type: 'goal', title: 'ok', x: 0, y: 0 }, { nonsense: true }], arrows: [{ from: 'q', to: 'zz' }] }
    const fresh = placeClip(p, { x: 0, y: 0 })
    assert.eq(fresh.length, 1)
    assert.eq(state.arrows.length, 0, 'a connection to a block not pasted is dropped')
    ui.readOnly = true
    assert.deepEq(pasteBlocks(p, { x: 0, y: 0 }), [])
    ui.readOnly = false
  })

  it('duplicate copies the whole selection with its connections, beside it, as one undo step', () => {
    reset()
    block('a', 'goal', 0, 0); block('b', 'requirement', 400, 0)
    state.arrows = [{ id: 'x', from: 'a', to: 'b' }]
    const fresh = duplicateBlocks(['a', 'b'], { toast: false })
    assert.eq(fresh.length, 2)
    assert.eq(state.arrows.length, 2)
    assert.eq(noneOverlap(), '', 'the copies never land on a card')
    assert.eq(getUndoHistory().length, 1)
    undo()
    assert.eq(Object.keys(state.blocks).length, 2)
  })

  it('the shortcut sheet names copy, cut, paste, save and open', () => {
    const keys = SHORTCUTS.flatMap(g => g.keys.map(k => k[0]))
    ;['⌘/Ctrl + C / X / V', '⌘/Ctrl + S', '⌘/Ctrl + O', '⌘/Ctrl + D'].forEach(k => assert.ok(keys.includes(k), k))
  })
})

describe('files: maps as files', () => {
  it('names the file from the map\'s title, safely', () => {
    assert.eq(mapFileName('Checkout 500s: investigation'), 'Checkout 500s investigation' + MAP_EXT)
    assert.eq(mapFileName(''), 'Untitled map.pathfinder')
    assert.eq(mapFileName('a/b\\c?'), 'a b c.pathfinder')
  })

  it('a saved file opens again with every block and connection', () => {
    reset()
    block('a', 'goal', 0, 0, { title: 'Ship it' }); block('b', 'requirement', 400, 0, { criteria: ['works'] })
    state.arrows = [{ id: 'x', from: 'a', to: 'b' }]
    const prev = canvasMeta.title; canvasMeta.title = 'Saved map'
    const r = readIncoming(mapFileText())
    canvasMeta.title = prev
    assert.ok(!r.error, r.error)
    assert.eq(r.format, 'pathfinder')
    assert.eq(r.data.blocks.length, 2)
    assert.eq(r.data.arrows.length, 1)
    assert.eq(r.data.meta.title, 'Saved map')
  })

  it('File lists Save to file beside Import, each with its key', () => {
    const rows = fileMenuItems(document.getElementById('fileActions') || undefined, { readOnly: false }).filter(i => !i.type)
    if (!rows.length) return   // the test page has no header
    const save = rows.find(r => r.rowId === 'saveMapFile')
    assert.ok(save, 'Save to file is a File row')
    assert.match(save.shortcut, /S$/)
  })
})

describe('files: the installed, offline app', () => {
  it('registers its worker only on https, never on localhost', () => {
    assert.eq(offlineWanted({ protocol: 'http:', hostname: 'localhost' }), false)
    assert.eq(offlineWanted({ protocol: 'https:', hostname: 'localhost' }), false)
    assert.eq(offlineWanted({ protocol: 'https:', hostname: '127.0.0.1' }), false)
    assert.eq(offlineWanted({ protocol: 'http:', hostname: 'pathfinder.neorgon.com' }), false)
    assert.eq(offlineWanted({ protocol: 'https:', hostname: 'pathfinder.neorgon.com' }), 'serviceWorker' in navigator)
  })

  it('the manifest installs a standalone app that opens .pathfinder files', async () => {
    const m = await (await fetch('../site.webmanifest', { cache: 'no-store' })).json()
    assert.eq(m.display, 'standalone')
    assert.ok(m.id && m.start_url, 'an id and a start')
    const exts = (m.file_handlers || []).flatMap(h => Object.values(h.accept).flat())
    assert.ok(exts.includes(MAP_EXT), 'opens .pathfinder')
  })

  it('the worker goes to the network first and keeps nothing it should not', async () => {
    const sw = await (await fetch('../sw.js', { cache: 'no-store' })).text()
    assert.includes(sw, "fromNetwork(req, own).catch(() => fromCache(req))")
    assert.includes(sw, "req.method !== 'GET'")
    assert.notIncludes(sw, 'goatcounter')
  })
})
