// Opening a plan (docs/adr/0006): no frames beyond the ones something asked
// for, and whatever arrives late (images, on a slow connection) still gets
// drawn, with its shadow, exactly as if it had been there from the start.
import { expect, test } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { BASE_URL, idle, watchErrors } from './lib.mjs'
import { appUrl, layoutFile } from './space.mjs'

const url = (decor, view = 'iso-balcony') => `${appUrl(BASE_URL)}&view=${view}&decor=${decor}&dims=0`
const ready = (page) => page.waitForFunction(() => window.__ready?.(), null, { timeout: 30000 })
const frames = (page) => page.evaluate(() => window.__frames)

/** How many color values differ visibly between two screenshots (the GPU rounds a few pixels by 1/255 from run to run). */
const difference = (page, a, b) =>
  page.evaluate(
    async (pngs) => {
      const [x, y] = await Promise.all(
        pngs.map(async (png) => {
          const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob())
          const g = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')
          g.drawImage(bitmap, 0, 0)
          return g.getImageData(0, 0, bitmap.width, bitmap.height)
        }),
      )
      return x.data.filter((v, i) => Math.abs(v - y.data[i]) > 8).length
    },
    [a, b].map((png) => png.toString('base64')),
  )

test('opening draws only the frames something asked for', async ({ page }) => {
  writeFileSync(layoutFile('test-opening'), readFileSync('tests/e2e/fixtures/desk-and-wardrobe.json', 'utf8'))
  // From inside no wall is in the way, so none fades.
  await page.goto(url('test-opening', 'from-entry'))
  await ready(page)
  await idle(page)
  // About six, the catch-up frame included.
  expect(await frames(page), 'frames drawn to open').toBeLessThanOrEqual(12)
})

test('a change that forgot to ask for a frame shows up after the opening', async ({ page }) => {
  writeFileSync(layoutFile('test-opening'), readFileSync('tests/e2e/fixtures/desk-and-wardrobe.json', 'utf8'))
  await page.goto(url('test-opening', 'from-entry'))
  // The moment the opening goes quiet, before its catch-up frame, hide everything and tell nobody.
  const before = await page.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms))
    let last
    do {
      last = window.__frames
      await wait(300)
    } while (!window.__decor?.getState().loaded || !last || window.__frames !== last)
    window.__scene.traverse((o) => o.isMesh && o.layers.disableAll())
    return { frames: window.__frames, calls: window.__stats.calls }
  })
  await ready(page)
  await idle(page)
  expect(await frames(page), 'one catch-up frame').toBe(before.frames + 1)
  expect(await page.evaluate(() => window.__stats.calls), 'it drew the change').toBeLessThan(before.calls / 2)
})

test('images that arrive late, or never, still end in a finished picture', async ({ page }) => {
  const errors = watchErrors(page)
  const layout = JSON.parse(readFileSync(layoutFile(null), 'utf8'))
  // Its hands move between one picture and the next.
  layout.items = layout.items.filter((i) => i.type !== 'stationClock')
  const art = layout.items.filter((i) => i.kind === 'artwork')
  expect(art.length).toBeGreaterThan(10)
  writeFileSync(layoutFile('test-opening'), JSON.stringify(layout))
  const picture = async () => {
    await idle(page)
    return page.locator('canvas').first().screenshot()
  }

  await page.goto(url('test-opening'))
  await ready(page)
  const prompt = await picture()

  let release
  const held = new Promise((r) => (release = r))
  const hold = async (route) => {
    await held
    await route.continue()
  }
  await page.route('**/artwork/**', hold)
  await page.goto(url('test-opening'))
  await page.waitForFunction(() => window.__decor?.getState().loaded && (window.__frames ?? 0) > 0)
  const early = await picture()
  expect(await difference(page, early, prompt), 'no artwork yet').toBeGreaterThan(1000)
  expect(await page.evaluate(() => window.__ready()), 'not ready while images load').toBe(false)
  release()
  await ready(page)
  expect(await difference(page, await picture(), prompt), 'the same picture once they are in').toBe(0)
  expect(errors).toEqual([])

  await page.unroute('**/artwork/**', hold)
  const lost = new URL(art[0].image, BASE_URL).pathname
  await page.route(
    (u) => u.pathname === lost,
    (route) => route.abort(),
  )
  await page.goto(url('test-opening'))
  await ready(page)
  expect(await difference(page, await picture(), early), 'the other images are in').toBeGreaterThan(1000)
})
