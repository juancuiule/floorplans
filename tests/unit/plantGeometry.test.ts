// @vitest-environment node
import { createHash } from 'node:crypto'
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { PLANTS, POTS } from '../../src/decor/catalog'
import type { PlantSpecies, PotStyle } from '../../src/model/decor'
import { buildPlant, POT_SIZES, seeded, type PlantModel } from '../../src/scene/decor/plantGeometry'
import { PLANT_SHAPES } from './plantShapes'

const SPECIES = Object.keys(PLANTS) as PlantSpecies[]
const TRAILING = new Set<PlantSpecies>(['pothos', 'burro', 'collection', 'windowBox'])
const POT_STYLES = POTS.map((p) => p.id) as PotStyle[]

const vertexCount = (m: PlantModel) => m.parts.reduce((n, p) => n + p.geometry.getAttribute('position').count, 0)
const positions = (m: PlantModel) =>
  m.parts.map((p) => `${p.mat}:${Array.from(p.geometry.getAttribute('position').array as Float32Array).join(',')}`)

/** Vertices per material in draw order, then weighted sums of the positions, normals and uvs, then the bounds. */
function shape(m: PlantModel): [string, number[]] {
  const box = new THREE.Box3()
  for (const p of m.parts) {
    p.geometry.computeBoundingBox()
    box.union(p.geometry.boundingBox!)
  }
  // The weights make a sum change when vertices move or trade places.
  const sums = ['position', 'normal', 'uv'].map((name) => {
    let sum = 0
    let i = 0
    for (const p of m.parts) for (const x of p.geometry.getAttribute(name).array) sum += x * ((i++ % 7) + 1)
    return sum
  })
  return [
    m.parts.map((p) => `${p.mat} ${p.geometry.getAttribute('position').count}`).join(', '),
    [...sums, ...box.min.toArray(), ...box.max.toArray()],
  ]
}

/** How many geometries three has created so far, counting the one made to find out. */
const geometriesSoFar = () => new THREE.BufferGeometry().id

function expectSane(m: PlantModel) {
  expect(m.parts.length).toBeGreaterThan(0)
  expect(m.height).toBeGreaterThan(0)
  expect(m.height).toBeLessThan(3)
  const mats = m.parts.map((p) => p.mat)
  // One merged geometry per material.
  expect(new Set(mats).size).toBe(mats.length)
  for (const p of m.parts) {
    const pos = p.geometry.getAttribute('position')
    expect(pos, p.mat).toBeDefined()
    expect(pos.count, p.mat).toBeGreaterThan(0)
    expect(p.geometry.getAttribute('normal'), p.mat).toBeDefined()
    const arr = pos.array as Float32Array
    for (let i = 0; i < arr.length; i++)
      if (!Number.isFinite(arr[i])) throw new Error(`${p.mat}: non-finite position at ${i}`)
  }
  const box = new THREE.Box3()
  for (const p of m.parts) {
    p.geometry.computeBoundingBox()
    box.union(p.geometry.boundingBox!)
  }
  return box
}

describe('seeded', () => {
  it('is deterministic per seed and spread over [0, 1)', () => {
    const a = seeded('abc')
    const b = seeded('abc')
    const xs = Array.from({ length: 1000 }, () => a())
    expect(Array.from({ length: 1000 }, () => b())).toEqual(xs)
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0)
    expect(Math.max(...xs)).toBeLessThan(1)
    const mean = xs.reduce((s, x) => s + x, 0) / xs.length
    expect(mean).toBeGreaterThan(0.4)
    expect(mean).toBeLessThan(0.6)
    expect(seeded('abd')()).not.toBe(seeded('abc')())
  })
})

