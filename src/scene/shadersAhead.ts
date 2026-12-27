// Builds shader programs before the frame that needs them, so that frame does
// not wait for the graphics driver. They build outside the page's thread, but
// the driver holds up drawing for a moment as each is finished. So: a few at a
// time, only while nothing is drawn, and only while the person is at controls
// that may need them, where they are not moving the view.

import * as THREE from 'three'
import type { LightCount } from './lightCount'

/** How long nothing may have been drawn before building starts, in ms. */
const QUIET = 200
/** How many programs may be building. */
const AT_ONCE = 2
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

/** What tells where the person is on the page. */
const INPUTS = ['pointermove', 'pointerdown', 'wheel', 'keydown', 'focusin'] as const

/** Whether what was pointed at, pressed or focused last is a place to build at. */
export type Place = (at: Element) => boolean
/** The controls that can turn the day into the evening. */
export const atTimeControls: Place = (at) => at.closest('[data-time-controls]') !== null
/** Anywhere but the plan: a lamp is picked in the panel. */
export const offThePlan: Place = (at) => at.closest('.toolbar, .panel, .popover') !== null

/**
 * Whether to build anything unasked: not for someone saving data, nor where
 * the page itself would stand still for it.
 */
const welcome = (gl: THREE.WebGLRenderer) =>
  gl.extensions.has('KHR_parallel_shader_compile') &&
  !(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData

/** The sides three.js draws a material in, each with a program of its own. */
const sidesOf = (m: THREE.Material): THREE.Side[] =>
  m.transparent && m.side === THREE.DoubleSide && !m.forceSinglePass ? [THREE.BackSide, THREE.FrontSide] : [m.side]

const turn = () => new Promise((r) => setTimeout(r))

export function shadersAhead() {
  let timer: ReturnType<typeof setTimeout> | undefined
  /** Goes up with every frame, and when the person leaves the place to build at; building stops when it does. */
  let run = 0
  let lastFrame = 0
  let at: Element | null = null
  let place: Place = () => false
  let tabbed = false
  /** What to build, until all of it is. */
  let wanted: (() => Ahead | null) | null = null
  /** Per count of lights, the version of each material its program was built for. */
  const built = new Map<string, WeakMap<THREE.Material, number>>()
  // The composer draws the scene into a target, and programs for the screen differ (tone mapping, color space).
  const target = new THREE.WebGLRenderTarget(1, 1)

  /** Has the program built for one side of one material of `mesh`, which is as it was when this returns. */
  function compile(
    gl: THREE.WebGLRenderer,
    mesh: THREE.Mesh,
    material: THREE.Material,
    side: THREE.Side,
    camera: THREE.Camera,
    stage: THREE.Scene,
  ) {
    const own = { target: gl.getRenderTarget(), side: material.side, material: mesh.material, children: mesh.children }
    gl.setRenderTarget(target)
    mesh.material = material
    mesh.children = []
    if (side !== own.side) {
      material.side = side
      material.needsUpdate = true
    }
    const ready = gl.compileAsync(mesh, camera, stage)
    material.side = own.side
    mesh.material = own.material
    mesh.children = own.children
    gl.setRenderTarget(own.target)
    return ready
  }

  /** Builds what is missing, and tells whether it got to the end. */
  async function build({ gl, scene, camera, lights }: Ahead): Promise<boolean> {
    const mine = run
    const key = `${lights.spots} ${lights.points}`
    const done = built.get(key) ?? new WeakMap<THREE.Material, number>()
    built.set(key, done)
    const queue: { mesh: THREE.Mesh; m: THREE.Material }[] = []
    const queued = new Set<THREE.Material>()
    const add = (o: THREE.Object3D, hidden: boolean) => {
      for (const m of materialsOf(o)) {
        if (!m.visible && !hidden) continue
        // three.js counts up the version of glass with every frame, so once will do for it.
        if (queued.has(m) || (sidesOf(m).length > 1 ? done.has(m) : done.get(m) === m.version)) continue
        queued.add(m)
        queue.push({ mesh: o as THREE.Mesh, m })
      }
    }
    // What the next frame needs comes first, then what is hidden for now.
    scene.traverseVisible((o) => add(o, false))
    scene.traverse((o) => add(o, true))
    const stage = eveningStage(lights)
    const work = async () => {
      let since = performance.now()
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { mesh, m } = next
        for (const side of sidesOf(m)) {
          if (gl.getContext().isContextLost()) return
          await compile(gl, mesh, m, side, camera, stage)
          if (performance.now() - since > SLICE) {
            await turn()
            since = performance.now()
          }
          if (run !== mine) return
        }
        done.set(m, m.version)
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, work))
    return run === mine
  }

  function plan() {
    run++
    clearTimeout(timer)
    if (!wanted || !at || !place(at)) return
    const next = wanted
    timer = setTimeout(
      async () => {
        const ahead = next()
        if (!ahead || !welcome(ahead.gl) || (await build(ahead))) if (wanted === next) wanted = null
      },
      Math.max(0, lastFrame + QUIET - performance.now()),
    )
  }
  function onInput(e: Event) {
    // A popover that closes hands its focus back: only focus moved with Tab is the person's own.
    if (e.type === 'focusin' && !tabbed) return
    const key = e instanceof KeyboardEvent ? e.key : null
    if (key !== null) tabbed = key === 'Tab'
    const was = at !== null && place(at)
    // Any other key may be a shortcut that moves the view.
    const moves = key !== null && !['Tab', 'Enter', ' '].includes(key)
    at = !moves && e.target instanceof Element ? e.target : null
    if ((at !== null && place(at)) !== was) plan()
  }

  return {
    /** Call after every frame: builds what `next` asks for once no other has followed for a while and the person is at `where`. */
    afterFrame(next: () => Ahead | null, where: Place) {
      lastFrame = performance.now()
      wanted = next
      place = where
      plan()
    },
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
