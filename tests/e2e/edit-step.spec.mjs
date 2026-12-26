// One step of an edit (docs/adr/0006): it draws one frame, re-renders only the
// items it changed, and that one frame has everything in place: the shadows,
// a pendant's cord over a table that moved, the video over a TV.
import { expect, test } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { BASE_URL, idle } from './lib.mjs'
import { appUrl, layoutFile } from './space.mjs'

const finish = { body: '#c9a57a', metal: '#1d1d1d', fabric: '#e6e0d4' }
const furniture = (id, type, at, size, more = {}) => ({
  ...{ kind: 'furniture', id, type, at, rotation: 0, size, finish, options: {} },
  ...more,
})
const lamp = (id, type, at) => ({
  ...{ kind: 'lamp', id, type, at, rotation: 0 },
  ...{ on: true, brightness: 1, warmth: 2700, color: '#d8a23a' },
})
const image = JSON.parse(readFileSync(layoutFile(null), 'utf8')).items.find((i) => i.kind === 'artwork').image
const items = [
  furniture('table', 'diningTable', [6.2, 0, 1.9], [0.9, 0.74, 0.7]),
  lamp('on-table', 'table', [6.2, 0.74, 1.9]),
  lamp('pendant', 'pendant', [4.6, 2.6, 1.5]),
  furniture('chair', 'officeChair', [3.4, 0, 1.5], [0.66, 1.22, 0.66]),
  furniture('tv', 'tvWall', [5.4, 0.9, 3], [1.234, 0.701, 0.06], {
    ...{ facing: 'z-', host: 'side-kitchen' },
    options: { inches: 55, screen: 'youtube', youtube: 'https://youtu.be/dQw4w9WgXcQ', image: '' },
  }),
  {
    ...{ kind: 'artwork', id: 'art', image, title: '', size: { w: 0.4, h: 0.4 }, fit: 'cover' },
    ...{ frame: { style: 'thin', color: '#222222', mat: 0 }, at: [3.6, 1.6, 3], facing: 'z-', host: 'side-kitchen' },
  },
]

test.beforeEach(async ({ page }) => {
  writeFileSync(layoutFile('test-step'), JSON.stringify({ version: 1, items }))
  await page.route(/youtube-nocookie\.com/, (r) => r.fulfill({ contentType: 'text/html', body: '' }))
  await page.goto(`${appUrl(BASE_URL)}&view=iso-balcony&decor=test-step&dims=0`)
  await page.waitForFunction(() => (window.__frames ?? 0) > 0 && window.__edit?.decor.getState().items.length)
  await page.waitForTimeout(1000)
  await idle(page)
})

/** Runs one store action, waits until nothing draws any more and says how many frames it took. */
async function step(page, action, ...args) {
  const before = await page.evaluate(() => window.__frames)
  await page.evaluate(([a, args]) => window.__edit.decor.getState()[a](...args), [action, args])
  await idle(page)
  return (await page.evaluate(() => window.__frames)) - before
}

/** What the scene draws for an item: its meshes that are not hidden originals (see Merged), and the lowest point of each. */
const drawn = (page, id) =>
  page.evaluate((id) => {
    const meshes = []
    const bottoms = []
    window.__scene.traverse((o) => {
      if (o.userData.decorId !== id) return
      o.traverseVisible((m) => {
        if (!m.isMesh) return
        meshes.push(m.uuid)
        m.geometry.computeBoundingBox()
        bottoms.push(m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld).min.y)
      })
    })
    return { meshes, bottom: Math.min(...bottoms), cordEnd: Math.max(...bottoms) }
  }, id)

test('each change draws one frame, whatever it is', async ({ page }) => {
  // Undo selects what it changed, and the turn ring takes a frame of its own to appear.
  await step(page, 'select', 'chair')
  expect(await step(page, 'update', 'chair', { at: [3.6, 0, 1.6] }), 'move').toBe(1)
  expect(await step(page, 'undo'), 'undo').toBe(1)
  expect(await step(page, 'rotateBy', 'chair', 90), 'turn').toBe(1)
  expect(await step(page, 'update', 'table', { size: [0.8, 0.7, 0.7] }), 'resize').toBe(1)
  expect(await step(page, 'removeMany', ['chair']), 'delete').toBe(1)
})

test('moving a piece re-renders it and what it carries, and no other item', async ({ page }) => {
  const before = { pendant: await drawn(page, 'pendant'), rider: await drawn(page, 'on-table') }
  // A lamp merges its meshes again whenever it renders, so the same meshes mean it did not.
  await step(page, 'update', 'chair', { at: [3.6, 0, 1.6] })
  expect(await drawn(page, 'pendant')).toEqual(before.pendant)
  expect(await drawn(page, 'on-table')).toEqual(before.rider)
  await step(page, 'update', 'table', { at: [6.2, 0.1, 1.9] })
  expect((await drawn(page, 'on-table')).bottom, 'the lamp goes up with the table').toBeCloseTo(
    before.rider.bottom + 0.1,
    3,
  )
})

test('the one frame has everything in place', async ({ page }) => {
  // A table under the pendant: its cord gets longer, to hang low over it.
  const before = await drawn(page, 'pendant')
  await step(page, 'update', 'table', { at: [4.6, 0, 1.5] })
  expect(before.bottom).toBeCloseTo(1.95, 1)
  const { bottom, cordEnd } = await drawn(page, 'pendant')
  expect(bottom).toBeCloseTo(0.74 + 0.7, 1)
  expect(cordEnd - bottom, 'the cord reaches the 22 cm shade').toBeCloseTo(0.22, 2)

  // The video follows the TV in the same step.
  await step(page, 'update', 'tv', { at: [4.9, 1.1, 3] })
  const matrix = await page.locator('.tv-video').evaluate((e) => e.style.transform.match(/matrix3d\((.*)\)/)[1])
  const [x, y] = matrix.split(',').slice(12, 14).map(Number)
  expect(x).toBeCloseTo(4.9, 3)
  expect(y).toBeCloseTo(1.1 + 0.701 / 2, 1)
})

test('an image that arrives late gets its shadow', async ({ page }) => {
  let release
  const held = new Promise((r) => (release = r))
  await page.route(/late=1/, async (r) => {
    await held
    await r.continue()
  })
  await step(page, 'update', 'art', { image: `${image}?late=1` })
  release()
  await page.waitForTimeout(500)
  await idle(page)
  // A frame that draws the shadow maps has more draw calls than one that does not.
  const calls = () => page.evaluate(() => window.__stats.calls)
  const last = await calls()
  await page.evaluate(() => window.__invalidate())
  await idle(page)
  expect(last).toBeGreaterThan((await calls()) + 5)
})
