import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useDecor } from '../decor/store'
import { useView } from '../store'
import { nightLightsIn, quickToBuild, shaderLights, STEP } from './lightCount'
import { shadersAhead } from './shadersAhead'

/** The `count` of them nearest the camera; for any home a graphics card can take, that is all. */
function nearest(lights: THREE.Object3D[], count: number, camera: THREE.Camera): THREE.Object3D[] {
  if (count >= lights.length) return lights
  const distance = new Map(lights.map((l) => [l, l.getWorldPosition(new THREE.Vector3()).distanceTo(camera.position)]))
  return lights.sort((a, b) => distance.get(a)! - distance.get(b)!).slice(0, count)
}

/** Black, and far from any surface. */
function spareLight() {
  const light = new THREE.PointLight(0, 0)
  light.position.set(0, -1000, 0)
  return light
}

/**
 * Lights the downlights and lamps of the evening. They mount unlit
 * (`visible={false}`, which three.js skips) and are switched on here, just
 * before each frame, so their count can be kept steady: spare black lights
 * round it up and stand in for those on a wall that is cut away, and the
 * shaders for the next count (by day, the evening's) are built while the scene
 * is idle.
 */
export function NightLights() {
  // Read by React like <Lights> does, so the sun's shadow and these lights change in the same frame.
  const evening = useView((s) => s.lighting === 'evening')
  const spares = useRef<THREE.Group>(null)
  const ahead = useMemo(() => shadersAhead(), [])
  useEffect(() => ahead.start(), [ahead])

  // After everything has moved or hidden itself (priority 0), before the composer draws (1).
  useFrame(({ gl, scene, camera, internal }) => {
    const max = gl.capabilities.maxFragmentUniforms
    if (evening) {
      const { spot, point, away } = nightLightsIn(scene)
      const count = shaderLights({ spots: spot.length, points: point.length + away }, max)
      for (const l of [...spot, ...point]) l.visible = false
      for (const l of nearest(spot, count.spots, camera)) l.visible = true
      for (const l of nearest(point, count.points, camera)) l.visible = true
      const { children } = spares.current!
      const missing = count.points - point.length
      while (children.length < missing) spares.current!.add(spareLight())
      children.forEach((s, i) => (s.visible = i < missing))
    }
    ahead.afterFrame(() => {
      // Without a GPU a frame takes longer than the wait: the next one may be due already.
      if (internal.frames > 0 || !useDecor.getState().loaded) return null
      const { spot, point, away } = nightLightsIn(scene)
      const lamps = point.length + away + (evening ? STEP : 0)
      const lights = shaderLights({ spots: spot.length, points: lamps }, max)
      return quickToBuild(lights) ? { gl, scene, camera, lights } : null
    })
  }, 0.5)

  return evening ? <group ref={spares} /> : null
}
