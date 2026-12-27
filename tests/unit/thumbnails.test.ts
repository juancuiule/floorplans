// @vitest-environment node
import { spawn } from 'node:child_process'
import { mkdtempSync, promises as fs, rmSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os, { tmpdir } from 'node:os'
import path from 'node:path'
import sharp, { type Sharp } from 'sharp'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApi } from '../../server/node'

// Thumbnails and scene copies of the artwork library, over the API on a temporary data folder.
// They are made in the background once the library has been quiet, so the tests
// wait for the list to have them. Each test starts with an empty space.

interface Listed {
  name: string
  url: string
  thumbnail?: string
  scene?: string
}

let root: string
let base: string
let server: http.Server
let space: string

const list = async () => (await (await fetch(`${base}/api/spaces/${space}/artwork`)).json()) as Listed[]
/** The list once `ready` says so; listing is also what has them made. */
const listWhen = async (ready: (images: Listed[]) => boolean, ms = 20_000) => {
  for (const end = Date.now() + ms; ;) {
    const images = await list()
    if (ready(images)) return images
    if (Date.now() > end) throw new Error(`Not ready: ${JSON.stringify(images)}`)
    await new Promise((r) => setTimeout(r, 150))
  }
}
const allReady = (images: Listed[]) => images.every((i) => i.thumbnail)
const BYTES = { 'Content-Type': 'application/octet-stream' }
const dir = (sub: string) => path.join(root, 'spaces', space, sub)
const artwork = async (name: string, body: Uint8Array | string) => {
  await fs.mkdir(dir('artwork'), { recursive: true })
  await fs.writeFile(path.join(dir('artwork'), name), body)
}
const cached = () => fs.readdir(dir('thumbnails')).catch(() => [])
/** The files of one image: its thumbnail and its scene copy. */
const BOTH = 2
const picture = (width: number, height: number, background = '#c04020') =>
  sharp({ create: { width, height, channels: 4, background } })
const open = async (img: Listed) => sharp(Buffer.from(await (await fetch(base + img.thumbnail)).arrayBuffer()))
const openScene = async (img: Listed) => sharp(Buffer.from(await (await fetch(base + img.scene)).arrayBuffer()))
const sizeOf = async (img: Listed, copy = open) => {
  const { width, height, format } = await (await copy(img)).metadata()
  return [img.name, format, width, height]
}

const serve = async (config: { thumbnailsAfter: number; thumbnails?: boolean }) => {
  const api = await createApi({ dataDir: root, templatesDir: path.resolve('examples'), ...config })
  const s = http.createServer((req, res) => api(req, res, () => res.end()))
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
  return s
}
const urlOf = (s: http.Server) => `http://127.0.0.1:${(s.address() as AddressInfo).port}`

beforeAll(async () => {
  root = mkdtempSync(path.join(tmpdir(), 'floorplan-thumbs-'))
  server = await serve({ thumbnailsAfter: 50 })
  base = urlOf(server)
})

afterAll(async () => {
  await new Promise((r) => server.close(r))
  rmSync(root, { recursive: true, force: true })
})

beforeEach(async () => {
  const res = await fetch(`${base}/api/spaces`, {
    method: 'POST',
    body: '{}',
    headers: { 'Content-Type': 'application/json' },
  })
  space = ((await res.json()) as { id: string }).id
})

