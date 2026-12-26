import { useLoader } from '@react-three/fiber'
import { useLayoutEffect } from 'react'
import * as THREE from 'three'
import type { ArtworkItem } from '../../model/decor'

/** Prints on the wall per image: the image leaves the GPU with its last one. */
const prints = new WeakMap<THREE.Texture, number>()

/**
 * The image's texture, on the GPU once however many prints show it, from the first
 * time one is in view. It is shared: a print crops the image with the UVs of its
 * plane, never with the texture.
 */
export function usePrintTexture(image: string): THREE.Texture {
  const texture = useLoader(THREE.TextureLoader, image)
  // Before the first frame with it: changing these later would upload the image again.
  useLayoutEffect(() => {
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 8
    prints.set(texture, (prints.get(texture) ?? 0) + 1)
    return () => {
      const left = (prints.get(texture) ?? 1) - 1
      prints.set(texture, left)
      // Only the GPU copy goes: the loader keeps the image, and a new print uploads it again.
      if (left === 0) texture.dispose()
    }
  }, [texture])
  return texture
}

/**
 * The plane a print shows its image on, `w` x `h` meters. "cover" fills it and crops
 * the image around its center; "contain" shrinks it to the image's shape.
 */
export function printPlane(w: number, h: number, fit: ArtworkItem['fit'], imageAspect: number): THREE.PlaneGeometry {
  const printAspect = w / h
  if (fit === 'contain')
    return imageAspect > printAspect
      ? new THREE.PlaneGeometry(w, w / imageAspect)
      : new THREE.PlaneGeometry(h * imageAspect, h)
  const plane = new THREE.PlaneGeometry(w, h)
  const u = Math.min(1, printAspect / imageAspect)
  const v = Math.min(1, imageAspect / printAspect)
  const uv = plane.attributes.uv
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5 + (uv.getX(i) - 0.5) * u, 0.5 + (uv.getY(i) - 0.5) * v)
  return plane
}
