// An image goes to the GPU once however many prints show it, resizing and
// reframing a print sends nothing, and the image leaves with its last print.
// Uploading a large photo again on every step of a slider drag froze the drag.
import { expect, test } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { BASE_URL, idle, waitForScene } from './lib.mjs'
import { appUrl, layoutFile, SPACE } from './space.mjs'

const NAME = 'image 65.png'
const image = `/api/spaces/${SPACE}/artwork/${encodeURIComponent(NAME)}`
const print = (id, x, w, h, fit = 'cover') => ({
  id,
  kind: 'artwork',
  image,
  size: { preset: 'custom', w, h },
  frame: { style: 'thin', color: '#222222', mat: 0 },
  fit,
  host: 'side-bath',
  facing: 'z+',
  at: [x, 1.6, 0],
})

test('an image is uploaded once and only when needed', async ({ page }) => {
  const file = layoutFile('test-uploads')
  const write = (...items) => writeFileSync(file, JSON.stringify({ version: 1, items }, null, 2))
  write(print('a', 3, 0.5, 0.7), print('b', 4.2, 0.7, 0.4))

  // Counts what the page sends to WebGL from the image, and which of it is still there.
  await page.addInitScript((name) => {
    const gl = WebGL2RenderingContext.prototype
    const { bindTexture, texSubImage2D, texImage2D, deleteTexture } = gl
    const live = new Set()
    let bound = null
    window.__uploads = { count: 0, live: () => live.size }
    const sent = (source) => {
      if (!(source instanceof HTMLImageElement) || !decodeURIComponent(source.src).endsWith(name)) return
      window.__uploads.count++
      live.add(bound)
    }
    gl.bindTexture = function (target, texture) {
      bound = texture
      return bindTexture.call(this, target, texture)
    }
    gl.texSubImage2D = function (...args) {
      sent(args.at(-1))
      return texSubImage2D.apply(this, args)
    }
    gl.texImage2D = function (...args) {
      sent(args.at(-1))
      return texImage2D.apply(this, args)
    }
    gl.deleteTexture = function (texture) {
      live.delete(texture)
      return deleteTexture.call(this, texture)
    }
  }, NAME)
  const uploads = () => page.evaluate(() => ({ count: window.__uploads.count, live: window.__uploads.live() }))
  /** Edits the layout on disk (the dev server pushes it) and waits until it is drawn. */
  const edit = async (...items) => {
    const before = await page.evaluate(() => window.__frames)
    write(...items)
    await page.waitForFunction((n) => window.__frames > n, before)
    await idle(page)
  }

  await page.goto(`${appUrl(BASE_URL)}&cam=3.6,1.6,2.8,3.6,1.6,0&decor=test-uploads`)
  await waitForScene(page)
  await expect.poll(uploads, 'two prints of one image').toEqual({ count: 1, live: 1 })

  await edit(print('a', 3, 0.3, 0.7), print('b', 4.2, 0.7, 0.6))
  await edit(print('a', 3, 0.3, 0.7, 'contain'), print('b', 4.2, 0.7, 0.6))
  expect(await uploads(), 'after resizing and reframing').toEqual({ count: 1, live: 1 })

  await edit(print('b', 4.2, 0.7, 0.6))
  expect(await uploads(), 'one print left').toEqual({ count: 1, live: 1 })
  await edit()
  expect(await uploads(), 'no print left').toEqual({ count: 1, live: 0 })
  await edit(print('a', 3, 0.5, 0.7))
  expect(await uploads(), 'hung again').toEqual({ count: 2, live: 1 })
})
