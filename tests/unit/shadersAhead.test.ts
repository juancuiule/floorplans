import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { atTimeControls, offThePlan, shadersAhead } from '../../src/scene/shadersAhead'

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
  const begin = (gl: THREE.WebGLRenderer, scene: THREE.Scene, where = atTimeControls) => {
    const ahead = shadersAhead()
    stop = ahead.start()
    const draw = () =>
      ahead.afterFrame(() => ({ gl, scene, camera: new THREE.Camera(), lights: { spots: 1, points: 2 } }), where)
    draw()
    return draw
  }
  const fire = (id: string, e: Event) => document.getElementById(id)!.dispatchEvent(e)
  const point = (id: string, type = 'pointermove') => fire(id, new Event(type, { bubbles: true }))
  const press = (id: string, key: string) => fire(id, new KeyboardEvent('keydown', { key, bubbles: true }))
  beforeEach(() => {
    vi.useFakeTimers()
    document.body.innerHTML =
      '<div class="toolbar"><i id="views"></i><i id="clock" data-time-controls></i></div><i id="plan"></i>'
  })
  afterEach(() => {
    stop()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('builds two programs at a time, once the pointer is at the time controls', async () => {
    const { gl, built } = renderer()
    begin(gl, sceneOf(lit(), lit(), lit(), lit(), new THREE.MeshBasicMaterial()))
    await vi.advanceTimersByTimeAsync(1000)
    point('plan')
    point('views')
    await vi.advanceTimersByTimeAsync(1000)
    expect(built).toHaveLength(0)
    point('clock')
    await vi.advanceTimersByTimeAsync(10)
    expect(built).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1000)
    expect(built).toHaveLength(4)
  })

  it('builds what is hidden last', async () => {
    const { gl, built } = renderer()
    const [hidden, a, b] = [lit(), lit(), lit()]
    const scene = sceneOf(hidden, a, b)
    scene.children[0].visible = false
    begin(gl, scene)
    point('clock')
    await vi.advanceTimersByTimeAsync(1000)
    expect(built.map((p) => p.material)).toEqual([a, b, hidden])
  })

  it('waits for the frames to end', async () => {
    const { gl, built } = renderer()
    const draw = begin(gl, sceneOf(lit()))
    point('clock')
    for (let i = 0; i < 10; i++) {
      await vi.advanceTimersByTimeAsync(100)
      draw()
    }
    expect(built).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(210)
    expect(built).toHaveLength(1)
  })

  it.each([
    ['the pointer leaves', () => point('plan')],
    ['the plan is touched', () => point('plan', 'pointerdown')],
    ['a shortcut is pressed', () => press('clock', 'w')],
  ])('stops when %s, and goes on back at the controls', async (_, leave) => {
    const { gl, built } = renderer()
    begin(gl, sceneOf(lit(), lit(), lit(), lit()))
    await vi.advanceTimersByTimeAsync(210)
    point('clock')
    await vi.advanceTimersByTimeAsync(10)
    leave()
    // As the time popover does when it closes.
    point('clock', 'focusin')
    await vi.advanceTimersByTimeAsync(1000)
    expect(built).toHaveLength(2)
    point('clock')
    await vi.advanceTimersByTimeAsync(1000)
    expect(new Set(built.map((b) => b.material)).size).toBe(4)
  })

  it('builds for someone who gets to the controls with Tab', async () => {
    const { gl, built } = renderer()
    begin(gl, sceneOf(lit()))
    press('views', 'Tab')
    point('clock', 'focusin')
    await vi.advanceTimersByTimeAsync(1000)
    expect(built).toHaveLength(1)
  })

  it('builds in the evening while the pointer is off the plan', async () => {
    const { gl, built } = renderer()
    begin(gl, sceneOf(lit()), offThePlan)
    point('plan')
    await vi.advanceTimersByTimeAsync(1000)
    expect(built).toHaveLength(0)
    point('views')
    await vi.advanceTimersByTimeAsync(1000)
    expect(built).toHaveLength(1)
  })

  it('builds both sides of glass apart, and leaves the material as it was', async () => {
    const { gl, built } = renderer()
    const glass = lit({ transparent: true, side: THREE.DoubleSide })
    begin(gl, sceneOf(glass))
    point('clock')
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
    point('clock')
    await vi.advanceTimersByTimeAsync(1000)
    expect(without.built).toHaveLength(0)
    stop()
    vi.stubGlobal('navigator', { connection: { saveData: true } })
    const saving = renderer()
    begin(saving.gl, sceneOf(lit()))
    point('clock')
    await vi.advanceTimersByTimeAsync(1000)
    expect(saving.built).toHaveLength(0)
  })
})
