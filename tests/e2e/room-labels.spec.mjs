// Room labels must not make opening a home cost rooms x objects: drei's <Html>
// updates the matrices of its whole scene as it mounts, so the labels mount
// under a group of their own (src/scene/Labels.tsx).
import { expect, test } from '@playwright/test'
import { BASE_URL, watchErrors } from './lib.mjs'
import { appUrl } from './space.mjs'

test('opening does not update the whole scene once per room label', async ({ page }) => {
  const errors = watchErrors(page)
  // three.js announces its renderer and scenes here. Count the updates of the
  // whole scene, except the one each render makes.
  await page.addInitScript(() => {
    const devtools = (window.__THREE_DEVTOOLS__ = new EventTarget())
    let rendering = false
    window.__sceneUpdates = 0
    devtools.addEventListener('observe', ({ detail }) => {
      if (detail.isWebGLRenderer) {
        const render = detail.render
        detail.render = function (...args) {
          rendering = true
          render.apply(this, args)
          rendering = false
        }
      } else if (detail.isScene) {
        const update = detail.updateMatrixWorld
        detail.updateMatrixWorld = function (...args) {
          if (!rendering && this.children.length) window.__sceneUpdates++
          return update.apply(this, args)
        }
      }
    })
  })
  await page.goto(`${appUrl(BASE_URL)}&view=iso-balcony`)
  await page.waitForFunction(() => window.__frames >= 1, null, { timeout: 60000 })
  const labels = page.locator('.room-label')
  await expect(labels.first()).toBeVisible()
  const count = await labels.count()
  const updates = await page.evaluate(() => window.__sceneUpdates)
  expect(count).toBeGreaterThan(2)
  expect(updates, 'updates of the whole scene besides rendering').toBeLessThan(count)
  expect(errors).toEqual([])
})
