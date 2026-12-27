import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useDecor } from '../decor/store'
import { useView } from '../store'
import { lightTheEvening, nightLightsIn, quickToBuild, shaderLights, STEP } from './lightCount'
import { atTimeControls, offThePlan, shadersAhead } from './shadersAhead'

/**
 * Lights the downlights and lamps of the evening. They mount unlit
 * (`visible={false}`, which three.js skips) and are switched on here, just
 * before each frame, so their count can be kept steady: spare black lights
 * round it up and stand in for those on a wall that is cut away, and the
 * shaders for the next count (by day, the evening's) are built while the person
 * is at the controls that may ask for them.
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
    if (evening) lightTheEvening(scene, spares.current!, camera, max)
    ahead.afterFrame(
      () => {
        // Without a GPU a frame takes longer than the wait: the next one may be due already.
        if (internal.frames > 0 || !useDecor.getState().loaded) return null
        const { spot, point, away } = nightLightsIn(scene)
        const lamps = point.length + away + (evening ? STEP : 0)
        const lights = shaderLights({ spots: spot.length, points: lamps }, max)
        return quickToBuild(lights) ? { gl, scene, camera, lights } : null
      },
      evening ? offThePlan : atTimeControls,
    )
  }, 0.5)

  return evening ? <group ref={spares} /> : null
}
