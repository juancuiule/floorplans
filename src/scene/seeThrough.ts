import type { Pass } from 'postprocessing'
import type * as THREE from 'three'

type Drawable = THREE.Object3D & { material?: THREE.Material | THREE.Material[]; isLight?: boolean }

/** What N8AO draws again for see-through surfaces: those, and the lights on them. */
function collect(o: Drawable, out: THREE.Object3D[]) {
  if (!o.visible) return
  if (o.isLight) out.push(o)
  else if (o.material) {
    // N8AO hides anything else that has a material, and what hangs below it goes too.
    // With several materials it sets `visible` to undefined, which three.js still draws.
    if (Array.isArray(o.material) || o.material.transparent || o.userData.cannotReceiveAO) out.push(o)
  } else for (const child of o.children) collect(child, out)
}

/** Runs `draw` while `scene` holds only its lights and see-through objects, where the last render left them. */
export function withSeeThroughOnly(scene: THREE.Scene, draw: () => void) {
  const { children, matrixWorldAutoUpdate } = scene
  const kept: THREE.Object3D[] = []
  for (const child of children) collect(child, kept)
  scene.children = kept
  scene.matrixWorldAutoUpdate = false
  try {
    draw()
  } finally {
    scene.children = children
    scene.matrixWorldAutoUpdate = matrixWorldAutoUpdate
  }
}

/**
 * Ref for <N8AO>. To leave see-through surfaces out of the shading, the pass
 * walks the whole scene four times and renders it twice more, each frame, with
 * everything else hidden. It uses the scene for nothing else, so it gets one
 * without the rest: same picture, no walking. It runs after the composer drew
 * the scene, so the world matrices are the frame's.
 */
export function drawSeeThroughOnly(pass: (Pass & { scene: THREE.Scene }) | null) {
  if (!pass) return
  const render = pass.render
  pass.render = (...args) => withSeeThroughOnly(pass.scene, () => render.apply(pass, args))
  return () => {
    pass.render = render
  }
}
