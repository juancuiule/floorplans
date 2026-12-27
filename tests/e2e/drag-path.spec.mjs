// Where a dragged piece ends up must not depend on what was rendered again on the
// way (docs/adr/0006). This plays random drags with the mouse twice: as the app does
// it, and with every item built again and extra frames drawn after every fifth move.
// Where every item is, where it is drawn and the guides must be the same after
// every move.
//
// It covers wall snapping, smart guides, Alt (no snapping), groups, turned pieces,
// supports with things on them, and undo. For a long hunt: DRAGS=200 SEED=7.
// PATH_LOG=<file> writes every position, to compare two versions of the app.
import { expect, test } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { furnished } from './furnished.mjs'
import { BASE_URL, idle, watchErrors } from './lib.mjs'
import { appUrl, layoutFile } from './space.mjs'

const DRAGS = Number(process.env.DRAGS ?? 10)
const SEED = Number(process.env.SEED ?? 1)
const STEPS = 10
const VIEWS = ['iso-balcony', 'iso-entry']

/** Repeats for a seed (mulberry32). */
function randomFrom(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** The drags of a seed. They are decided up front, so both runs move the mouse the same way. */
function plan(seed, items) {
  const random = randomFrom(seed)
  const pick = (list) => list[Math.floor(random() * list.length)]
  const between = (a, b) => a + random() * (b - a)
  const carriers = items.filter((i) => /standingDesk|bookshelf|sideboard|diningTable|blockShelf/.test(i.type))
  const kinds = [
    carriers,
    items.filter((i) => i.kind === 'artwork' || i.type === 'tvWall'),
    items.filter((i) => i.at[1] > 0.02 && !i.facing),
    items.filter((i) => i.groupId),
    items,
  ]
  /** On the floor, on a wall, or over another item. */
  const target = (wall) =>
    random() < 0.25
      ? pick(items).at
      : wall
        ? [between(2.7, 6.8), between(0.8, 2.2), wall === 'z+' ? 0 : 3]
        : [between(2.6, 6.9), 0, between(0.1, 2.9)]
  return Array.from({ length: DRAGS }, (_, n) => {
    const item = pick(kinds[n % kinds.length])
    return {
      id: item.id,
      to: [target(item.facing), target(item.facing)],
      alt: random() < 0.2,
      turn: random() < 0.3 ? pick([15, 90, 180]) : 0,
      undo: random() < 0.2,
    }
  })
}

/** Runs in the page: what the test needs to look at and to force. */
async function install() {
  const { requestShadowUpdate } = await import('/src/scene/shadows.ts')
  const { decor, edit, toScreen } = window.__edit
  /** Resolves once a few refreshes pass without a frame. */
  window.__settled = (quiet = 2) =>
    new Promise((done) => {
      let last = window.__frames
      let still = 0
      const look = () => {
        still = window.__frames === last ? still + 1 : 0
        last = window.__frames
        if (still >= quiet) done()
        else requestAnimationFrame(look)
      }
      requestAnimationFrame(look)
    })
  /** Every item built again from nothing, and the shadows with them. Not loaded: neither history nor saving sees it. */
  window.__redraw = async () => {
    const { items } = decor.getState()
    decor.setState({ loaded: false, items: [] })
    await window.__settled()
    decor.setState({ loaded: true, items })
    requestShadowUpdate(3)
    await window.__settled()
  }
  /** Where every item is, in the layout and on screen. */
  window.__where = () => {
    const drawn = {}
    window.__scene.traverse((o) => {
      if (o.userData.decorId)
        drawn[o.userData.decorId] = o.matrixWorld.elements.map((v) => Math.round(v * 1e6) / 1e6 + 0)
    })
    return {
      moving: decor.getState().movingId,
      items: Object.fromEntries(
        decor
          .getState()
          .items.map((i) => [i.id, JSON.stringify([i.at, i.rotation, i.facing, i.host, 'drawn', drawn[i.id]])]),
      ),
      guides: JSON.stringify(edit.getState().guides),
    }
  }
  window.__grip = (id) => {
    const i = decor.getState().items.find((x) => x.id === id)
    return i && toScreen([i.at[0], i.at[1] + (i.kind === 'furniture' && !i.facing ? i.size[1] * 0.6 : 0), i.at[2]])
  }
}

/** Plays the drags; returns the layout after every move. */
async function play(page, view, drags, redraw) {
  writeFileSync(layoutFile('test-drag-path'), JSON.stringify(furnished()))
  await page.goto(`${appUrl(BASE_URL)}&view=${view}&decor=test-drag-path&dims=0`)
  await page.waitForFunction(() => window.__edit?.decor.getState().items.length, null, { timeout: 60000 })
  await page.waitForLoadState('networkidle')
  await idle(page, { timeout: 60000 })
  await page.evaluate(install)
  let settles = 0
  const settle = async () => {
    await page.evaluate(() => window.__settled())
    if (redraw && settles++ % 5 === 0) await page.evaluate(() => window.__redraw())
  }
  const log = []
  for (const [n, d] of drags.entries()) {
    const targets = await page.evaluate((to) => to.map((p) => window.__edit.toScreen(p)), d.to)
    if (d.turn) await page.evaluate(([id, deg]) => window.__edit.decor.getState().rotateBy(id, deg), [d.id, d.turn])
    await settle()
    let from = await page.evaluate((id) => window.__grip(id), d.id)
    await page.mouse.move(...from)
    await page.mouse.down()
    if (!(await page.evaluate(() => window.__where().moving))) {
      await page.mouse.up() // something else is in front: nothing to drag
      continue
    }
    if (d.alt) await page.keyboard.down('Alt')
    for (const [leg, to] of targets.entries()) {
      for (let k = 1; k <= STEPS / 2; k++) {
        await page.mouse.move(...from.map((v, a) => v + ((to[a] - v) * k * 2) / STEPS))
        await settle()
        log.push({ drag: n, step: leg * (STEPS / 2) + k, ...(await page.evaluate(() => window.__where())) })
      }
      from = to
    }
    await page.mouse.up()
    if (d.alt) await page.keyboard.up('Alt')
    if (d.undo) await page.evaluate(() => window.__edit.decor.getState().undo())
    await settle()
    log.push({ drag: n, step: d.undo ? 'undone' : 'dropped', ...(await page.evaluate(() => window.__where())) })
  }
  return log
}

/** The moves where two logs differ, with the items that do. */
function differences(a, b) {
  const out = a.length === b.length ? [] : [`${a.length} moves against ${b.length}`]
  a.forEach((x, k) => {
    const y = b[k]
    if (!y) return
    const items = Object.keys({ ...x.items, ...y.items }).filter((id) => x.items[id] !== y.items[id])
    if (items.length || x.guides !== y.guides || x.moving !== y.moving)
      out.push(`drag ${x.drag} step ${x.step}: ${items.map((id) => `${id} ${x.items[id]} ${y.items[id]}`).join('; ')}`)
  })
  return out
}

for (const [v, view] of VIEWS.slice(0, process.env.DRAGS ? undefined : 1).entries())
  test(`a drag ends in the same place whatever was redrawn: ${view}`, async ({ page }) => {
    test.setTimeout(60_000 + DRAGS * 12_000)
    const errors = watchErrors(page)
    await page.route(/youtube-nocookie\.com/, (r) => r.fulfill({ contentType: 'text/html', body: '' }))
    const drags = plan(SEED * 1000 + v, furnished().items)
    const log = await play(page, view, drags, false)
    if (process.env.PATH_LOG) writeFileSync(`${process.env.PATH_LOG}-${view}.json`, JSON.stringify(log))
    const redrawn = await play(page, view, drags, true)
    const moved = new Set(log.filter((x, k) => k && x.items[drags[x.drag].id] !== log[k - 1].items[drags[x.drag].id]))
    console.log(`${view}: ${new Set(log.map((x) => x.drag)).size} drags, ${log.length} moves, ${moved.size} moved it`)
    expect(moved.size, 'moves that moved the piece').toBeGreaterThan(DRAGS * 2)
    expect(differences(log, redrawn)).toEqual([])
    expect(errors).toEqual([])
  })
