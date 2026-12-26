// Opening a plan (docs/adr/0006): no frames beyond the ones something asked
// for, and whatever arrives late (images, on a slow connection) still gets
// drawn, with its shadow, exactly as if it had been there from the start.
import { expect, test } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { BASE_URL, idle, watchErrors } from './lib.mjs'
import { appUrl, layoutFile } from './space.mjs'

const url = (decor) => `${appUrl(BASE_URL)}&view=iso-balcony&decor=${decor}&dims=0`
const ready = (page) => page.waitForFunction(() => window.__ready?.(), null, { timeout: 30000 })
const frames = (page) => page.evaluate(() => window.__frames)

test('opening draws only the frames something asked for', async ({ page }) => {
  writeFileSync(layoutFile('test-opening'), readFileSync('tests/e2e/fixtures/desk-and-wardrobe.json', 'utf8'))
  await page.goto(url('test-opening'))
  await ready(page)
  await idle(page)
  // About five. Any loop that runs for a while, a fade of the near walls included, takes 20 or more.
  expect(await frames(page), 'frames drawn to open').toBeLessThanOrEqual(12)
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
  expect(early.equals(prompt), 'no artwork yet').toBe(false)
  expect(await page.evaluate(() => window.__ready()), 'not ready while images load').toBe(false)
  release()
  await ready(page)
  expect((await picture()).equals(prompt), 'the same picture once they are in').toBe(true)
  expect(errors).toEqual([])

  await page.unroute('**/artwork/**', hold)
  const lost = new URL(art[0].image, BASE_URL).pathname
  await page.route(
    (u) => u.pathname === lost,
    (route) => route.abort(),
  )
  await page.goto(url('test-opening'))
  await ready(page)
  expect((await picture()).equals(early), 'the other images are in').toBe(false)
})
