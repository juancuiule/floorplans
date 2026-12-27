// What prints show of their images (src/scene/decor/printImage.ts): each thumbnail
// gives way to its scene copy, and nothing stays behind on the GPU however often
// prints are taken down, hung again, or left with their layout.
import { expect, test } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { BASE_URL, idle, watchErrors } from './lib.mjs'
import { appUrl, layoutFile } from './space.mjs'

test('prints swap to their scene copies and leave nothing on the GPU', async ({ page }) => {
  test.setTimeout(180000)
  const errors = watchErrors(page)
  const layout = JSON.parse(readFileSync(layoutFile(null), 'utf8'))
  layout.items = layout.items.filter((i) => i.kind === 'artwork')
  writeFileSync(layoutFile('test-prints'), JSON.stringify(layout))
  writeFileSync(layoutFile('test-prints-none'), JSON.stringify({ ...layout, items: [] }))
  const library = `${BASE_URL}${layout.items[0].image.replace(/\/artwork\/.*/, '/artwork')}`
  // They are made once nobody has asked for the list for a while.
  await expect
    .poll(async () => (await (await fetch(library)).json()).every((i) => i.scene), {
      intervals: [8000],
      timeout: 90000,
    })
    .toBe(true)

  // Every image that goes to the GPU, by URL.
  await page.addInitScript(() => {
    window.__uploads = []
    for (const k of ['texImage2D', 'texSubImage2D']) {
      const upload = WebGL2RenderingContext.prototype[k]
      WebGL2RenderingContext.prototype[k] = function (...a) {
        if (a.at(-1) instanceof HTMLImageElement) window.__uploads.push(a.at(-1).currentSrc)
        return upload.apply(this, a)
      }
    }
  })
  let release
  const held = new Promise((r) => (release = r))
  await page.route('**/*-scene.webp', async (route) => {
    await held
    await route.continue()
  })
  const uploads = () => page.evaluate(() => window.__uploads.splice(0))
  const textures = async () => {
    await page.evaluate(() => window.__invalidate())
    await idle(page)
    return page.evaluate(() => window.__stats.textures)
  }
  /** Takes the prints down, undoes it, and goes to an empty layout and back. */
  const around = (times) =>
    page.evaluate(async (times) => {
      const wait = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r)))
      const decor = window.__decor.getState
      for (let i = 0; i < times; i++) {
        const ids = decor().items.map((x) => x.id)
        for (const id of ids) decor().remove(id)
        await wait()
        for (const _ of ids) decor().undo()
        await wait()
        await decor().switchLayout('test-prints-none')
        await wait()
        await decor().switchLayout('test-prints')
        await wait()
      }
      return decor().items.length
    }, times)

  await page.goto(`${appUrl(BASE_URL)}&view=iso-balcony&decor=test-prints&dims=0`)
  await page.waitForFunction(() => window.__decor?.getState().loaded && (window.__frames ?? 0) > 0)
  await page.waitForTimeout(3000)
  const soft = await textures()
  expect(await around(3)).toBe(layout.items.length)
  expect(await textures(), 'textures with only thumbnails').toBe(soft)
  expect((await uploads()).some((u) => u.includes('-scene.webp'))).toBe(false)

  release()
  await page.waitForTimeout(3000)
  expect(await textures(), 'textures once the scene copies are in').toBe(soft)
  const swapped = await uploads()
  expect(swapped.length).toBeGreaterThan(10)

  expect(await around(20)).toBe(layout.items.length)
  expect(await textures(), 'textures after 20 rounds').toBe(soft)
  const again = await uploads()
  expect(
    again.filter((u) => !u.includes('-scene.webp')),
    'nothing but scene copies is drawn again',
  ).toEqual([])
  expect(errors).toEqual([])
})