describe('thumbnails', { timeout: 30_000 }, () => {
  it('are small WebPs with the proportions of the image, upright, whatever its format', async () => {
    const image = picture(1200, 800)
    await artwork('a.avif', await image.clone().avif({ effort: 0 }).toBuffer())
    await artwork('a.gif', await image.clone().gif().toBuffer())
    await artwork('a.jpg', await image.clone().jpeg().toBuffer())
    await artwork('a.png', await image.clone().png().toBuffer())
    await artwork('a.webp', await image.clone().webp().toBuffer())
    await artwork('long.png', await picture(4000, 100).png().toBuffer())
    await artwork('photo.jpg', await picture(1200, 800).jpeg().withMetadata({ orientation: 6 }).toBuffer())
    await artwork('small.png', await picture(40, 30).png().toBuffer())
    expect(await Promise.all((await listWhen(allReady)).map((i) => sizeOf(i)))).toEqual([
      ['a.avif', 'webp', 312, 208],
      ['a.gif', 'webp', 312, 208],
      ['a.jpg', 'webp', 312, 208],
      ['a.png', 'webp', 312, 208],
      ['a.webp', 'webp', 312, 208],
      ['long.png', 'webp', 1000, 25],
      ['photo.jpg', 'webp', 208, 312],
      ['small.png', 'webp', 40, 30],
    ])
  })

  it('keep transparency', async () => {
    await artwork('clear.png', await picture(600, 600, '#c0402000').png().toBuffer())
    const [img] = await listWhen(allReady)
    expect((await (await open(img)).raw().toBuffer())[3]).toBe(0)
  })

  it('never keep the list waiting: an image without one is listed as it is', async () => {
    await artwork('a.png', await picture(3000, 3000).png().toBuffer())
    expect(await list()).toEqual([{ name: 'a.png', url: `/api/spaces/${space}/artwork/a.png` }])
  })

  it('wait until the library has been quiet', async () => {
    const quiet = await serve({ thumbnailsAfter: 600 })
    await artwork('a.png', await picture(300, 300).png().toBuffer())
    for (let i = 0; i < 8; i++) {
      await fetch(`${urlOf(quiet)}/api/spaces/${space}/artwork`)
      await new Promise((r) => setTimeout(r, 200))
    }
    expect(await cached()).toEqual([])
    await new Promise((r) => setTimeout(r, 2500))
    expect(await cached()).toHaveLength(BOTH)
    await new Promise((r) => quiet.close(r))
  })

  it('are made after an upload, without anyone opening the library', async () => {
    const body = await picture(900, 900).png().toBuffer()
    const res = await fetch(`${base}/api/spaces/${space}/artwork?name=up.png`, { method: 'POST', body, headers: BYTES })
    expect(await res.json()).toEqual({ name: 'up.png', url: `/api/spaces/${space}/artwork/up.png` })
    for (let i = 0; i < 60 && !(await cached()).some((f) => f.endsWith('.webp')); i++)
      await new Promise((r) => setTimeout(r, 100))
    expect(allReady(await list())).toBe(true)
  })

  it('are made once, and kept apart from the artwork', async () => {
    await artwork('a.png', await picture(900, 900).png().toBuffer())
    await Promise.all(Array.from({ length: 12 }, list))
    const [img] = await listWhen(allReady)
    const files = await cached()
    expect(files).toHaveLength(BOTH)
    const made = await fs.stat(path.join(dir('thumbnails'), files[0]))
    await list()
    await new Promise((r) => setTimeout(r, 400))
    expect((await fs.stat(path.join(dir('thumbnails'), files[0]))).ino).toBe(made.ino)
    expect(img.name).toBe('a.png')
    expect(await fs.readdir(dir('artwork'))).toEqual(['a.png'])
  })

  it('are made again when an image is replaced by hand, and go when it is deleted', async () => {
    await artwork('a.png', await picture(600, 600).png().toBuffer())
    const [before] = await listWhen(allReady)
    await artwork('a.png', await picture(600, 300).png().toBuffer())
    expect((await list())[0].thumbnail).toBeUndefined()
    const [after] = await listWhen(allReady)
    expect(await sizeOf(after)).toEqual(['a.png', 'webp', 416, 208])
    expect((await fetch(base + before.thumbnail)).status).toBe(404)
    expect((await fetch(base + before.scene)).status).toBe(404)
    expect(await sizeOf(after, openScene)).toEqual(['a.png', 'webp', 600, 300])
    expect(await cached()).toHaveLength(BOTH)
    await fs.rm(path.join(dir('artwork'), 'a.png'))
    expect(await list()).toEqual([])
    expect(await cached()).toEqual([])
  })

  it('leave out what they cannot be made of, and go on with the rest', async () => {
    const cut = await noise(400, 400).png().toBuffer()
    await artwork('1 broken.png', 'not an image')
    await artwork('2 cut.png', cut.subarray(0, cut.length / 2))
    await artwork('3 drawing.png', '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"/>')
    await artwork('4 huge.png', await picture(9000, 9000).png().toBuffer())
    await artwork('5 huge.avif', await picture(2900, 2900).avif({ effort: 0 }).toBuffer())
    await artwork('6 huge.gif', await picture(5000, 5000).gif({ effort: 1 }).toBuffer())
    await artwork('7 huge.png', await picture(5000, 5000).png({ progressive: true }).toBuffer())
    await artwork('8 good.png', cut)
    const images = await listWhen((l) => !!l.at(-1)?.thumbnail)
    expect(images.filter((i) => i.thumbnail).map((i) => i.name)).toEqual(['8 good.png'])
    expect(await cached()).toHaveLength(BOTH)
  })

  it('are served only by the names they have', async () => {
    const get = async (name: string) => (await fetch(`${base}/api/spaces/${space}/thumbnails/${name}`)).status
    expect(await get('nope.webp')).toBe(404)
    expect(await get(encodeURIComponent('../space.json'))).toBe(404)
    expect(await get(`${'0'.repeat(32)}-1-1-1.webp`)).toBe(404)
  })

  it('go with their space', async () => {
    await artwork('a.png', await picture(600, 600).png().toBuffer())
    await listWhen(allReady)
    await fetch(`${base}/api/spaces/${space}`, { method: 'DELETE' })
    await expect(fs.access(dir(''))).rejects.toThrow()
  })
})

