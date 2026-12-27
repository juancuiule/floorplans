import { act, createElement, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import * as THREE from 'three'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setScope } from '../../src/decor/api'
import { useDecor } from '../../src/decor/store'
import { usePrintImage } from '../../src/scene/decor/printImage'
import { isLoading } from '../../src/scene/ready'

// What a print downloads and shows: the thumbnail, then the scene copy, or the image itself.

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/** Requests on their way, by URL; `answer` ends one. */
const asked: string[] = []
const waiting = new Map<string, (ok: boolean) => void>()
const texture = new Map<string, THREE.Texture>()

// Pictures stay loaded from one test to the next, so each test has its own.
const image = (name: string) => `/api/spaces/s1/artwork/${name}.png`
const small = (name: string) => `/api/spaces/s1/thumbnails/${name}.webp`
const scene = (name: string) => `/api/spaces/s1/thumbnails/${name}-scene.webp`
const entry = (name: string) => ({ name, url: image(name), thumbnail: small(name), scene: scene(name) })

let shown: string[]
let close = async () => {}

const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 5)))
const answer = async (url: string, ok = true) => {
  const end = waiting.get(url)
  if (!end) throw new Error(`Not asked for: ${url}. Asked: ${asked.join(', ')}`)
  waiting.delete(url)
  end(ok)
  await settle()
}
const list = async (library: object[]) => {
  useDecor.setState({ library: library as never, libraryAnswered: true })
  await settle()
}

/** Hangs prints; `shown` has what each has drawn, blanks included. */
async function hang(...images: string[]) {
  const Print = ({ url }: { url: string }) => {
    const t = usePrintImage(url)
    shown.push([...texture].find(([, x]) => x === t)![0])
    return null
  }
  const Blank = () => void shown.push('blank') as never
  const root = createRoot(document.createElement('div'))
  close = () => act(async () => root.unmount())
  await act(async () =>
    root.render(
      images.map((url, i) =>
        createElement(Suspense, { key: i, fallback: createElement(Blank) }, createElement(Print, { url })),
      ),
    ),
  )
  await settle()
}

beforeEach(() => {
  asked.length = 0
  waiting.clear()
  texture.clear()
  shown = []
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockImplementation((url) => {
    asked.push(url)
    return new Promise((ok, no) =>
      waiting.set(url, (fine) => {
        if (!fine) return no(new Error('cut'))
        texture.set(url, new THREE.Texture())
        ok(texture.get(url) as never)
      }),
    )
  })
  setScope('s1', 'p1')
  useDecor.setState({ library: [], libraryAnswered: false })
})
afterEach(async () => {
  await close()
  // Nothing stays on its way into the next test.
  while (waiting.size) await answer([...waiting.keys()][0])
  vi.restoreAllMocks()
})

it('shows the thumbnail, then the scene copy, and never asks for the image', async () => {
  await hang(image('p-a'), image('p-a'))
  expect(asked).toEqual([])
  await list([entry('p-a')])
  await answer(small('p-a'))
  expect(isLoading()).toBe(true)
  await answer(scene('p-a'))
  expect(isLoading()).toBe(false)
  expect(asked).toEqual([small('p-a'), scene('p-a')])
  // No blank between the two.
  const drawn = shown.slice(shown.indexOf(small('p-a')))
  expect(new Set(drawn)).toEqual(new Set([small('p-a'), scene('p-a')]))
  expect(drawn.at(-1)).toBe(scene('p-a'))
})

it('asks for the large pictures once every thumbnail is in', async () => {
  await hang(image('q-none'), image('q-a'), image('q-b'))
  await list([{ name: 'none', url: image('q-none') }, entry('q-a'), entry('q-b')])
  expect(asked).toEqual([small('q-a'), small('q-b')])
  await answer(small('q-a'))
  expect(asked).toHaveLength(2)
  await answer(small('q-b'), false)
  expect(asked.slice(2).sort()).toEqual([image('q-none'), scene('q-a'), scene('q-b')].sort())
})

it('shows the image itself without copies, without a list, and for images from elsewhere', async () => {
  const link = '/api/image?url=https%3A%2F%2Fexample.com%2Fa.png'
  await hang(link, image('r-a'))
  // Only the library's own images wait for its list.
  expect(asked).toEqual([link])
  await list([])
  await answer(image('r-a'))
  expect(asked).toEqual([link, image('r-a')])
  expect(shown.at(-1)).toBe(image('r-a'))
})

it('does not show a thumbnail that would look different on the wall', async () => {
  await hang(image('s-a'))
  await list([{ name: 'a', url: image('s-a'), thumbnail: small('s-a') }])
  expect(asked).toEqual([image('s-a')])
})

it('falls back to the image when a copy does not load, and keeps the thumbnail when nothing else does', async () => {
  await hang(image('t-a'))
  await list([entry('t-a')])
  await answer(small('t-a'), false)
  await answer(scene('t-a'), false)
  await answer(image('t-a'))
  expect(shown.at(-1)).toBe(image('t-a'))
  await close()
  await list([entry('t-b')])
  await hang(image('t-b'))
  await answer(small('t-b'))
  await answer(scene('t-b'), false)
  await answer(image('t-b'), false)
  expect(shown.at(-1)).toBe(small('t-b'))
  expect(isLoading()).toBe(false)
})
