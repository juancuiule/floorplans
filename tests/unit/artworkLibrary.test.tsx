import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import { useDecor } from '../../src/decor/store'
import { ArtworkLibrary } from '../../src/ui/ArtworkLibrary'

it('shows thumbnails in the library, and hangs the image itself', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const url = '/api/spaces/s1/artwork/a%20b.png'
  useDecor.setState({ library: [{ name: 'a b.png', url }] })
  const host = document.createElement('div')
  const root = createRoot(host)
  await act(async () => root.render(<ArtworkLibrary query="" onClear={() => {}} />))
  const img = host.querySelector<HTMLImageElement>('.thumb img')!
  expect(img.getAttribute('src')).toBe(`${url}/thumbnail`)
  Object.defineProperties(img, {
    complete: { value: true },
    naturalWidth: { value: 384 },
    naturalHeight: { value: 256 },
  })
  await act(async () => host.querySelector<HTMLButtonElement>('.thumb')!.click())
  expect(useDecor.getState().items.at(-1)).toMatchObject({ kind: 'artwork', image: url, size: { w: 0.297, h: 0.21 } })
  await act(async () => root.unmount())
})