/** A picture no format stores in a few bytes. */
const noise = (width: number, height: number) =>
  sharp({
    create: { width, height, channels: 3, background: '#888', noise: { type: 'gaussian', mean: 128, sigma: 40 } },
  })
/** Red on the left, and `right` as it is, clear pixels included. */
const halves = (size: number, right: number[], share = 0.5) => {
  const data = Buffer.from(
    Array.from({ length: size * size }, (_, i) => (i % size < size * (1 - share) ? [200, 30, 30, 255] : right)).flat(),
  )
  return sharp(data, { raw: { width: size, height: size, channels: 4 } })
    .png({ compressionLevel: 0 })
    .toBuffer()
}

describe('making them', { timeout: 30_000 }, () => {
  it('waits while the server is short of memory', async () => {
    const free = vi.spyOn(os, 'freemem').mockReturnValue(100 * 1024 * 1024)
    await artwork('a.png', await picture(300, 300).png().toBuffer())
    const tight = await serve({ thumbnailsAfter: 0 })
    await fetch(`${urlOf(tight)}/api/spaces/${space}/artwork`)
    await new Promise((r) => setTimeout(r, 1500))
    expect(free).toHaveBeenCalled()
    expect(await cached()).toEqual([])
    free.mockRestore()
    await new Promise((r) => tight.close(r))
  })

  it('can be turned off: the list has the images, and the copies already made', async () => {
    await artwork('a.png', await picture(300, 300).png().toBuffer())
    await listWhen(allReady)
    await artwork('b.png', await picture(300, 300).png().toBuffer())
    const off = await serve({ thumbnailsAfter: 0, thumbnails: false })
    const read = async () => (await (await fetch(`${urlOf(off)}/api/spaces/${space}/artwork`)).json()) as Listed[]
    await read()
    await new Promise((r) => setTimeout(r, 1500))
    expect((await read()).map((i) => !!i.scene)).toEqual([true, false])
    await new Promise((r) => off.close(r))
  })
})

describe('scene copies', { timeout: 30_000 }, () => {
  it('have the size and proportions of the image, up to what a print can show', async () => {
    await artwork('a.png', await noise(1001, 667).png().toBuffer())
    await artwork('big.png', await picture(4001, 3001).png({ compressionLevel: 0 }).toBuffer())
    await artwork('photo.jpg', await noise(900, 600).jpeg({ quality: 100 }).withMetadata({ orientation: 6 }).toBuffer())
    await artwork('wide.png', await picture(8000, 300).png({ compressionLevel: 0 }).toBuffer())
    const images = await listWhen(allReady)
    const sizes = await Promise.all(images.map((i) => sizeOf(i, openScene)))
    expect(sizes).toEqual([
      ['a.png', 'webp', 1001, 667],
      ['big.png', 'webp', 2048, 1536],
      ['photo.jpg', 'webp', 600, 900],
      ['wide.png', 'webp', 4080, 153],
    ])
    // A crop moves by less than half a pixel of either copy.
    const [, big] = images
    for (const [, , w, h] of [sizes[1], await sizeOf(big)] as number[][])
      expect(Math.abs((h * 4001) / 3001 - w)).toBeLessThanOrEqual(0.5)
  })

  it('are left out when they are not clearly smaller: the scene shows the image after the thumbnail', async () => {
    await artwork('light.webp', await noise(600, 600).webp({ quality: 20 }).toBuffer())
    const [img] = await listWhen(allReady)
    expect(img.scene).toBe(img.url)
    expect(await cached()).toHaveLength(1)
    await list()
    await new Promise((r) => setTimeout(r, 400))
    expect(await cached()).toHaveLength(1)
  })

  it('look on a wall like the image, clear pixels included, or the scene shows only the image', async () => {
    await artwork('1 soft edge.png', await halves(300, [0, 0, 0, 0], 0.02))
    await artwork('2 clear over black.png', await halves(300, [0, 0, 0, 0]))
    await artwork('3 clear over white.png', await halves(300, [255, 255, 255, 0]))
    await artwork('4 opaque.png', await halves(300, [255, 255, 255, 255]))
    await artwork('5 cmyk.jpg', await noise(300, 300).toColourspace('cmyk').jpeg({ quality: 100 }).toBuffer())
    const images = await listWhen(allReady)
    expect(images.map((i) => !!i.scene)).toEqual([true, true, false, true, false])
    for (const img of images.filter((i) => i.scene))
      expect((await (await openScene(img)).metadata()).hasAlpha).toBe(false)
  })

  it('keep the numbers and the color profile of the image', async () => {
    const data = await picture(300, 300, '#c04020').withIccProfile('p3').png({ compressionLevel: 0 }).toBuffer()
    await artwork('p3.png', data)
    const [img] = await listWhen(allReady)
    // Its own reader converts to sRGB unless told to keep the profile.
    const numbers = async (s: Sharp) => [...(await s.keepIccProfile().png().toBuffer().then(rawOf))]
    const rawOf = (png: Buffer) =>
      sharp(png)
        .keepIccProfile()
        .removeAlpha()
        .raw()
        .toBuffer()
        .then((b) => b.subarray(0, 3))
    const image = await numbers(sharp(data))
    for (const copy of [await open(img), await openScene(img)]) {
      expect((await copy.metadata()).icc).toBeDefined()
      const got = await numbers(copy)
      got.forEach((v, i) => expect(Math.abs(v - image[i])).toBeLessThanOrEqual(3))
    }
  })

  it('are made for images that had only a thumbnail, which goes', async () => {
    const body = await picture(600, 600).png().toBuffer()
    await artwork('a.png', body)
    const [{ thumbnail }] = await listWhen(allReady)
    // What the version before left behind.
    const old = path.basename(thumbnail!).replace(/-\d+\.webp$/, '-1.webp')
    for (const f of await cached()) await fs.rm(path.join(dir('thumbnails'), f))
    await fs.writeFile(path.join(dir('thumbnails'), old), 'old')
    const [img] = await listWhen(allReady)
    expect(img.scene).toMatch(/-scene\.webp$/)
    expect(await cached()).toHaveLength(BOTH)
    expect(await cached()).not.toContain(old)
  })
})

