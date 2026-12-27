// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const KINDS = 'point|spot|rectArea|directional|hemisphere|ambient'
const LIGHT = new RegExp(`(?:(?<!\\w)<|\\bnew )(?:THREE\\.)?((?:${KINDS})Light)\\b`, 'gi')

// A light that comes and goes changes the number built into every lit shader,
// and the page stands still while they are all built again. A lamp mounts
// <LampLight> (src/scene/NightLight.tsx) instead, which <NightLights> lights
// without that wait. Add a file here only if its lights do the same, or never
// come and go.
const ALLOWED = {
  'scene/NightLight.tsx': ['pointLight'],
  'scene/NightLights.tsx': ['PointLight'],
  'scene/Scene.tsx': ['hemisphereLight', 'ambientLight', 'directionalLight', 'spotLight'],
  'scene/shadersAhead.ts': ['HemisphereLight', 'AmbientLight', 'DirectionalLight', 'SpotLight', 'PointLight'],
}

const lightsIn = (code: string) => [...code.matchAll(LIGHT)].map((m) => m[1])

it('mounts no three.js light outside the files that keep their number steady (use <LampLight>)', () => {
  const src = join(import.meta.dirname, '../../src')
  const found = Object.fromEntries(
    readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx?$/.test(f))
      .map((f) => [f.replaceAll('\\', '/'), lightsIn(readFileSync(join(src, f), 'utf8'))])
      .filter(([, lights]) => lights.length),
  )
  expect(found).toEqual(ALLOWED)
})

it('knows a light when it sees one', () => {
  expect(lightsIn('<pointLight intensity={1} /> <LampLight /> <Downlight />')).toEqual(['pointLight'])
  expect(lightsIn('useRef<THREE.PointLight>(null)')).toEqual([])
  expect(lightsIn('new THREE.SpotLight(); new RectAreaLight()')).toEqual(['SpotLight', 'RectAreaLight'])
})
