import { useLoader } from '@react-three/fiber'
import { useSyncExternalStore } from 'react'
import * as THREE from 'three'
import { isLibraryImage } from '../../decor/api'
import { useDecor } from '../../decor/store'
import { startLoading } from '../ready'

// What a print shows of its image. The library's images are downloaded in full
// only when there is nothing lighter (server/thumbnails.ts): the thumbnail shows
// first, and the scene copy takes its place once it is in. The layout knows only
// the image itself.

/** The picture of an image so far. It changes at most once, to the final one. */
interface PrintImage {
  texture: () => THREE.Texture
  subscribe: (changed: () => void) => () => void
}

const textures = new THREE.TextureLoader()

/** How long prints wait for the library's list before they ask for the image itself, in ms. */
const LIST_WAIT = 3000
/** How long large pictures wait when no thumbnail comes in, in ms: one that hangs holds nothing back for longer. */
const THUMBNAIL_WAIT = 10_000
/** Pauses before asking again for a picture that did not load, in ms. After the last, only a new connection does. */
const PAUSES = [1000, 4000, 15_000, 60_000]

/** Thumbnails on their way, and the large pictures that wait for them. */
const small = new Set<symbol>()
const held: (() => void)[] = []
let stalled: ReturnType<typeof setTimeout> | undefined

const release = () => {
  clearTimeout(stalled)
  // Those that hang no longer count.
  small.clear()
  for (const go of held.splice(0)) go()
}
const releaseLater = () => {
  clearTimeout(stalled)
  stalled = setTimeout(release, THUMBNAIL_WAIT)
}

async function loadSmall(url: string): Promise<THREE.Texture> {
  const asked = Symbol()
  small.add(asked)
  releaseLater()
  try {
    return await textures.loadAsync(url)
  } finally {
    if (small.delete(asked)) {
      if (small.size === 0) release()
      else releaseLater()
    }
  }
}

/** Loads a large picture, after every thumbnail: together, they would all come in at the end. */
async function loadLarge(url: string): Promise<THREE.Texture> {
  // The other prints of the same render ask for their thumbnails first.
  await new Promise((r) => setTimeout(r))
  if (small.size > 0) await new Promise<void>((r) => held.push(r))
  return textures.loadAsync(url)
}

/** The library's entry for an image, once the list has been read. Images from elsewhere have none. */
async function entryOf(image: string) {
  if (!isLibraryImage(image)) return
  if (!useDecor.getState().libraryAnswered)
    await new Promise<void>((r) => {
      const done = () => {
        clearTimeout(late)
        stop()
        r()
      }
      const late = setTimeout(done, LIST_WAIT)
      const stop = useDecor.subscribe((s) => s.libraryAnswered && done())
    })
  return useDecor.getState().library.find((i) => i.url === image)
}

/** Resolves after `ms` with false, or as soon as the browser is back online with true. Offline, only then. */
const pause = (ms: number | undefined) =>
  new Promise<boolean>((resolve) => {
    const online = () => end(true)
    const timer = ms === undefined || !navigator.onLine ? undefined : setTimeout(() => end(false), ms)
    const end = (back: boolean) => {
      clearTimeout(timer)
      window.removeEventListener('online', online)
      resolve(back)
    }
    window.addEventListener('online', online)
  })

/** Asks again for a picture that did not load: a few times, and whenever the browser is back online. */
async function askAgain(ask: () => Promise<THREE.Texture>): Promise<THREE.Texture> {
  for (let i = 0; ;) {
    i = (await pause(PAUSES[i])) ? 0 : i + 1
    const texture = await ask().catch(() => null)
    if (texture) return texture
  }
}

async function load(image: string): Promise<PrintImage> {
  const { thumbnail, scene } = (await entryOf(image)) ?? {}
  const ask = () => (scene && scene !== image ? loadLarge(scene).catch(() => loadLarge(image)) : loadLarge(image))
  // Asked for in this order, and whichever is in first shows: a thumbnail that hangs keeps no print blank.
  const first = thumbnail && scene ? loadSmall(thumbnail) : null
  const final = ask()
  let shown = first ? await Promise.any([first, final]).catch(() => final) : await final
  const prints = new Set<() => void>()
  const show = (t: THREE.Texture) => {
    if (t === shown) return
    shown = t
    for (const changed of prints) changed()
  }
  // For window.__ready, a picture that failed is over, even if it is asked for again.
  const over = startLoading()
  final
    .then(show, (e) => {
      console.warn(`${image} stays a thumbnail for now:`, e)
      void askAgain(ask).then(show)
    })
    .finally(over)
  return {
    texture: () => shown,
    subscribe: (changed) => {
      prints.add(changed)
      return () => prints.delete(changed)
    },
  }
}

class PrintImageLoader extends THREE.Loader<PrintImage> {
  load(image: string, onLoad: (p: PrintImage) => void, _?: unknown, onError?: (e: unknown) => void) {
    load(image).then(onLoad, onError)
  }
}

/** The texture of an image on a wall, shared by its prints. Suspends until there is something to show. */
export function usePrintImage(image: string): THREE.Texture {
  const print = useLoader(PrintImageLoader, image)
  return useSyncExternalStore(print.subscribe, print.texture)
}
