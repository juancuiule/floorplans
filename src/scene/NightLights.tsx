import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useDecor } from '../decor/store'
import { useView } from '../store'
import { nightLightsIn, quickToBuild, shaderLights, STEP } from './lightCount'
import { shadersAhead } from './shadersAhead'

/** Lights the `count` nearest the camera; for any home a graphics card can take, that is all of them. */
function light(lights: THREE.Light[], count: number, camera: THREE.Camera) {
  if (count > 0 && count < lights.length) {
    const distance = new Map(
      lights.map((l) => [l, l.getWorldPosition(new THREE.Vector3()).distanceTo(camera.position)]),
    )
    lights.sort((a, b) => distance.get(a)! - distance.get(b)!)
  }
  lights.forEach((l, i) => (l.visible = i < count))
}

/**
 * Lights the downlights and lamps in the evening, and only then. They mount
 * unlit (`visible={false}`, which three.js skips at no cost) and are switched
 * here, just before each frame, so their count can be kept steady: spare black
 * lights round it up, and the shaders for the next count (by day, the
 * evening's) are built while the scene is idle.
 */
export function NightLights() {
  // Read by React like <Lights> does, so the sun's shadow and these lights change in the same frame.
  const evening = useView((s) => s.lighting === 'evening')
  const spares = useRef<THREE.Group>(null)
  const ahead = useMemo(() => shadersAhead(), [])
  useEffect(() => () => ahead.dispose(), [ahead])

  // After everything has moved or hidden itself (priority 0), before the composer draws (1).
  useFrame(({ gl, scene, camera }) => {
    const { spots, points } = nightLightsIn(scene, spares.current)
    const max = gl.capabilities.maxFragmentUniforms
    const count = shaderLights({ spots: spots.length, points: points.length }, max)
    light(spots, evening ? count.spots : 0, camera)
    light(points, evening ? count.points : 0, camera)
    spares.current!.children.forEach((s, i) => (s.visible = evening && i < count.points - points.length))
    ahead.afterFrame(() => {
      if (!useDecor.getState().loaded) return null
      const lamps = points.length + (evening ? STEP : 0)
      const lights = shaderLights({ spots: spots.length, points: lamps }, max)
      return quickToBuild(lights) ? { gl, scene, camera, lights } : null
    })
  }, 0.5)

  return (
    <group ref={spares}>
      {Array.from({ length: STEP }, (_, i) => (
        // Black, and far from any surface.
        <pointLight key={i} visible={false} position={[0, -1000, 0]} intensity={0} />
      ))}
    </group>
  )
}
