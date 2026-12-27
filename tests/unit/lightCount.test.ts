import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { lightTheEvening, nightLightsIn, quickToBuild, shaderLights, STEP } from '../../src/scene/lightCount'

const CARD = 1024

describe('shaderLights', () => {
  it('stays the same while lamps come and go within a step', () => {
    const count = (points: number) => shaderLights({ spots: 5, points }, CARD)
    expect(count(1)).toEqual(count(STEP))
    expect(count(STEP + 1)).toEqual(count(2 * STEP))
    expect(count(STEP).points).toBe(STEP)
  })

  it('adds no spare lights to a home without lamps', () => {
    expect(shaderLights({ spots: 5, points: 0 }, CARD)).toEqual({ spots: 5, points: 0 })
    expect(shaderLights({ spots: 0, points: 0 }, CARD)).toEqual({ spots: 0, points: 0 })
  })

  it('leaves a home of 50 rooms with a lamp in each whole', () => {
    expect(shaderLights({ spots: 50, points: 50 }, CARD)).toEqual({ spots: 50, points: 50 })
  })

  it('stays under what the graphics card can link, keeping some of each', () => {
    const { spots, points } = shaderLights({ spots: 150, points: 116 }, CARD)
    expect(spots * 7 + points * 4).toBeLessThan(CARD)
    expect(spots).toBeGreaterThan(30)
    expect(points).toBeGreaterThan(20)
    expect(points % STEP).toBe(0)
  })
})

describe('quickToBuild', () => {
  it('covers five rooms with a few lamps in each, not 20', () => {
    expect(quickToBuild({ spots: 5, points: 14 })).toBe(true)
    expect(quickToBuild({ spots: 20, points: 16 })).toBe(false)
  })
})

describe('nightLightsIn', () => {
  it('finds lights and the groups that stand in for them by day, but not inside something hidden', () => {
    const scene = new THREE.Scene()
    const [shown, draft] = [new THREE.Group(), new THREE.Group()]
    scene.add(shown, draft, new THREE.PointLight())
    const mark = <T extends THREE.Object3D>(o: T, nightLight: string) => Object.assign(o, { userData: { nightLight } })
    const lamp = mark(new THREE.PointLight(), 'point')
    lamp.visible = false
    const downlight = mark(new THREE.Group(), 'spot')
    shown.add(lamp, downlight)
    draft.add(mark(new THREE.PointLight(), 'point'))
    draft.visible = false
    expect(nightLightsIn(scene)).toEqual({ spot: [downlight], point: [lamp], away: 1 })
  })

  it('leaves the count as it is when a wall with a light on it is cut away', () => {
    const scene = new THREE.Scene()
    const wall = new THREE.Group()
    const lamp = () => Object.assign(new THREE.Group(), { userData: { nightLight: 'point' } })
    wall.add(lamp())
    scene.add(wall, lamp(), lamp())
    const count = () => {
      const { spot, point, away } = nightLightsIn(scene)
      return shaderLights({ spots: spot.length, points: point.length + away }, CARD)
    }
    const before = count()
    wall.visible = false
    expect(nightLightsIn(scene).point).toHaveLength(2)
    expect(count()).toEqual(before)
  })
})

describe('lightTheEvening', () => {
  /** What three.js takes from each light it finds: everything visible, with the place it shines from and to. */
  const seen = (scene: THREE.Scene) => {
    const all: string[] = []
    scene.updateMatrixWorld()
    scene.traverseVisible((o) => {
      if (!(o instanceof THREE.PointLight || o instanceof THREE.SpotLight) || o.intensity === 0) return
      const { type, intensity, distance, decay, color, matrixWorld } = o
      const spot = o instanceof THREE.SpotLight ? [o.angle, o.penumbra, o.target.matrixWorld.toArray()] : []
      all.push(JSON.stringify([type, intensity, distance, decay, color.getHex(), matrixWorld.toArray(), spot]))
    })
    return all.sort()
  }

  it('lights what plain three.js lights would, whatever is hidden, in 200 random homes', () => {
    let seed = 1
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const spares = new THREE.Group()
    for (let home = 0; home < 200; home++) {
      const scene = new THREE.Scene()
      const lights: THREE.Light[] = []
      const parents: THREE.Object3D[] = [scene]
      for (let i = 0; i < 12; i++) {
        // Walls, furniture and drafts: some hidden, some inside others.
        const group = new THREE.Group()
        group.position.set(random() * 9, random() * 3, random() * 9)
        group.rotation.y = random() * 6
        group.visible = random() > 0.3
        parents[Math.floor(random() * parents.length)].add(group)
        parents.push(group)
      }
      for (let i = Math.floor(random() * 30); i > 0; i--) {
        const color = Math.floor(random() * 0xffffff)
        const light =
          random() < 0.3
            ? new THREE.SpotLight(color, 0.1 + random() * 9, random() * 7, random(), random(), 2)
            : new THREE.PointLight(color, 0.1 + random() * 9, random() * 7, 2)
        light.userData.nightLight = light instanceof THREE.SpotLight ? 'spot' : 'point'
        light.position.set(random(), random() * 3, random())
        parents[Math.floor(random() * parents.length)].add(light)
        lights.push(light)
      }
      const plain = seen(scene)
      // As <LampLight> mounts them, or as the frame before left them.
      for (const l of lights) l.visible = random() < 0.5
      scene.add(spares)
      lightTheEvening(scene, spares, new THREE.Camera(), CARD)
      expect(seen(scene)).toEqual(plain)
    }
  })
})
