// @vitest-environment node
import { mkdtempSync, promises as fs, rmSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApi } from '../../server/node'

// Thumbnails of the artwork library, over the API on a temporary data folder.
// Each test starts with an empty space.

let root: string
let base: string
let server: http.Server
let space: string

const get = (name: string, init?: RequestInit) =>
  fetch(`${base}/api/spaces/${space}/artwork/${encodeURIComponent(name)}/thumbnail`, init)
const dir = (sub: string) => path.join(root, 'spaces', space, sub)
const artwork = async (name: string, body: Uint8Array | string) => {
  await fs.mkdir(dir('artwork'), { recursive: true })
  await fs.writeFile(path.join(dir('artwork'), name), body)
}
const cached = () => fs.readdir(dir('thumbnails')).catch(() => [])
const picture = (width: number, height: number, background = '#c04020') =>
  sharp({ create: { width, height, channels: 4, background } })
/** Opens a thumbnail. From a file, because the server lets sharp read nothing else. */
const open = async (res: Response) => {
  const file = path.join(root, 'answer.webp')
  await fs.writeFile(file, Buffer.from(await res.arrayBuffer()))
  return sharp(file)
}
const sizeOf = async (res: Response) => {
  const { width, height, format } = await (await open(res)).metadata()
  return [format, width, height]
}

beforeAll(async () => {
  root = mkdtempSync(path.join(tmpdir(), 'floorplan-thumbs-'))
  const api = await createApi({ dataDir: root, templatesDir: path.resolve('examples') })
  server = http.createServer((req, res) => api(req, res, () => res.end()))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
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

describe('thumbnails', () => {
  it('are small WebPs with the proportions of the image, whatever its format', async () => {
    const image = picture(1200, 800)
    await artwork('a.png', await image.clone().png().toBuffer())
    await artwork('a.jpg', await image.clone().jpeg().toBuffer())
    await artwork('a.webp', await image.clone().webp().toBuffer())
    await artwork('a.gif', await image.clone().gif().toBuffer())
    await artwork('a.avif', await image.clone().avif().toBuffer())
    for (const ext of ['png', 'jpg', 'webp', 'gif', 'avif']) {
      const res = await get(`a.${ext}`)
      expect(res.headers.get('content-type')).toBe('image/webp')
      expect([ext, ...(await sizeOf(res))]).toEqual([ext, 'webp', 384, 256])
    }
  })

  it('never enlarge, cap the long side, and turn a photo upright', async () => {
    await artwork('small.png', await picture(40, 30).png().toBuffer())
    await artwork('long.png', await picture(4000, 100).png().toBuffer())
    await artwork('photo.jpg', await picture(1200, 800).jpeg().withMetadata({ orientation: 6 }).toBuffer())
    expect(await sizeOf(await get('small.png'))).toEqual(['webp', 40, 30])
    expect(await sizeOf(await get('long.png'))).toEqual(['webp', 1024, 26])
    expect(await sizeOf(await get('photo.jpg'))).toEqual(['webp', 256, 384])
  })

  it('keep transparency', async () => {
    await artwork('clear.png', await picture(600, 600, '#c0402000').png().toBuffer())
    const data = await (await open(await get('clear.png'))).raw().toBuffer()
    expect(data[3]).toBe(0)
  })

  it('are made once, apart from the artwork, and requests at the same time share the work', async () => {
    await artwork('a.png', await picture(900, 900).png().toBuffer())
    const answers = await Promise.all(Array.from({ length: 12 }, () => get('a.png')))
    expect(answers.map((r) => r.status)).toEqual(Array(12).fill(200))
    const [file, ...others] = await cached()
    expect(others).toEqual([])
    const made = await fs.stat(path.join(dir('thumbnails'), file))
    await get('a.png')
    expect((await fs.stat(path.join(dir('thumbnails'), file))).ino).toBe(made.ino)
    const list = (await (await fetch(`${base}/api/spaces/${space}/artwork`)).json()) as { name: string }[]
    expect(list.map((i) => i.name)).toEqual(['a.png'])
    expect(await fs.readdir(dir('artwork'))).toEqual(['a.png'])
  })

  it('all get kept when many are made at once', async () => {
    const names = Array.from({ length: 12 }, (_, i) => `${i}.png`)
    for (const n of names) await artwork(n, await picture(300, 300).png().toBuffer())
    await Promise.all(names.map((n) => get(n)))
    expect(await cached()).toHaveLength(12)
  })

  it('are still made for the others when the first to ask leaves', async () => {
    await artwork('a.png', await picture(3000, 3000).png().toBuffer())
    const leaving = new AbortController()
    const first = get('a.png', { signal: leaving.signal }).catch(() => 'left')
    const second = get('a.png')
    setTimeout(() => leaving.abort(), 10)
    await first
    expect((await second).status).toBe(200)
  })

  it('are made again when the image is replaced, dropping the old one', async () => {
    await artwork('a.png', await picture(600, 600).png().toBuffer())
    expect(await sizeOf(await get('a.png'))).toEqual(['webp', 256, 256])
    const before = await cached()
    await artwork('a.png', await picture(600, 300).png().toBuffer())
    expect(await sizeOf(await get('a.png'))).toEqual(['webp', 512, 256])
    const after = await cached()
    expect(after).toHaveLength(1)
    expect(after).not.toEqual(before)
  })

  it('send the original when none can be made: broken, cut short, SVG in disguise, or too many pixels', async () => {
    const noise = await sharp({
      create: {
        width: 400,
        height: 400,
        channels: 3,
        background: '#888',
        noise: { type: 'gaussian', mean: 128, sigma: 40 },
      },
    })
      .png()
      .toBuffer()
    await artwork('broken.png', 'not an image')
    await artwork('cut.png', noise.subarray(0, noise.length / 2))
    await artwork('drawing.png', '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"/>')
    await artwork('huge.png', await picture(9000, 9000).png().toBuffer())
    await artwork('huge.avif', await picture(4100, 4100).avif({ effort: 0 }).toBuffer())
    for (const name of ['broken.png', 'cut.png', 'drawing.png', 'huge.png', 'huge.avif']) {
      const res = await get(name, { redirect: 'manual' })
      expect([name, res.status, res.headers.get('location')]).toEqual([
        name,
        302,
        `/api/spaces/${space}/artwork/${name}`,
      ])
    }
    expect(await (await get('broken.png')).text()).toBe('not an image')
    expect(await cached()).toEqual([])
  })

  it('404 for images that are not there, and stay inside the library', async () => {
    expect((await get('nope.png')).status).toBe(404)
    expect((await get('../space.json')).status).toBe(404)
  })

  it('go with their space', async () => {
    await artwork('a.png', await picture(600, 600).png().toBuffer())
    await get('a.png')
    expect(await cached()).toHaveLength(1)
    await fetch(`${base}/api/spaces/${space}`, { method: 'DELETE' })
    await expect(fs.access(dir(''))).rejects.toThrow()
  })
})
