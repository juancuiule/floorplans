// @ts-expect-error -- n8ao ships no types
import { N8AOPostPass } from 'n8ao'
import * as THREE from 'three'
import { beforeEach, describe, expect, it } from 'vitest'
import { drawSeeThroughOnly, withSeeThroughOnly } from '../../src/scene/seeThrough'

type AnyPass = Parameters<typeof drawSeeThroughOnly>[0] & { setDepthTexture(t: THREE.Texture): void }

const mesh = (name: string, params: THREE.MeshBasicMaterialParameters = {}) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(params))
  m.name = name
  return m
}

/** A scene with every case the see-through pass tells apart. */
function build() {
  const scene = new THREE.Scene()
  scene.background = new THREE.Color('white')
  const named = <T extends THREE.Object3D>(o: T, name: string) => Object.assign(o, { name })
  const room = named(new THREE.Group(), 'room')
  const away = named(new THREE.Group(), 'away')
  away.visible = false
  away.add(mesh('hidden glass', { transparent: true }), named(new THREE.PointLight(), 'hidden light'))
  const wall = mesh('wall')
  wall.add(mesh('glass on a wall', { transparent: true }))
  const glass = mesh('glass', { transparent: true, depthWrite: false })
  glass.add(mesh('knob'), mesh('glass on glass', { transparent: true, depthWrite: false }))
  const outline = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ transparent: true }))
  const sides = mesh('two materials')
  sides.material = [new THREE.MeshBasicMaterial({ transparent: true })] as unknown as THREE.MeshBasicMaterial
  room.add(wall, glass, mesh('curtain', { transparent: true }), named(outline, 'outline'), sides)
  room.add(named(new THREE.PointLight(), 'lamp'), away)
  scene.add(named(new THREE.AmbientLight(), 'ambient'), room)
  return scene
}

/** What a render of the scene would draw and light with, in order. */
function drawn(scene: THREE.Object3D) {
  const out: string[] = []
  scene.traverseVisible((o) => {
    if ((o as THREE.Mesh).material || (o as THREE.Light).isLight) out.push(o.name)
  })
  return out
}

/** Stands in for the WebGL renderer: notes what each render of the scene draws, and how many objects it walks. */
function recorder(scene: THREE.Scene) {
  const renders: { drawn: string[]; background: unknown }[] = []
  let walked = 0
  const target = {
    capabilities: {},
    xr: { enabled: false },
    getClearColor: (c: THREE.Color) => c,
    getClearAlpha: () => 1,
    getContext: () => ({}),
    render(o: THREE.Object3D) {
      if (o !== scene) return
      renders.push({ drawn: drawn(scene), background: scene.background })
      scene.traverse(() => walked++)
    },
  }
  const renderer = new Proxy(target, { get: (t, k) => (k in t ? t[k as keyof typeof t] : () => {}) })
  return { renderer: renderer as unknown as THREE.WebGLRenderer, renders, walked: () => walked }
}

describe('see-through surfaces in the ambient occlusion', () => {
  let scene: THREE.Scene
  beforeEach(() => {
    scene = build()
  })

  function run(patch: boolean) {
    const pass = new N8AOPostPass(scene, new THREE.PerspectiveCamera(), 8, 8) as AnyPass
    const undo = patch ? drawSeeThroughOnly(pass) : undefined
    pass.setDepthTexture(new THREE.Texture())
    const r = recorder(scene)
    // The first render finds out there is something see-through, the second is an ordinary one.
    for (let i = 0; i < 2; i++)
      pass.render(r.renderer, new THREE.WebGLRenderTarget(8, 8), new THREE.WebGLRenderTarget(8, 8))
    undo?.()
    return r
  }

  // Fails if a new n8ao wants more of the scene than its see-through surfaces.
  it('draws what N8AO draws on its own, in the same order', () => {
    const own = run(false)
    const ours = run(true)
    expect(own.renders.length).toBeGreaterThanOrEqual(2)
    expect(own.renders[0].drawn).toEqual(['ambient', 'glass', 'glass on glass', 'lamp'])
    expect(ours.renders).toEqual(own.renders)
  })

  it('walks a handful of objects however many the scene has', () => {
    for (let i = 0; i < 500; i++) scene.add(new THREE.Group().add(mesh(`box ${i}`)))
    expect(run(false).walked()).toBeGreaterThan(2000)
    expect(run(true).walked()).toBeLessThan(60)
  })

  it('leaves the scene as it was, also when drawing fails', () => {
    const before = scene.children
    const visible = drawn(scene)
    run(true)
    expect(() =>
      withSeeThroughOnly(scene, () => {
        expect(scene.matrixWorldAutoUpdate).toBe(false)
        throw new Error('lost')
      }),
    ).toThrow('lost')
    expect(scene.children).toBe(before)
    expect(scene.matrixWorldAutoUpdate).toBe(true)
    expect(drawn(scene)).toEqual(visible)
    expect(scene.children[1].parent).toBe(scene)
  })

  it('gives the pass its own render back', () => {
    const pass = new N8AOPostPass(scene, new THREE.PerspectiveCamera(), 8, 8) as AnyPass
    const { render } = pass
    const undo = drawSeeThroughOnly(pass)
    expect(pass.render).not.toBe(render)
    undo?.()
    expect(pass.render).toBe(render)
  })
})
