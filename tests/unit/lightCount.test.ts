import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { nightLightsIn, quickToBuild, shaderLights, STEP } from '../../src/scene/lightCount'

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
