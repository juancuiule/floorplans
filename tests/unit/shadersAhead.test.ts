import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shadersAhead } from '../../src/scene/shadersAhead'

/** Stands in for the renderer: every program takes 50 ms. */
function renderer(extensions = ['KHR_parallel_shader_compile']) {
  const built: { material: THREE.Material; side: THREE.Side }[] = []
  const gl = {
    extensions: { has: (name: string) => extensions.includes(name) },
    getContext: () => ({ isContextLost: () => false }),
    getRenderTarget: () => null,
    setRenderTarget: () => {},
    compileAsync: (o: THREE.Mesh<THREE.BufferGeometry, THREE.Material>) => {
      built.push({ material: o.material, side: o.material.side })
      return new Promise((r) => setTimeout(r, 50))
    },
  }
  return { gl: gl as unknown as THREE.WebGLRenderer, built }
}

const lit = (o?: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(o)
function sceneOf(...materials: THREE.Material[]) {
  const scene = new THREE.Scene()
  for (const m of materials) scene.add(new THREE.Mesh(new THREE.BufferGeometry(), m))
  return scene
}

describe('shadersAhead', () => {
  let stop = () => {}
  const begin = (gl: THREE.WebGLRenderer, scene: THREE.Scene) => {
    const ahead = shadersAhead()
    stop = ahead.start()
    ahead.afterFrame(() => ({ gl, scene, camera: new THREE.Camera(), lights: { spots: 1, points: 2 } }))
    return ahead
  }
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => {
    stop()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('builds one program at a time, once it has been quiet', async () => {
    const { gl, built } = renderer()
    begin(gl, sceneOf(lit(), lit(), lit(), new THREE.MeshBasicMaterial()))
    await vi.advanceTimersByTimeAsync(190)
    expect(built).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(30)
    expect(built).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(built).toHaveLength(3)
  })

  it.each(['pointermove', 'pointerdown', 'wheel', 'keydown'])(
    'stops at a %s and goes on when it is over',
    async (type) => {
      const { gl, built } = renderer()
      begin(gl, sceneOf(lit(), lit(), lit()))
      await vi.advanceTimersByTimeAsync(210)
      for (let i = 0; i < 10; i++) {
        window.dispatchEvent(new Event(type))
        await vi.advanceTimersByTimeAsync(100)
      }
      expect(built).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(1000)
      expect(new Set(built.map((b) => b.material)).size).toBe(3)
    },
  )

  it('builds both sides of glass apart, and leaves the material as it was', async () => {
    const { gl, built } = renderer()
    const glass = lit({ transparent: true, side: THREE.DoubleSide })
    begin(gl, sceneOf(glass))
    await vi.advanceTimersByTimeAsync(210)
    expect(built.map((b) => b.side)).toEqual([THREE.BackSide])
    expect(glass.side).toBe(THREE.DoubleSide)
    await vi.advanceTimersByTimeAsync(1000)
    expect(built.map((b) => b.side)).toEqual([THREE.BackSide, THREE.FrontSide])
    expect(glass.side).toBe(THREE.DoubleSide)
  })

  it('builds nothing where the page would wait for it, or for someone saving data', async () => {
    const without = renderer([])
    begin(without.gl, sceneOf(lit()))
    await vi.advanceTimersByTimeAsync(1000)
    expect(without.built).toHaveLength(0)
    stop()
    vi.stubGlobal('navigator', { connection: { saveData: true } })
    const saving = renderer()
    begin(saving.gl, sceneOf(lit()))
    await vi.advanceTimersByTimeAsync(1000)
    expect(saving.built).toHaveLength(0)
  })
})
