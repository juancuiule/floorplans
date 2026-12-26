// Edits survive what browsers and connections do: closing or reloading right
// after one, an offline period, and a layout cut off while it loads. Writes only
// scratch layouts (e2e-lost-*).
import { expect, test } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { BASE_URL, eventually } from './lib.mjs'
import { appUrl, layoutFile } from './space.mjs'

const plant = (i) => ({
  kind: 'plant',
  id: `p${i}`,
  species: 'monstera',
  pot: 'ceramic',
  at: [4, 0, 1],
  rotation: 0,
  scale: 1,
})
/** Far below the floor, where unplaced pieces wait: they make a large file without anything to draw. */
const hidden = (i) => ({ ...plant(i), at: [4, -50, 1] })

const seed = (name, items) => writeFileSync(layoutFile(name), JSON.stringify({ version: 1, items }, null, 2) + '\n')
const saved = (name) => JSON.parse(readFileSync(layoutFile(name), 'utf8')).items
const url = (name) => `${appUrl(BASE_URL)}&decor=${name}&view=top&dims=0`
const opened = (page) => page.waitForFunction(() => window.__decor?.getState().loaded, null, { timeout: 60_000 })
const grow = (page, scale) => page.evaluate((scale) => window.__decor.getState().update('p0', { scale }), scale)
const shown = (page) => page.evaluate(() => window.__decor.getState().items.find((i) => i.id === 'p0')?.scale)

for (const [size, items] of [
  ['small', [plant(0)]],
  ['large', [plant(0), ...Array.from({ length: 600 }, (_, i) => hidden(i + 1))]],
]) {
  test(`closing or reloading right after an edit keeps it (${size} layout)`, async ({ context }) => {
    const name = `e2e-lost-${size}`
    seed(name, items)
    let page = await context.newPage()
    await page.goto(url(name))
    await opened(page)

    await test.step('reload', async () => {
      await grow(page, 1.3)
      await page.reload()
      await opened(page)
      expect(await shown(page)).toBe(1.3)
      await eventually(() => saved(name)[0].scale === 1.3, { message: 'the edit on disk' })
    })

    await test.step('a link in the app', async () => {
      await grow(page, 1.4)
      await page.locator('.toolbar a.title').click()
      await page.waitForURL((u) => !u.searchParams.has('plan'))
      await page.goto(url(name))
      await opened(page)
      expect(await shown(page)).toBe(1.4)
      await eventually(() => saved(name)[0].scale === 1.4, { message: 'the edit on disk' })
    })

    await test.step('close the tab', async () => {
      await grow(page, 1.5)
      await page.close({ runBeforeUnload: true })
      page = await context.newPage()
      await page.goto(url(name))
      await opened(page)
      expect(await shown(page)).toBe(1.5)
      await eventually(() => saved(name)[0].scale === 1.5, { message: 'the edit on disk' })
      expect(saved(name)).toHaveLength(items.length)
    })
  })
}

test('edits made offline are announced, and saved when the connection returns', async ({ page, context }) => {
  const name = 'e2e-lost-offline'
  seed(name, [plant(0)])
  await page.goto(url(name))
  await opened(page)
  await context.setOffline(true)
  await grow(page, 1.3)
  const notice = page.getByText('Your last changes are not saved yet')
  await expect(notice).toBeVisible()
  await page.screenshot({ path: 'test-results/lost-edits-notice.png' })
  await grow(page, 1.6)
  await page.waitForTimeout(1500)
  expect(saved(name)[0].scale).toBe(1)
  await context.setOffline(false)
  await eventually(() => saved(name)[0].scale === 1.6, { message: 'the edit on disk' })
  await expect(notice).toBeHidden()
})

test('a layout cut off while loading says so, is not overwritten, and opens on a retry', async ({ page }) => {
  const name = 'e2e-lost-cut'
  seed(name, [plant(0)])
  const before = readFileSync(layoutFile(name), 'utf8')
  // Playwright cannot cut a body short, so the page's own fetch does.
  await page.addInitScript(() => {
    const real = window.fetch
    window.__cut = true
    window.fetch = async (input, init) => {
      const res = await real(input, init)
      if (!window.__cut || init?.method || !String(input).includes('/decor?')) return res
      const part = (await res.text()).slice(0, 40)
      const body = new ReadableStream({
        pull(c) {
          if (this.sent) return c.error(new TypeError('network error'))
          this.sent = true
          c.enqueue(new TextEncoder().encode(part))
        },
      })
      return new Response(body, { headers: { 'Content-Type': 'application/json' } })
    }
  })
  await page.goto(url(name))
  await expect(page.getByRole('heading', { name: 'This layout could not be loaded' })).toBeVisible({ timeout: 60_000 })
  await page.screenshot({ path: 'test-results/lost-edits-failed.png' })
  await page.evaluate(() => window.__decor.getState().setFinishes({ wallPaint: '#eeeeee' }))
  await page.waitForTimeout(1000)
  expect(readFileSync(layoutFile(name), 'utf8')).toBe(before)
  await page.evaluate(() => (window.__cut = false))
  await page.getByRole('button', { name: 'Try again' }).click()
  await opened(page)
  await expect(page.locator('.load-failed')).toHaveCount(0)
  expect(await shown(page)).toBe(1)
  await grow(page, 1.2)
  await eventually(() => saved(name)[0].scale === 1.2, { message: 'the edit on disk' })
})

test('a part of the app that does not arrive leaves a message, not a blank page', async ({ page }) => {
  await page.route(/\/src\/App\.tsx/, (r) => r.abort())
  await page.goto(url('e2e-lost-small'))
  await expect(page.getByRole('heading', { name: 'This page could not be loaded' })).toBeVisible()
  await page.unroute(/\/src\/App\.tsx/)
  await page.getByRole('button', { name: 'Try again' }).click()
  await opened(page)
})
