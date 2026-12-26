import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { FRAME_STYLES } from '../../decor/catalog'
import type { ArtworkItem } from '../../model/decor'
import { printPlane, usePrintTexture } from './printTexture'

const PAPER = '#f7f5f0'

/**
 * A framed print in local space: centered at the origin on the wall surface,
 * facing +z. The parent group handles position and facing.
 */
export function Artwork({ item }: { item: ArtworkItem }) {
  const texture = usePrintTexture(item.image)
  const { w, h } = item.size
  const style = FRAME_STYLES.find((s) => s.id === item.frame.style) ?? FRAME_STYLES[1]
  const framed = style.id !== 'none' && style.id !== 'canvas'
  const mat = framed ? item.frame.mat : 0

  const plane = useMemo(() => {
    const img = texture.image as { width: number; height: number } | undefined
    return printPlane(w, h, item.fit, img ? img.width / img.height : 1)
  }, [texture, w, h, item.fit])
  useEffect(() => () => plane.dispose(), [plane])

  const materials = useMemo(
    () => ({
      frame: new THREE.MeshStandardMaterial({ color: item.frame.color, roughness: 0.55 }),
      paper: new THREE.MeshStandardMaterial({ color: PAPER, roughness: 0.95 }),
      image: new THREE.MeshStandardMaterial({ map: texture, roughness: 0.85 }),
    }),
    [item.frame.color, texture],
  )
  useEffect(() => () => Object.values(materials).forEach((m) => m.dispose()), [materials])

  const innerW = w + mat * 2
  const innerH = h + mat * 2
  const fw = style.width
  const fd = style.depth
  const outerW = innerW + fw * 2
  const outerH = innerH + fw * 2

  if (style.id === 'none') {
    return (
      <group>
        <mesh position={[0, 0, 0.0015]} material={materials.paper} castShadow>
          <boxGeometry args={[w, h, 0.002]} />
        </mesh>
        <ImagePlane geometry={plane} z={0.0027} material={materials.image} />
      </group>
    )
  }

  if (style.id === 'canvas') {
    return (
      <group>
        <mesh position={[0, 0, fd / 2]} material={materials.frame} castShadow receiveShadow>
          <boxGeometry args={[w, h, fd]} />
        </mesh>
        <ImagePlane geometry={plane} z={fd + 0.0005} material={materials.image} />
      </group>
    )
  }

  // Framed: back board, four rails, passe-partout (paper), then the print.
  const recess = style.id === 'box' ? fd * 0.55 : style.id === 'float' ? fd * 0.5 : fd * 0.3
  const paperZ = fd - recess
  const floatLift = style.id === 'float' ? 0.006 : 0
  const rails: [number, number, number, number][] = [
    [0, outerH / 2 - fw / 2, outerW, fw],
    [0, -outerH / 2 + fw / 2, outerW, fw],
    [-outerW / 2 + fw / 2, 0, fw, innerH],
    [outerW / 2 - fw / 2, 0, fw, innerH],
  ]
  return (
    <group>
      <mesh position={[0, 0, 0.003]} material={materials.frame} castShadow>
        <boxGeometry args={[outerW, outerH, 0.006]} />
      </mesh>
      {rails.map(([x, y, rw, rh], i) => (
        <mesh key={i} position={[x, y, fd / 2]} material={materials.frame} castShadow receiveShadow>
          <boxGeometry args={[rw, rh, fd]} />
        </mesh>
      ))}
      <mesh position={[0, 0, paperZ]} material={materials.paper} receiveShadow>
        <planeGeometry args={[innerW, innerH]} />
      </mesh>
      {floatLift > 0 && (
        <mesh position={[0, 0, paperZ + floatLift / 2]} material={materials.paper} castShadow>
          <boxGeometry args={[w, h, floatLift]} />
        </mesh>
      )}
      <ImagePlane geometry={plane} z={paperZ + floatLift + 0.0008} material={materials.image} />
    </group>
  )
}

function ImagePlane({ geometry, z, material }: { geometry: THREE.PlaneGeometry; z: number; material: THREE.Material }) {
  return <mesh position={[0, 0, z]} geometry={geometry} material={material} receiveShadow />
}
