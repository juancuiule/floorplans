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

/**
 * Lights the downlights and lamps of the evening. They mount unlit
 * (`visible={false}`, which three.js skips) and are switched on here, just
 * before each frame, so their count can be kept steady: spare black lights
 * round it up, and the shaders for the next count (by day, the evening's) are
 * built while the scene is idle.
 */
export function NightLights() {
  // Read by React like <Lights> does, so the sun's shadow and these lights change in the same frame.
  const evening = useView((s) => s.lighting === 'evening')
  const spares = useRef<THREE.Group>(null)
  const ahead = useMemo(() => shadersAhead(), [])
  useEffect(() => () => ahead.dispose(), [ahead])

  // After everything has moved or hidden itself (priority 0), before the composer draws (1).
  useFrame(({ gl, scene, camera, internal }) => {
    const max = gl.capabilities.maxFragmentUniforms
    if (evening) {
      const { spot, point } = nightLightsIn(scene)
      const count = shaderLights({ spots: spot.length, points: point.length }, max)
      for (const l of [...spot, ...point]) l.visible = false
      for (const l of nearest(spot, count.spots, camera)) l.visible = true
      for (const l of nearest(point, count.points, camera)) l.visible = true
      spares.current!.children.forEach((s, i) => (s.visible = i < count.points - point.length))
    }
    ahead.afterFrame(() => {
      // Without a GPU a frame takes longer than the wait: the next one may be due already.
      if (internal.frames > 0 || !useDecor.getState().loaded) return null
      const { spot, point } = nightLightsIn(scene)
      const lamps = point.length + (evening ? STEP : 0)
      const lights = shaderLights({ spots: spot.length, points: lamps }, max)
      return quickToBuild(lights) ? { gl, scene, camera, lights } : null
    })
  }, 0.5)

  return (
    <group ref={spares}>
      {evening &&
        Array.from({ length: STEP }, (_, i) => (
          // Black, and far from any surface.
          <pointLight key={i} visible={false} position={[0, -1000, 0]} intensity={0} />
        ))}
    </group>
  )
}
