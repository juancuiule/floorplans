// Builds shader programs before the frame that needs them, so that frame does
// not wait for the graphics driver. One material at a time and only while
// nothing is being drawn: the programs build outside the page's thread, but
// frames drawn meanwhile would queue behind them.

import * as THREE from 'three'
import type { LightCount } from './lightCount'

/** How long nothing may have been drawn before building starts, in ms. */
const QUIET = 500
/** Longest stretch of work without giving the page a turn, in ms. */
const SLICE = 8

export interface Ahead {
  gl: THREE.WebGLRenderer
  scene: THREE.Scene
  camera: THREE.Camera
  /** The lights to build for. */
  lights: LightCount
}

/** A stand-in for the scene in the evening. Only the kinds and numbers of its lights matter: those of <Lights>, sun shadow off. */
function eveningStage({ spots, points }: LightCount): THREE.Scene {
  const stage = new THREE.Scene()
  stage.add(new THREE.HemisphereLight(), new THREE.AmbientLight(), new THREE.DirectionalLight())
  for (let i = 0; i < spots; i++) stage.add(new THREE.SpotLight())
  for (let i = 0; i < points; i++) stage.add(new THREE.PointLight())
  return stage
}

const materialsOf = (o: THREE.Object3D): THREE.MeshStandardMaterial[] =>
  // Lit materials are all MeshStandardMaterial here; the others do not depend on the lights.
  o instanceof THREE.Mesh ? [o.material].flat().filter((m) => m.isMeshStandardMaterial) : []

const turn = () => new Promise((r) => setTimeout(r))

export function shadersAhead() {
  let timer: ReturnType<typeof setTimeout> | undefined
  /** Goes up with every frame; building stops when it does. */
  let run = 0
  /** Per count of lights, the version of each material its program was built for. */
  const built = new Map<string, WeakMap<THREE.Material, number>>()
  // The composer draws the scene into a target, and programs for the screen differ (tone mapping, color space).
  const target = new THREE.WebGLRenderTarget(1, 1)

  async function build({ gl, scene, camera, lights }: Ahead) {
    const mine = run
    const key = `${lights.spots} ${lights.points}`
    const done = built.get(key) ?? new WeakMap<THREE.Material, number>()
    built.set(key, done)
    const meshes: THREE.Object3D[] = []
    scene.traverse((o) => void (materialsOf(o).length && meshes.push(o)))
    const stage = eveningStage(lights)
    let since = performance.now()
    for (const mesh of meshes) {
      const materials = materialsOf(mesh)
      if (materials.every((m) => done.get(m) === m.version)) continue
      if (gl.getContext().isContextLost()) return
      const before = gl.getRenderTarget()
      gl.setRenderTarget(target)
      const ready = gl.compileAsync(mesh, camera, stage)
      gl.setRenderTarget(before)
      for (const m of materials) done.set(m, m.version)
      await ready
      if (performance.now() - since > SLICE) {
        await turn()
        since = performance.now()
      }
      if (run !== mine) return
    }
  }

  return {
    /** Call after every frame: builds what `next` asks for once no frame has followed for a while. */
    afterFrame(next: () => Ahead | null) {
      run++
      clearTimeout(timer)
      timer = setTimeout(() => {
        const ahead = next()
        if (ahead) void build(ahead)
      }, QUIET)
    },
    dispose() {
      run++
      clearTimeout(timer)
      target.dispose()
    },
  }
}
