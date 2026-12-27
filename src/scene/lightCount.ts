// The lights of the evening: downlights, lamps and cabinet strips. three.js
// builds the number of lights into the shader of every lit material, so a new
// count means new shader programs, and the page stands still while the
// graphics driver builds them. NightLights.tsx uses this to keep the count steady.

import type * as THREE from 'three'

/** Point lights are rounded up to a multiple of this with spare, black ones. Each spare costs a little on every pixel. */
export const STEP = 2

/** What one light takes of the uniform vectors a fragment shader may use, and what to leave for everything else in it. */
const SPOT_VECTORS = 7
const POINT_VECTORS = 4
const OTHER_VECTORS = 64

export interface LightCount {
  spots: number
  points: number
}

const vectors = ({ spots, points }: LightCount) => spots * SPOT_VECTORS + points * POINT_VECTORS

/**
 * Whether shaders with this many lights can be built unasked. The driver holds
 * up drawing as it finishes each program, for longer the more lights are in it:
 * about 25 ms in a home of five rooms, which passes for a frame, and 100 ms in
 * one of 20, which would show if the view starts to move just then.
 */
export const quickToBuild = (count: LightCount) => vectors(count) <= 96

/**
 * How many lights the shaders are built for, spares included, when this many
 * should be lit. A program with more uniforms than the graphics card allows
 * does not link and draws nothing, so a home past that limit gets fewer.
 */
export function shaderLights({ spots, points }: LightCount, maxVectors: number): LightCount {
  const rounded = Math.ceil(points / STEP) * STEP
  const room = maxVectors - OTHER_VECTORS
  const wanted = vectors({ spots, points: rounded })
  if (wanted <= room) return { spots, points: rounded }
  // Half of what would link: a program that uses it all takes many seconds to build.
  const share = room / 2 / wanted
  return { spots: Math.floor(spots * share), points: Math.floor((rounded * share) / STEP) * STEP }
}

/** Marks, in `userData.nightLight`, a light of the evening, or by day the empty group that keeps its place. */
export type NightLightKind = 'spot' | 'point'

/**
 * What is marked as a light of the evening under `root`. Inside something
 * hidden (a wall that is cut away, a draft off the plan) none shines, but the
 * points there are counted as `away`: they are back as the view turns, and
 * nobody should wait for shaders while it does.
 */
export function nightLightsIn(root: THREE.Object3D) {
  const found = { spot: [] as THREE.Object3D[], point: [] as THREE.Object3D[], away: 0 }
  const visit = (o: THREE.Object3D, shown: boolean) => {
    const kind = o.userData.nightLight as NightLightKind | undefined
    if (!kind) for (const child of o.children) visit(child, shown && o.visible)
    else if (shown) found[kind].push(o)
    else if (kind === 'point') found.away++
  }
  visit(root, true)
  return found
}