describe('buildPlant', () => {
  it('has a pot size for every species', () => {
    for (const sp of SPECIES) expect(POT_SIZES[sp], sp).toBeDefined()
  })

  it.each(SPECIES)('builds %s in its default pot', (sp) => {
    const box = expectSane(buildPlant(sp, PLANTS[sp].pot, 'seed-1'))
    // The plant is roughly centered on its origin.
    expect(Math.abs((box.min.x + box.max.x) / 2)).toBeLessThan(sp === 'collection' ? 0.6 : 0.5)
    // Trailing species (pothos, burro, the window box and the burro in a collection) hang below.
    if (!TRAILING.has(sp)) expect(box.min.y).toBeGreaterThan(-0.05)
  })

  it.each(SPECIES)('builds %s in every pot style', (sp) => {
    for (const pot of POT_STYLES) expect(() => expectSane(buildPlant(sp, pot, 'x')), `${sp}/${pot}`).not.toThrow()
  })

  it.each(SPECIES)('%s is deterministic for a seed', (sp) => {
    const a = buildPlant(sp, PLANTS[sp].pot, 'same')
    const b = buildPlant(sp, PLANTS[sp].pot, 'same')
    expect(positions(b)).toEqual(positions(a))
    expect(b.height).toBe(a.height)
  })

  it('varies with the seed', () => {
    // Species with random leaf layouts.
    for (const sp of ['monstera', 'fern', 'olive', 'collection'] as const) {
      expect(positions(buildPlant(sp, PLANTS[sp].pot, 'one')), sp).not.toEqual(
        positions(buildPlant(sp, PLANTS[sp].pot, 'two')),
      )
    }
  })

  it('a collection fills its strip with the requested number of pots', () => {
    const few = buildPlant('collection', 'clay', 's', { count: 3, spread: 0.4 })
    const many = buildPlant('collection', 'clay', 's', { count: 12, spread: 1.2 })
    expectSane(few)
    const box = expectSane(many)
    expect(vertexCount(many)).toBeGreaterThan(vertexCount(few))
    const width = box.max.x - box.min.x
    expect(width).toBeGreaterThan(0.6)
    expect(width).toBeLessThan(1.2 + 0.3)
    // Small clay pots only.
    expect(box.max.y).toBeLessThan(0.6)
  })

  it('a collection survives edge-case counts', () => {
    for (const count of [1, 2, 30])
      expect(
        () => expectSane(buildPlant('collection', 'clay', 's', { count, spread: 0.9 })),
        String(count),
      ).not.toThrow()
  })

  it('a window box is a box planter with trailing plants', () => {
    const m = buildPlant('windowBox', 'terracotta', 'w')
    const box = expectSane(m)
    expect(m.parts.map((p) => p.mat)).toContain('pot')
    // It is a long planter, wider than deep.
    expect(box.max.x - box.min.x).toBeGreaterThan(box.max.z - box.min.z)
  })

  it('covers every species with recorded shapes', () => {
    expect(new Set(PLANT_SHAPES.map(([sp]) => sp))).toEqual(new Set(SPECIES))
  })

  // A plant is known by its seed: saved layouts must keep showing the same one.
  it.each(PLANT_SHAPES)('%s in %s, seed %s %o keeps its shape', (sp, pot, seed, opts, parts, numbers) => {
    const [gotParts, got] = shape(buildPlant(sp, pot, seed, opts))
    expect(gotParts).toBe(parts)
    expect(got).toHaveLength(numbers.length)
    // Tolerates rounding, not a leaf out of place.
    got.forEach((x, i) => expect(x, `number ${i}`).toBeCloseTo(numbers[i], 2))
  })

  it('creates a few geometries per strand of beads, not one per bead', () => {
    const created = (sp: PlantSpecies, opts?: { count: number; spread: number }) => {
      const before = geometriesSoFar()
      buildPlant(sp, 'clay', 'count', opts)
      return geometriesSoFar() - before - 1
    }
    expect(created('burro')).toBeLessThan(40)
    expect(created('windowBox')).toBeLessThan(600)
    expect(created('collection', { count: 29, spread: 1.2 })).toBeLessThan(2000)
  })

  describe('a collection built from an earlier model of it', () => {
    const build = (count: number, last?: PlantModel, seed = 's', spread = 0.9) =>
      buildPlant('collection', 'clay', seed, { count, spread }, last)
    // A digest of the bytes: comparing arrays this long element by element takes minutes.
    const arrays = (m: PlantModel) =>
      m.parts.map((p) => {
        const hash = createHash('sha1')
        for (const n of ['position', 'normal', 'uv']) hash.update(p.geometry.getAttribute(n).array as Float32Array)
        return `${p.mat} ${hash.digest('hex')}`
      })

    it('is the same as one built from scratch, wherever the slider came from', () => {
      const fresh = Array.from({ length: 31 }, (_, count) => (count ? build(count) : undefined))
      let m = build(10)
      // One pot at a time over the whole slider, then jumps.
      const counts = [...Array.from({ length: 20 }, (_, i) => 11 + i), ...Array.from({ length: 29 }, (_, i) => 29 - i)]
      for (const count of [...counts.filter((c) => c > 0), 30, 2, 17, 17, 5, 29]) {
        m = build(count, m)
        expect(arrays(m), String(count)).toEqual(arrays(fresh[count]!))
      }
    })

    it('leaves the earlier model as it was, and holds no more than its own pots', () => {
      const ten = build(10)
      const before = arrays(ten)
      const three = build(3, ten)
      expect(arrays(ten)).toEqual(before)
      for (const p of three.parts) {
        const { array, count } = p.geometry.getAttribute('position')
        expect(array.buffer.byteLength).toBe(count * 3 * 4)
      }
    })

    it('starts over for another seed or strip width', () => {
      const m = build(10)
      expect(arrays(build(12, m, 'other'))).toEqual(arrays(build(12, undefined, 'other')))
      expect(arrays(build(12, m, 's', 1.4))).toEqual(arrays(build(12, undefined, 's', 1.4)))
    })

    it('creates geometries for the new pots only', () => {
      const m = build(29)
      const created = (count: number) => {
        const before = geometriesSoFar()
        build(count, m)
        return geometriesSoFar() - before - 1
      }
      expect(created(28)).toBeLessThan(30)
      expect(created(30)).toBeLessThan(150)
    })
  })

  it('a clay pot comes with a saucer', () => {
    expect(buildPlant('succulent', 'clay', 's').parts.map((p) => p.mat)).toContain('saucer')
    expect(buildPlant('succulent', 'ceramic', 's').parts.map((p) => p.mat)).not.toContain('saucer')
  })
})
