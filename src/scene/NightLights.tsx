import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useDecor } from '../decor/store'
import { useView } from '../store'
import { nightLightsIn, quickToBuild, shaderLights, STEP } from './lightCount'
import { shadersAhead } from './shadersAhead'

/** The `count` of them nearest the camera; for any home a graphics card can take, that is all. */
function nearest(lights: THREE.Light[], count: number, camera: THREE.Camera): THREE.Light[] {
  if (count >= lights.length) return lights
  const distance = new Map(lights.map((l) => [l, l.getWorldPosition(new THREE.Vector3()).distanceTo(camera.position)]))
  return lights.sort((a, b) => distance.get(a)! - distance.get(b)!).slice(0, count)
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
  const lit = useRef<THREE.Object3D[]>([])
  const ahead = useMemo(() => shadersAhead(), [])
  useEffect(() => () => ahead.dispose(), [ahead])

  // After everything has moved or hidden itself (priority 0), before the composer draws (1).
  useFrame(({ gl, scene, camera }) => {
    const max = gl.capabilities.maxFragmentUniforms
    // By day this is all there is to do: looking for the lights on every frame adds up in a big home.
    for (const l of lit.current) l.visible = false
    lit.current = []
    if (evening) {
      const { spots, points } = nightLightsIn(scene, spares.current)
      const count = shaderLights({ spots: spots.length, points: points.length }, max)
      lit.current = [
        ...nearest(spots, count.spots, camera),
        ...nearest(points, count.points, camera),
        ...spares.current!.children.slice(0, Math.max(0, count.points - points.length)),
      ]
      for (const l of lit.current) l.visible = true
    }
    ahead.afterFrame(() => {
      if (!useDecor.getState().loaded) return null
      const { spots, points } = nightLightsIn(scene, spares.current)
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
