// Builds shader programs before the frame that needs them, so that frame does
// not wait for the graphics driver. One program at a time, and only while
// nothing is drawn and nobody touches the page: they build outside the page's
// thread, but the driver holds up drawing for a moment as each is finished.

import * as THREE from 'three'
import type { LightCount } from './lightCount'

/** How long nothing may have been drawn, moved or pressed before building starts, in ms. */
const QUIET = 200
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

/** What may come right before the view or something in it moves. */
const INPUTS = ['pointermove', 'pointerdown', 'wheel', 'keydown'] as const

/**
 * Whether to build anything unasked: not for someone saving data, nor where
 * the page itself would stand still for it.
 */
const welcome = (gl: THREE.WebGLRenderer) =>
  gl.extensions.has('KHR_parallel_shader_compile') &&
  !(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData

/** `mesh` with only this one of its materials and no children. Its other traits (instancing, vertex colors) pick the program too. */
const wearing = (mesh: THREE.Object3D, material: THREE.Material): THREE.Object3D =>
  Object.create(mesh, { material: { value: material }, children: { value: [] } })

/** The sides three.js draws a material in, each with a program of its own. */
const sidesOf = (m: THREE.Material): THREE.Side[] =>
  m.transparent && m.side === THREE.DoubleSide && !m.forceSinglePass ? [THREE.BackSide, THREE.FrontSide] : [m.side]

const turn = () => new Promise((r) => setTimeout(r))

export function shadersAhead() {
  let timer: ReturnType<typeof setTimeout> | undefined
  /** Goes up with every frame and input; building stops when it does. */
  let run = 0
  /** What to build, until all of it is. */
  let wanted: (() => Ahead | null) | null = null
  /** Per count of lights, the version of each material its program was built for. */
  const built = new Map<string, WeakMap<THREE.Material, number>>()
  // The composer draws the scene into a target, and programs for the screen differ (tone mapping, color space).
  const target = new THREE.WebGLRenderTarget(1, 1)

  /** Builds what is missing, and tells whether it got to the end. */
  async function build({ gl, scene, camera, lights }: Ahead): Promise<boolean> {
    const mine = run
    const key = `${lights.spots} ${lights.points}`
    const done = built.get(key) ?? new WeakMap<THREE.Material, number>()
    built.set(key, done)
    const meshes: THREE.Object3D[] = []
    scene.traverse((o) => void (materialsOf(o).length && meshes.push(o)))
    const stage = eveningStage(lights)
    let since = performance.now()
    for (const mesh of meshes) {
      for (const m of materialsOf(mesh)) {
        const sides = sidesOf(m)
        // three.js counts up the version of glass with every frame, so once will do for it.
        if (sides.length > 1 ? done.has(m) : done.get(m) === m.version) continue
        const own = m.side
        for (const side of sides) {
          if (gl.getContext().isContextLost()) return true
          const before = gl.getRenderTarget()
          gl.setRenderTarget(target)
          if (side !== own) {
            m.side = side
            m.needsUpdate = true
          }
          const ready = gl.compileAsync(wearing(mesh, m), camera, stage)
          m.side = own
          gl.setRenderTarget(before)
          await ready
          if (performance.now() - since > SLICE) {
            await turn()
            since = performance.now()
          }
          if (run !== mine) return false
        }
        done.set(m, m.version)
      }
    }
    return true
  }

  function whenQuiet(next: () => Ahead | null) {
    run++
    clearTimeout(timer)
    wanted = next
    timer = setTimeout(async () => {
      const ahead = next()
      if (!ahead || !welcome(ahead.gl) || (await build(ahead))) wanted = null
    }, QUIET)
  }
  const onInput = () => {
    if (wanted) whenQuiet(wanted)
  }

  return {
    /** Call after every frame: builds what `next` asks for once no frame or input has followed for a while. */
    afterFrame: whenQuiet,
    /** Starts listening for input; returns what stops it all. */
    start() {
      for (const type of INPUTS) window.addEventListener(type, onInput, { capture: true, passive: true })
      return () => {
        for (const type of INPUTS) window.removeEventListener(type, onInput, { capture: true })
        run++
        clearTimeout(timer)
        wanted = null
        target.dispose()
      }
    },
  }
}
