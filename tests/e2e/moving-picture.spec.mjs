// Softer frames while things move, only without a graphics card
// (src/scene/MovingPicture.tsx). The renderer's name tells, so the test gives it
// one, whatever this machine draws with.
import { expect, test } from '@playwright/test'
import { copyFileSync } from 'node:fs'
import { BASE_URL, idle, watchErrors } from './lib.mjs'
import { appUrl, layoutFile } from './space.mjs'

const url = `${appUrl(BASE_URL)}&view=iso-balcony&decor=test-moving&dims=0&sun=15:00&date=2026-12-21`

const CARD = 'ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)'
const NO_CARD = 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)'

/** Opens the scene as if `renderer` drew it, and waits until it is still. */
async function open(page, renderer) {
  copyFileSync('tests/e2e/fixtures/clock.json', layoutFile('test-moving')) // only a clock on the wall
  await page.addInitScript((renderer) => {
    const getParameter = WebGL2RenderingContext.prototype.getParameter
    WebGL2RenderingContext.prototype.getParameter = function (name) {
      const UNMASKED_RENDERER = 0x9246
      return name === UNMASKED_RENDERER ? renderer : getParameter.call(this, name)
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
  }, renderer)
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

test('with a graphics card, the soft picture is never drawn', async ({ page }) => {
  await open(page, CARD)
  await orbit(page)
  expect(await page.evaluate(() => window.__frames)).toBeGreaterThan(5)
  expect(await page.evaluate(() => window.__pictures)).toEqual([])
})

test('without one it is, while things move, then one full picture', async ({ page }) => {
  const errors = watchErrors(page)
  await open(page, NO_CARD)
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

test('the hands of a clock move without a soft picture', async ({ page }) => {
  // They ask for a frame every 20 s; here, every 2 s.
  await page.addInitScript(() => {
    const setInterval = window.setInterval
    window.setInterval = (run, ms, ...rest) => setInterval(run, ms === 20_000 ? 2000 : ms, ...rest)
  })
  await page.addInitScript(() => (window.__frames = 50)) // no warm-up frames
  await open(page, NO_CARD)
  await page.evaluate(() => (window.__pictures = []))
  await page.waitForTimeout(5000)
  const pictures = await page.evaluate(() => window.__pictures)
  expect(pictures).toContain('full')
  expect(pictures).not.toContain('soft')
})
