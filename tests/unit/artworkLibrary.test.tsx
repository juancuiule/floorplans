import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import type { LibraryImage } from '../../src/decor/api'
import { useDecor } from '../../src/decor/store'
import { ArtworkLibrary } from '../../src/ui/ArtworkLibrary'

const url = '/api/spaces/s1/artwork/a%20b.png'
const thumbnail = '/api/spaces/s1/thumbnails/x.webp'

async function show(image: LibraryImage) {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  useDecor.setState({ library: [image] })
  const host = document.createElement('div')
  const root = createRoot(host)
  await act(async () => root.render(<ArtworkLibrary query="" onClear={() => {}} />))
  const img = host.querySelector<HTMLImageElement>('.thumb img')!
  return { host, img, close: () => act(async () => root.unmount()) }
}

it('shows the thumbnail in the library, and hangs the image itself', async () => {
  const { host, img, close } = await show({ name: 'a b.png', url, thumbnail })
  expect(img.getAttribute('src')).toBe(thumbnail)
  Object.defineProperties(img, {
    complete: { value: true },
    naturalWidth: { value: 312 },
    naturalHeight: { value: 208 },
  })
  await act(async () => host.querySelector<HTMLButtonElement>('.thumb')!.click())
  expect(useDecor.getState().items.at(-1)).toMatchObject({
    kind: 'artwork',
    image: url,
    size: { w: 0.297, h: 0.21 },
  })
  await close()
})

it('shows the image itself when it has no thumbnail, or its thumbnail does not load', async () => {
  const without = await show({ name: 'a b.png', url })
  expect(without.img.getAttribute('src')).toBe(url)
  expect(without.img.hasAttribute('fetchpriority')).toBe(false)
  // The scene's way of asking: one download serves both.
  expect(without.img.getAttribute('crossorigin')).toBe('anonymous')
  await without.close()
  const broken = await show({ name: 'a b.png', url, thumbnail })
  await act(async () => broken.img.dispatchEvent(new Event('error')))
  expect(broken.img.getAttribute('src')).toBe(url)
  await broken.close()
})
