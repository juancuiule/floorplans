import { useLoader } from '@react-three/fiber'
import { act, createElement, Suspense, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import * as THREE from 'three'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ArtworkItem } from '../../src/model/decor'
import { ArtworkBoundary } from '../../src/scene/decor/ArtworkBoundary'

// A print whose image did not load asks for it again, but not forever.

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

type Props = ComponentProps<typeof ArtworkBoundary>

let asked = 0
/** Whether the image loads when it is asked for. */
let there = false
let online = true
let image = 0
let close = async () => {}

/** Lets time pass, then what React asked for at the end of it load. */
const pass = async (ms: number) => {
  for (const t of [ms, 1, 1]) await act(() => vi.advanceTimersByTimeAsync(t))
}

async function hang() {
  const item = { id: 'a', kind: 'artwork', image: `/${++image}.png`, size: { w: 1, h: 1 } } as ArtworkItem
  const Print = () => {
    useLoader(THREE.TextureLoader, item.image)
    return createElement('p')
  }
  const host = document.createElement('div')
  const root = createRoot(host)
  close = () => act(async () => root.unmount())
  await act(async () =>
    root.render(
      createElement(
        Suspense,
        { fallback: null },
        createElement(ArtworkBoundary, { item } as Props, createElement(Print)),
      ),
    ),
  )
  await pass(0)
  return { print: () => !!host.querySelector('p'), blank: () => !!host.querySelector('mesh') }
}

beforeEach(() => {
  vi.useFakeTimers()
  asked = 0
  there = false
  online = true
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online)
  vi.spyOn(THREE.ImageLoader.prototype, 'load').mockImplementation((_url, onLoad, _progress, onError) => {
    asked++
    const ok = there
    setTimeout(() => (ok ? onLoad?.(new Image()) : onError?.(new Event('error'))))
    return new Image()
  })
})
afterEach(async () => {
  await close()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('shows the print once its image loads, and a blank one until then', async () => {
  const wall = await hang()
  expect(wall.blank()).toBe(true)
  there = true
  await pass(5_000)
  expect(wall.print()).toBe(true)
  expect(wall.blank()).toBe(false)
})

it('asks a few times for an image that is missing, with longer and longer pauses', async () => {
  await hang()
  const times: number[] = []
  for (let s = 0; s < 120; s++) {
    const before = asked
    await pass(1000)
    if (asked > before) times.push(s)
  }
  expect(times).toHaveLength(4)
  const pauses = times.map((t, i) => t - (times[i - 1] ?? 0))
  expect(pauses).toEqual([...pauses].sort((a, b) => a - b))
})

it('waits while the browser is offline, and asks again when it is back', async () => {
  const wall = await hang()
  online = false
  await pass(600_000)
  expect(asked).toBe(1)
  online = there = true
  await act(async () => void window.dispatchEvent(new Event('online')))
  await pass(10)
  expect(wall.print()).toBe(true)
})

it('stops asking when the print is taken down', async () => {
  await hang()
  await close()
  close = async () => {}
  await pass(600_000)
  await act(async () => void window.dispatchEvent(new Event('online')))
  expect(asked).toBe(1)
})
