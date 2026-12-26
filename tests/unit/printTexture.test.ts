import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { printPlane, usePrintTexture } from '../../src/scene/decor/printTexture'

// How a print crops its image, and when the image leaves the GPU.

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// The loader's contract: one texture per image.
const loaded = vi.hoisted(() => new Map<string, unknown>())
vi.mock('@react-three/fiber', () => ({
  useLoader: (_loader: unknown, image: string) => {
    if (!loaded.has(image)) loaded.set(image, new THREE.Texture())
    return loaded.get(image)
  },
}))

/** The plane's size and the part of the image it shows: [left, bottom, right, top]. */
function shown(plane: THREE.PlaneGeometry) {
  const uv = plane.attributes.uv
  // Corners in PlaneGeometry's order: top left, top right, bottom left, bottom right.
  return {
    size: [plane.parameters.width, plane.parameters.height],
    image: [uv.getX(2), uv.getY(2), uv.getX(1), uv.getY(1)],
  }
}

describe('printPlane', () => {
  it('cover fills the print and crops the image around its center', () => {
    expect(shown(printPlane(0.5, 1, 'cover', 1))).toEqual({ size: [0.5, 1], image: [0.25, 0, 0.75, 1] })
    expect(shown(printPlane(1, 0.5, 'cover', 1))).toEqual({ size: [1, 0.5], image: [0, 0.25, 1, 0.75] })
    expect(shown(printPlane(0.4, 0.4, 'cover', 1))).toEqual({ size: [0.4, 0.4], image: [0, 0, 1, 1] })
  })
  it('contain shows the whole image, in its own shape, inside the print', () => {
    expect(shown(printPlane(0.5, 1, 'contain', 2))).toEqual({ size: [0.5, 0.25], image: [0, 0, 1, 1] })
    expect(shown(printPlane(1, 0.5, 'contain', 0.5))).toEqual({ size: [0.25, 0.5], image: [0, 0, 1, 1] })
  })
})

describe('usePrintTexture', () => {
  const Print = ({ image }: { image: string }) => {
    usePrintTexture(image)
    return null
  }
  const wall = () => {
    const root = createRoot(document.createElement('div'))
    return (...ids: string[]) =>
      act(() => root.render(ids.map((id) => createElement(Print, { key: id, image: 'poster.png' }))))
  }

  it('leaves the GPU with the last print of the image, and not before', () => {
    const show = wall()
    show('a', 'b')
    const texture = loaded.get('poster.png') as THREE.Texture
    const disposed = vi.fn()
    texture.addEventListener('dispose', disposed)
    show('b')
    expect(disposed).toHaveBeenCalledTimes(0)
    show()
    expect(disposed).toHaveBeenCalledTimes(1)
    // Hung again (undo), then taken down again.
    show('a')
    expect(disposed).toHaveBeenCalledTimes(1)
    show()
    expect(disposed).toHaveBeenCalledTimes(2)
  })

  it('shares one texture, set up for color and never marked for another upload', () => {
    const show = wall()
    show('a')
    const texture = loaded.get('poster.png') as THREE.Texture
    const version = texture.version
    show('a', 'b')
    expect(texture.version).toBe(version)
    expect(texture.colorSpace).toBe(THREE.SRGBColorSpace)
    expect(texture.anisotropy).toBe(8)
    show()
  })
})
