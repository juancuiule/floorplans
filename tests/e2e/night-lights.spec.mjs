// The shaders for the evening and for one more lamp are built ahead, while the
// scene is idle (src/scene/NightLights.tsx): neither waits for them.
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
  // Shader sources with lights in them, counted as their programs are linked.
  await page.addInitScript(() => {
    window.__litPrograms = 0
    const gl = WebGL2RenderingContext.prototype
    const link = gl.linkProgram
    gl.linkProgram = function (program) {
      const lit = this.getAttachedShaders(program).some((s) => this.getShaderSource(s).includes('#define STANDARD'))
      if (lit) window.__litPrograms++
      return link.call(this, program)
    }
  })
  const DECOR = 'test-night-lights'
  writeFileSync(layoutFile(DECOR), JSON.stringify({ version: 1, items: [lamp('lamp-1', 4), lamp('lamp-2', 4.6)] }))
  await page.goto(`${appUrl(BASE_URL)}&view=iso-balcony&decor=${DECOR}&dims=0&light=day`)

  const built = () => page.evaluate(() => window.__litPrograms)
  const frames = () => page.evaluate(() => window.__frames)
  /** Waits until nothing is drawn and nothing is being built. */
  const settled = async () => {
    await idle(page, { quiet: 1000, timeout: 90000 })
    let before
    do {
      before = await built()
      await page.waitForTimeout(1500)
    } while ((await built()) !== before)
    return before
  }
  await page.waitForFunction(() => window.__decor?.getState().loaded && window.__frames > 0, null, { timeout: 60000 })
  let before = await settled()

  await page.locator('canvas').press('l')
  await page.waitForTimeout(300)
  expect((await built()) - before, 'lit programs built by switching to the evening').toBe(0)
  const lit = () =>
    page.evaluate(() => {
      let n = 0
      window.__scene.traverseVisible((o) => (n += o.isPointLight && o.intensity > 0 ? 1 : 0))
      return n
    })
  expect(await lit(), 'lamps lit').toBe(2)

  before = await settled()
  const add = (item) =>
    page.evaluate((item) => {
      window.__decor.getState().startPlacing(item)
      window.__decor.getState().stopMoving()
    }, item)
  await add(lamp('lamp-3', 5.2))
  await page.waitForTimeout(300)
  expect(await lit(), 'lamps lit with one more').toBe(3)
  expect((await built()) - before, 'lit programs built by adding a lamp').toBe(0)

  // Building ahead draws nothing.
  await idle(page)
  const drawn = await frames()
  await settled()
  expect((await frames()) - drawn, 'frames while building ahead').toBe(0)

  await page.locator('canvas').press('l')
  await page.waitForTimeout(300)
  expect(await lit(), 'lamps lit by day').toBe(0)
})
