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
 * Whether shaders with this many lights build quickly enough to do it unasked:
 * a home of 20 rooms does, one of 50 takes about a second for each program.
 */
export const quickToBuild = (count: LightCount) => vectors(count) <= 256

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

export interface NightLights {
  spots: THREE.SpotLight[]
  points: THREE.PointLight[]
}

/**
 * The spot and point lights under `root`, whether lit or not, except those
 * inside something hidden (a draft off the plan, a lamp on a cut-away wall).
 */
export function nightLightsIn(root: THREE.Object3D, except: THREE.Object3D | null = null): NightLights {
  const found: NightLights = { spots: [], points: [] }
  const visit = (o: THREE.Object3D) => {
    if (o === except) return
    if ((o as THREE.SpotLight).isSpotLight) found.spots.push(o as THREE.SpotLight)
    else if ((o as THREE.PointLight).isPointLight) found.points.push(o as THREE.PointLight)
    else if (o.visible) for (const child of o.children) visit(child)
  }
  visit(root)
  return found
}
