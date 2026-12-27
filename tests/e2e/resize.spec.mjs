// Resizing the window (src/scene/pacedResize.ts): a drag of the window edge draws
// a few frames instead of one per step, the canvas fills the window throughout and
// ends at its exact size, a single change is drawn at once, and a click right after
// a resize still lands on what is under the pointer.
import { expect, test } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { BASE_URL, idle, waitForScene } from './lib.mjs'
import { appUrl, layoutFile } from './space.mjs'

test('a window drag draws a few frames and ends at the exact size', async ({ page }) => {
  const DECOR = 'test-resize'
  writeFileSync(layoutFile(DECOR), readFileSync('tests/e2e/fixtures/desk-and-wardrobe.json', 'utf8'))
  await page.goto(`${appUrl(BASE_URL)}&view=iso-balcony&decor=${DECOR}`)
  await waitForScene(page)
  await idle(page)

  const frames = () => page.evaluate(() => window.__frames)
  /** The canvas's drawing size and its box on the page, against the window's. */
  const sizes = () =>
    page.evaluate(() => {
      const c = document.querySelector('.scene canvas')
      const box = c.getBoundingClientRect()
      return { drawn: [c.width, c.height], box: [box.width, box.height], window: [innerWidth, innerHeight] }
    })

  // One change (maximise, rotate, dock the dev tools): drawn without waiting for the pacing.
  let f = await frames()
  await page.setViewportSize({ width: 1400, height: 880 })
  await expect.poll(sizes).toEqual({ drawn: [1400, 880], box: [1400, 880], window: [1400, 880] })
  await idle(page)
  expect((await frames()) - f, 'frames for one change').toBeLessThanOrEqual(2)

  // A drag, in both directions. The scene container is resized from inside the page,
  // so the steps come at the display's rate on any machine; the event is the one a
  // window drag fires, which Canvas also listens to.
  for (const [from, to] of [
    [1400, 1000],
    [1000, 1400],
  ]) {
    f = await frames()
    const drag = await page.evaluate(
      async ([from, to]) => {
        const app = document.querySelector('.app')
        const canvas = document.querySelector('.scene canvas')
        const start = performance.now()
        let unfilled = 0
        for (let i = 1; i <= 30; i++) {
          const width = from + ((to - from) * i) / 30
          app.style.width = `${width}px`
          window.dispatchEvent(new Event('resize'))
          if (Math.abs(canvas.getBoundingClientRect().width - width) > 1) unfilled++
          await new Promise(requestAnimationFrame)
        }
        return { unfilled, ms: performance.now() - start }
      },
      [from, to],
    )
    await idle(page)
    expect(drag.unfilled, 'steps at which the canvas did not fill its container').toBe(0)
    // The first change, one per interval, and the last one.
    expect((await frames()) - f, `frames for 30 steps in ${drag.ms} ms`).toBeLessThanOrEqual(3 + drag.ms / 200)
    expect(await sizes()).toMatchObject({ drawn: [to, 880], box: [to, 880] })
  }

  await page.evaluate(() => document.querySelector('.app').style.removeProperty('width'))
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect.poll(async () => (await sizes()).drawn).toEqual([1440, 900])
  await idle(page)
  await page.mouse.click(740, 520)
  await expect
    .poll(() =>
      page.evaluate(() => {
        let found = false
        window.__scene?.traverse((o) => (found ||= o.type === 'Box3Helper' && o.visible))
        return found
      }),
    )
    .toBe(true)

  const before = await frames()
  await page.waitForTimeout(1000)
  expect((await frames()) - before, 'idle frames in 1 s').toBe(0)
})
