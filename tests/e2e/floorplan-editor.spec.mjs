// The floor plan editor on a slow computer, where the last pointer move and the
// release arrive before the page has drawn the move, and leaving it unsaved.
import { expect, test } from '@playwright/test'
import { BASE_URL } from './lib.mjs'
import { SPACE } from './space.mjs'

const toScreen = (page, x, z) =>
  page.evaluate(
    ([x, z]) => {
      const p = new DOMPoint(x, z).matrixTransform(document.querySelector('.fp-canvas svg').getScreenCTM())
      return [p.x, p.y]
    },
    [x, z],
  )

/** Moves the held pointer to (x, y) and lets it go, both before the next frame. */
const moveAndRelease = (page, x, y) =>
  page.evaluate(
    ([clientX, clientY]) => {
      const svg = document.querySelector('.fp-canvas svg')
      for (const type of ['pointermove', 'pointerup'])
        svg.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, clientX, clientY }))
    },
    [x, y],
  )

test('a room drawn in one quick drag reaches where the pointer let go, and leaving asks first', async ({ page }) => {
  await page.goto(`${BASE_URL}/?space=${SPACE}&edit=floorplan`)
  await page.locator('.fp-canvas svg').waitFor()
  const [ax, ay] = await toScreen(page, 0, 0)
  const [mx, my] = await toScreen(page, 2, 1.5)
  const [bx, by] = await toScreen(page, 4, 3)
  await page.mouse.move(ax, ay)
  await page.mouse.down()
  await page.mouse.move(mx, my)
  await moveAndRelease(page, bx, by)
  await page.mouse.up()
  // The clear size, inside walls: 4 × 3 m less half a wall on each side at most.
  const size = await page
    .locator('.fp-canvas svg polygon')
    .first()
    .evaluate((el) => {
      const { width, height } = el.getBBox()
      return [width, height]
    })
  expect(size[0]).toBeGreaterThan(3.6)
  expect(size[1]).toBeGreaterThan(2.6)

  const asked = page.waitForEvent('dialog')
  await page.close({ runBeforeUnload: true })
  const dialog = await asked
  expect(dialog.type()).toBe('beforeunload')
  await dialog.accept()
})
