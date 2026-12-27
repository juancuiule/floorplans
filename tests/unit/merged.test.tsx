import { act, createRoot, extend, type ReconcilerRoot } from '@react-three/fiber'
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Merged } from '../../src/scene/Merged'

const wood = new THREE.MeshBasicMaterial()
const steel = new THREE.MeshBasicMaterial()
const box = new THREE.BoxGeometry()

/** Two wooden boxes that merge, one of steel that stays, all 2 m up. */
function Piece({ x, legs = 2 }: { x: number; legs?: number }) {
  return (
    <group position={[x, 0, 0]}>
      <Merged>
        <group position={[0, 2, 0]}>
          {Array.from({ length: legs }, (_, i) => (
            <mesh key={i} name={`leg ${i}`} geometry={box} material={wood} position={[i, 0, 0]} />
          ))}
          <mesh name="top" geometry={box} material={steel} />
        </group>
      </Merged>
    </group>
  )
}

extend(THREE as unknown as Parameters<typeof extend>[0])

describe('Merged', () => {
  let root: ReconcilerRoot<HTMLCanvasElement>
  let scene: THREE.Scene
  const at = (name: string) => new THREE.Vector3().setFromMatrixPosition(scene.getObjectByName(name)!.matrixWorld)
  const render = async (node: React.ReactNode) => {
    await act(async () => {
      scene = root.render(node).getState().scene
    })
  }

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    root = createRoot(document.createElement('canvas'))
    const gl = {
      render() {},
      setPixelRatio() {},
      setSize() {},
      shadowMap: {},
      xr: { addEventListener() {}, removeEventListener() {} },
    }
    await root.configure({
      gl: () => gl as unknown as THREE.WebGLRenderer,
      frameloop: 'never',
      size: { width: 8, height: 8, top: 0, left: 0 },
    })
  })
  afterEach(() => act(async () => root.unmount()))

  it('places only what is drawn on each frame', async () => {
    await render(<Piece x={0} legs={20} />)
    const placed = vi.spyOn(THREE.Object3D.prototype, 'updateMatrix')
    scene.updateMatrixWorld()
    // Scene, piece, <Merged>, its group, the top and the merged legs: not the 20 legs.
    expect(placed).toHaveBeenCalledTimes(6)
  })

  it('measures a merged piece where it is after a move', async () => {
    await render(<Piece x={0} />)
    scene.updateMatrixWorld()
    await render(<Piece x={5} />)
    scene.updateMatrixWorld()
    const bounds = new THREE.Box3().setFromObject(scene)
    expect(bounds.min.toArray()).toEqual([4.5, 1.5, -0.5])
    expect(bounds.max.toArray()).toEqual([6.5, 2.5, 0.5])
  })

  it('has an original in place again as soon as it is drawn itself', async () => {
    await render(<Piece x={0} />)
    scene.updateMatrixWorld()
    await render(<Piece x={5} />)
    scene.updateMatrixWorld()
    // One leg left: nothing to merge it with.
    await render(<Piece x={5} legs={1} />)
    expect(scene.getObjectByName('leg 0')!.visible).toBe(true)
    expect(at('leg 0').toArray()).toEqual([5, 2, 0])
    await render(<Piece x={7} legs={1} />)
    scene.updateMatrixWorld()
    expect(at('leg 0').toArray()).toEqual([7, 2, 0])
  })
})
