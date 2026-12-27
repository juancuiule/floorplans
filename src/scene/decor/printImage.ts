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

/** Thumbnails on their way, and the large pictures that wait for them. */
let small = 0
const held: (() => void)[] = []

async function loadSmall(url: string): Promise<THREE.Texture> {
  small++
  try {
    return await textures.loadAsync(url)
  } finally {
    if (--small === 0) for (const go of held.splice(0)) go()
  }
}

/** Loads a large picture, after every thumbnail: together, they would all come in at the end. */
async function loadLarge(url: string): Promise<THREE.Texture> {
  // The other prints of the same render ask for their thumbnails first.
  await new Promise((r) => setTimeout(r))
  if (small > 0) await new Promise<void>((r) => held.push(r))
  return textures.loadAsync(url)
}

/** The library's entry for an image, once the list has been read. Images from elsewhere have none. */
async function entryOf(image: string) {
  if (!isLibraryImage(image)) return
  if (!useDecor.getState().libraryAnswered)
    await new Promise<void>((r) => {
      const stop = useDecor.subscribe((s) => {
        if (!s.libraryAnswered) return
        stop()
        r()
      })
    })
  return useDecor.getState().library.find((i) => i.url === image)
}

async function load(image: string): Promise<PrintImage> {
  const { thumbnail, scene } = (await entryOf(image)) ?? {}
  const final = () => (scene && scene !== image ? loadLarge(scene).catch(() => loadLarge(image)) : loadLarge(image))
  const texture = thumbnail && scene ? await loadSmall(thumbnail).catch(() => null) : null
  if (!texture) {
    const only = await final()
    return { texture: () => only, subscribe: () => () => {} }
  }
  let shown = texture
  const prints = new Set<() => void>()
  const loaded = startLoading()
  final()
    .then((t) => {
      shown = t
      for (const changed of prints) changed()
    })
    .catch((e) => console.warn(`${image} stays a thumbnail:`, e))
    .finally(loaded)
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
