// Softer frames while things move, only on a device whose full frames take too
// long (src/scene/MovingPicture.tsx). The time comes from readPixels waiting
// for the GPU, so the test makes the device fast or slow by replacing it, on
// whatever this machine draws with.
import { expect, test } from '@playwright/test'
import { BASE_URL, idle, watchErrors } from './lib.mjs'
import { appUrl } from './space.mjs'

const url = `${appUrl(BASE_URL)}&view=iso-balcony&decor=test-moving&dims=0&sun=15:00&date=2026-12-21`

/** Opens the scene on a device whose GPU takes `ms` for a frame, and waits until it is still. */
async function open(page, ms) {
  await page.addInitScript((ms) => {
    WebGL2RenderingContext.prototype.readPixels = () => {
      window.__timed = (window.__timed ?? 0) + 1
      const end = performance.now() + ms
      while (performance.now() < end);
    }
    // Which frames were soft, in order.
    let soft = false
    window.__pictures = []
    Object.defineProperty(window, '__soft', {
      get: () => soft,
      set(value) {
        soft = value
        window.__pictures.push(value ? 'soft' : 'full')
      },
    })
  }, ms)
  await page.goto(url)
  await page.waitForFunction(() => (window.__frames ?? 0) > 40, null, { timeout: 120_000 })
  await idle(page, { quiet: 1500, timeout: 120_000 })
}

/** The pictures drawn by an orbit drag, until the scene is still again. */
async function orbit(page) {
  await page.evaluate(() => (window.__pictures = []))
  await page.mouse.move(120, 700) // empty background, not a piece of furniture
  await page.mouse.down()
  await page.mouse.move(60, 690, { steps: 15 })
  await page.mouse.up()
  await idle(page, { quiet: 1500, timeout: 120_000 })
  return page.evaluate(() => window.__pictures)
}

/** Mean difference per color channel (0-255) between two screenshots. */
const difference = (page, a, b) =>
  page.evaluate(
    async (shots) => {
      const [a, b] = await Promise.all(
        shots.map(async (s) => {
          const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${s}`)).blob())
          const context = new OffscreenCanvas(image.width, image.height).getContext('2d')
          context.drawImage(image, 0, 0)
          return context.getImageData(0, 0, image.width, image.height).data
        }),
      )
      return a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length
    },
    [a.toString('base64'), b.toString('base64')],
  )

test('a fast device never gets the soft picture', async ({ page }) => {
  await open(page, 1)
  const pictures = await orbit(page)
  expect(pictures.length, 'frames during the orbit').toBeGreaterThan(5)
  expect(pictures).not.toContain('soft')
  // Known to be fast by now: nothing is timed any more.
  await page.evaluate(() => (window.__timed = 0))
  expect(await orbit(page)).not.toContain('soft')
  expect(await page.evaluate(() => window.__timed), 'times it waited for the GPU').toBe(0)
})

test('a slow device gets it while things move, then one full picture', async ({ page }) => {
  const errors = watchErrors(page)
  await open(page, 150)
  const before = await page.locator('canvas').first().screenshot()
  const pictures = await orbit(page)
  expect(pictures.length, 'frames during the orbit').toBeGreaterThan(5)
  expect(pictures.indexOf('full'), 'only the last picture is full').toBe(pictures.length - 1)

  // Back where it was, the picture is the one from before.
  await page.locator('canvas').first().press('1')
  await page.waitForFunction(() => window.__soft)
  await idle(page, { quiet: 1500, timeout: 120_000 })
  const after = await page.locator('canvas').first().screenshot()
  expect(await difference(page, before, after)).toBeLessThan(0.2)

  const frames = await page.evaluate(() => window.__frames)
  await page.waitForTimeout(1500)
  expect(await page.evaluate(() => window.__frames), 'nothing renders while idle').toBe(frames)
  expect(errors).toEqual([])
})
