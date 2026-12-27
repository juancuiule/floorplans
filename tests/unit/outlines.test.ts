import { act, createRoot, extend, type ReconcilerRoot } from '@react-three/fiber'
import { createElement as h, type ReactNode } from 'react'
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FURNITURE } from '../../src/decor/furnitureCatalog'
import type { FurnitureItem, FurnitureType } from '../../src/model/decor'
import { Box } from '../../src/scene/Box'
import { Furniture } from '../../src/scene/decor/furniture/Furniture'
import { Merged } from '../../src/scene/Merged'
import { firstSolid, raycastOutline } from '../../src/scene/pick'

extend(THREE as unknown as Parameters<typeof extend>[0])

const surface = new THREE.MeshBasicMaterial()
const edge = new THREE.LineBasicMaterial()
const pieces = (Object.keys(FURNITURE) as FurnitureType[]).map((type) => {
  const { size, finish, options } = FURNITURE[type]
  return { kind: 'furniture', id: type, type, at: [0, 0, 0], rotation: 0, size, finish, options } as FurnitureItem
})

let root: ReconcilerRoot<HTMLCanvasElement>
let scene: THREE.Scene

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(document.createElement('canvas'))
  const gl = {
    render() {},
    setSize() {},
    setPixelRatio() {},
    shadowMap: {},
    xr: { addEventListener() {}, removeEventListener() {} },
  }
  await root.configure({
    gl: () => gl as unknown as THREE.WebGLRenderer,
    frameloop: 'never',
    size: { width: 100, height: 100, top: 0, left: 0 },
  })
})
afterEach(() => act(async () => root.unmount()))

async function show(node: ReactNode) {
  await act(async () => {
    scene = root.render(node).getState().scene
  })
  scene.updateMatrixWorld(true)
}

/** What a ray straight down at (x, z) hits. */
function hitsAt(x: number, z: number) {
  const rc = new THREE.Raycaster(new THREE.Vector3(x, 5, z), new THREE.Vector3(0, -1, 0))
  return rc.intersectObject(scene, true)
}
const lines = (hits: THREE.Intersection[]) => hits.filter((i) => (i.object as THREE.LineSegments).isLineSegments).length

const boxes = (n: number) =>
  Array.from({ length: n }, (_, i) =>
    h(Box, { key: i, size: [0.2, 0.2, 0.2], position: [i * 0.3, 0, 0], material: surface, edgeMaterial: edge }),
  )

describe('outlines under the pointer', () => {
  it('give no hits once a surface was hit', async () => {
    await show(boxes(8))
    const hits = hitsAt(0, 0)
    expect(firstSolid(hits)).toBeDefined()
    expect(lines(hits)).toBe(0)
  })

  it('give one hit, not one per segment, beside the model', async () => {
    await show(boxes(8))
    const hits = hitsAt(0, 0.5)
    expect(hits).toHaveLength(1)
    expect(lines(hits)).toBe(1)
    expect(firstSolid(hits)).toBeUndefined()
    expect(hitsAt(0, 3)).toHaveLength(0)
  })

  it('stay that way when merged, and when a later render merges less', async () => {
    await show(h(Merged, null, boxes(8)))
    expect(lines(hitsAt(0, 0.5))).toBe(1)
    // One box left: its own outline shows again, no longer merged.
    await show(h(Merged, null, boxes(1)))
    expect(lines(hitsAt(0, 0.5))).toBe(1)
    expect(lines(hitsAt(0, 0))).toBe(0)
  })

  it('answer the same way in every piece of furniture', async () => {
    await show(pieces.map((item) => h(Furniture, { key: item.id, item })))
    const outlines: THREE.Object3D[] = []
    scene.traverse((o) => {
      if ((o as THREE.LineSegments).isLineSegments && o.visible) outlines.push(o)
    })
    expect(outlines.length).toBeGreaterThan(pieces.length / 2)
    expect(outlines.filter((o) => o.raycast !== raycastOutline)).toHaveLength(0)
  })
})
