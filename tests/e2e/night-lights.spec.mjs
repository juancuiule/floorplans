// The shaders for the evening are built ahead once the pointer is at the time
// controls, and those for one more lamp once it is at the panel
// (src/scene/NightLights.tsx): neither waits for them.
import { expect, test } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { BASE_URL, idle } from './lib.mjs'
import { appUrl, layoutFile } from './space.mjs'

const lamp = (id, x) => ({
  id,
  kind: 'lamp',
  type: 'tripod',
  at: [x, 0, 1.8],
  rotation: 0,
  on: true,
  brightness: 1,
  warmth: 2700,
  color: '#f2ead9',
})

test('the evening and a new lamp build no shaders of their own', async ({ page }) => {
  // Programs with lights in them: all that are linked, and those linked while a frame is drawn, which it waits for.
  await page.addInitScript(() => {
    window.__litPrograms = window.__litInFrame = 0
    let inFrame = false
    const raf = window.requestAnimationFrame
    window.requestAnimationFrame = (draw) =>
      raf.call(window, (t) => {
        inFrame = true
        try {
          draw(t)
        } finally {
          inFrame = false
        }
      })
    const gl = WebGL2RenderingContext.prototype
    const link = gl.linkProgram
    gl.linkProgram = function (program) {
      const lit = this.getAttachedShaders(program).some((s) => this.getShaderSource(s).includes('#define STANDARD'))
      if (lit) window.__litPrograms++
      if (lit && inFrame) window.__litInFrame++
      return link.call(this, program)
    }
  })
  const DECOR = 'test-night-lights'
  writeFileSync(layoutFile(DECOR), JSON.stringify({ version: 1, items: [lamp('lamp-1', 4), lamp('lamp-2', 4.6)] }))
  await page.goto(`${appUrl(BASE_URL)}&view=iso-balcony&decor=${DECOR}&dims=0&light=day`)

  const built = () => page.evaluate(() => window.__litPrograms)
  const waitedFor = () => page.evaluate(() => window.__litInFrame)
  const frames = () => page.evaluate(() => window.__frames)
  /** Waits until nothing is drawn and nothing is being built. */
  const settled = async () => {
    await idle(page, { quiet: 1000, timeout: 90000 })
    let before
    do {
      before = await built()
      await page.waitForTimeout(1500)
    } while ((await built()) !== before)
  }
  await page.waitForFunction(() => window.__decor?.getState().loaded && window.__frames > 0, null, { timeout: 60000 })
  await settled()
  let before = await waitedFor()
  expect(before, 'the first frames build theirs').toBeGreaterThan(0)

  // Nothing is built for someone who only looks around.
  const opened = await built()
  await page.locator('canvas').hover()
  await settled()
  expect((await built()) - opened, 'built with the pointer on the plan').toBe(0)
  await page.locator('.time-trigger').hover()
  await settled()
  expect((await built()) - opened, 'built with the pointer at the time controls').toBeGreaterThan(0)
  await page.locator('.time-trigger').click()
  await page.getByRole('radio', { name: 'Evening' }).click()
  await page.waitForTimeout(300)
  expect((await waitedFor()) - before, 'lit programs built by switching to the evening').toBe(0)
  const lit = () =>
    page.evaluate(() => {
      let n = 0
      window.__scene.traverseVisible((o) => (n += o.isPointLight && o.intensity > 0 ? 1 : 0))
      return n
    })
  expect(await lit(), 'lamps lit').toBe(2)

  await page.locator('.panel').hover()
  await settled()
  before = await waitedFor()
  const add = (item) =>
    page.evaluate((item) => {
      window.__decor.getState().startPlacing(item)
      window.__decor.getState().stopMoving()
    }, item)
  await add(lamp('lamp-3', 5.2))
  await page.waitForTimeout(300)
  expect(await lit(), 'lamps lit with one more').toBe(3)
  expect((await waitedFor()) - before, 'lit programs built by adding a lamp').toBe(0)

  // Building ahead draws nothing.
  await idle(page)
  const drawn = await frames()
  await settled()
  expect((await frames()) - drawn, 'frames while building ahead').toBe(0)

  // A lamp out of sight when the day comes (as on a wall that is cut away) is not lit when it is back.
  const move = (y) => page.evaluate((y) => window.__decor.getState().update('lamp-3', { at: [5.2, y, 1.8] }), y)
  await move(-100)
  await page.waitForTimeout(300)
  expect(await lit(), 'lamps lit with one out of sight').toBe(2)
  await page.keyboard.press('Escape')
  await page.locator('canvas').press('l')
  await page.waitForTimeout(300)
  await move(0)
  await page.waitForTimeout(300)
  expect(await lit(), 'lamps lit by day').toBe(0)
})