describe('without sharp', () => {
  it('the server lists, takes and serves artwork as ever, and tries only once', { timeout: 30_000 }, async () => {
    // A copy of the server where sharp cannot be found: only what it needs to run is linked.
    const app = path.join(root, 'app')
    await fs.mkdir(path.join(app, 'node_modules'), { recursive: true })
    await fs.mkdir(path.join(app, 'dist'))
    await fs.writeFile(path.join(app, 'dist/index.html'), '')
    await fs.cp('server', path.join(app, 'server'), { recursive: true })
    await fs.cp('src/model', path.join(app, 'src/model'), { recursive: true })
    await fs.writeFile(path.join(app, 'package.json'), '{"type":"module"}')
    for (const dep of ['effect', '@effect'])
      await fs.symlink(path.resolve('node_modules', dep), path.join(app, 'node_modules', dep))
    const port = 20_000 + Math.floor(Math.random() * 20_000)
    const child = spawn(process.execPath, ['server/main.ts'], {
      cwd: app,
      env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', FLOORPLAN_DATA: root, THUMBNAILS_AFTER: '50' },
    })
    let log = ''
    child.stdout.on('data', (d) => (log += d))
    child.stderr.on('data', (d) => (log += d))
    const until = async (what: () => boolean | Promise<boolean>) => {
      for (let i = 0; i < 100; i++) {
        if (await what()) return
        await new Promise((r) => setTimeout(r, 100))
      }
      throw new Error(`Gave up waiting. The server said: ${log}`)
    }
    try {
      await until(() => log.includes('floorplan on'))
      const at = `http://127.0.0.1:${port}/api/spaces/${space}/artwork`
      const body = await picture(300, 300).png().toBuffer()
      for (const name of ['a.png', 'b.png'])
        expect((await fetch(`${at}?name=${name}`, { method: 'POST', body, headers: BYTES })).status).toBe(200)
      await until(() => log.includes('sharp cannot be loaded'))
      const images = (await (await fetch(at)).json()) as Listed[]
      expect(images.map((i) => [i.name, i.thumbnail])).toEqual([
        ['a.png', undefined],
        ['b.png', undefined],
      ])
      expect((await (await fetch(`http://127.0.0.1:${port}${images[0].url}`)).arrayBuffer()).byteLength).toBe(
        body.length,
      )
      await new Promise((r) => setTimeout(r, 500))
      expect(log.split('sharp cannot be loaded')).toHaveLength(2)
    } finally {
      child.kill()
    }
  })
})
