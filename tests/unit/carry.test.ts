// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { carry, carryRider, supportFrame, supportOf } from '../../src/decor/carry'
import type { DecorItem, FurnitureItem, LampItem, PlantItem } from '../../src/model/decor'
import type { Vec3 } from '../../src/model/types'

const finish = { body: '#c49c6c', metal: '#1d1d1d', fabric: '#e6e0d4' }
const desk = (at: Vec3, rotation = 0, size: Vec3 = [1.4, 0.72, 0.7]): FurnitureItem => ({
  kind: 'furniture',
  id: 'desk',
  type: 'standingDesk',
  at,
  rotation,
  size,
  finish,
  options: {},
})
const lamp = (at: Vec3, id = 'lamp'): LampItem => ({
  kind: 'lamp',
  id,
  type: 'table',
  at,
  rotation: 0,
  on: true,
  brightness: 1,
  warmth: 2700,
  color: '#eee',
})
const plant = (at: Vec3, id = 'plant'): PlantItem => ({
  kind: 'plant',
  id,
  species: 'succulent',
  pot: 'clay',
  at,
  rotation: 0,
  scale: 1,
})
const byId = (items: DecorItem[]) => Object.fromEntries(items.map((i) => [i.id, i]))

describe('what rests on what', () => {
  it('finds the piece an item stands on, and not the floor under it', () => {
    const d = desk([4, 0, 1])
    expect(supportOf(lamp([4.3, 0.72, 1.1]), [d])?.id).toBe('desk')
    expect(supportOf(plant([4.3, 0, 1.1]), [d])).toBeNull()
    expect(supportOf(lamp([5.2, 0.72, 1]), [d])).toBeNull()
  })

  it('reads wall shelves in their own frame (out from the wall)', () => {
    const shelf: FurnitureItem = {
      kind: 'furniture',
      id: 'shelf',
      type: 'floatingShelf',
      at: [3, 1.2, 0],
      rotation: 0,
      facing: 'z+',
      host: 'side-bath',
      size: [0.9, 0.035, 0.22],
      finish,
      options: {},
    }
    expect(supportOf(plant([3.2, 1.235, 0.1]), [shelf])?.id).toBe('shelf')
    expect(supportOf(plant([3.2, 1.235, -0.1]), [shelf])).toBeNull()
  })
})

describe('carrying', () => {
  it('moves riders with a piece that moves', () => {
    const prev = [desk([4, 0, 1]), lamp([4.3, 0.72, 1.1])]
    const out = byId(carry(prev, [desk([5, 0, 1.5]), prev[1]]))
    expect(out.lamp.at).toEqual([5.3, 0.72, 1.6])
  })

  it('turns riders around the piece and turns them too', () => {
    const prev = [desk([4, 0, 1]), lamp([4.5, 0.72, 1])]
    const out = byId(carry(prev, [desk([4, 0, 1], 90), prev[1]])) as Record<string, LampItem>
    // Local +x turned 90° points to plan −z.
    expect(out.lamp.at[0]).toBeCloseTo(4, 3)
    expect(out.lamp.at[2]).toBeCloseTo(0.5, 3)
    expect(out.lamp.rotation).toBe(90)
  })

  it('keeps things on top when the top changes height (the standing desk goes up)', () => {
    const prev = [desk([4, 0, 1]), lamp([4.3, 0.72, 1.1])]
    const out = byId(carry(prev, [desk([4, 0, 1], 0, [1.4, 1.1, 0.7]), prev[1]]))
    expect(out.lamp.at[1]).toBe(1.1)
  })

  it('keeps the load on a piece that gets smaller', () => {
    const prev = [desk([4, 0, 1]), lamp([4.65, 0.72, 1.3])]
    const out = byId(carry(prev, [desk([4, 0, 1], 0, [1.0, 0.72, 0.5]), prev[1]]))
    expect(out.lamp.at[0]).toBeCloseTo(4.5, 3)
    expect(out.lamp.at[2]).toBeCloseTo(1.25, 3)
  })

  it('carries a stack: a plant on a turntable on a sideboard', () => {
    const sideboard: FurnitureItem = {
      kind: 'furniture',
      id: 'sb',
      type: 'sideboard',
      at: [4, 0, 2.8],
      rotation: 180,
      size: [1.6, 0.5, 0.42],
      finish,
      options: {},
    }
    const deck: FurnitureItem = {
      kind: 'furniture',
      id: 'tt',
      type: 'turntable',
      at: [4.2, 0.5, 2.8],
      rotation: 180,
      size: [0.45, 0.157, 0.352],
      finish,
      options: {},
    }
    const p = plant([4.25, 0.657, 2.8])
    const out = byId(carry([sideboard, deck, p], [{ ...sideboard, at: [5, 0, 2.8] }, deck, p]))
    expect(out.tt.at).toEqual([5.2, 0.5, 2.8])
    expect(out.plant.at).toEqual([5.25, 0.657, 2.8])
  })

  it('leaves alone what moved on its own, and pieces with nothing on them', () => {
    const prev = [desk([4, 0, 1]), lamp([4.3, 0.72, 1.1])]
    const next = [desk([5, 0, 1]), lamp([2, 0, 2])]
    expect(carry(prev, next)).toBe(next)
    const alone = [desk([4, 0, 1])]
    const moved = [desk([5, 0, 1])]
    expect(carry(alone, moved)).toBe(moved)
  })
})

/**
 * The rule spelled out: pair every item with its support, then go up the stacks.
 * carry() only pairs up what the change can reach; it has to come to the same thing.
 */
function carryAll(prev: DecorItem[], next: DecorItem[], changedIds: string[]): DecorItem[] {
  const before = byId(prev)
  const out = byId(next)
  const supports = prev.map((i) => [i.id, supportOf(i, prev)?.id] as const)
  const done = new Set(changedIds)
  const queue = next.map((i) => i.id).filter((id) => done.has(id) && supportFrame(before[id]))
  for (let id = queue.shift(); id; id = queue.shift())
    for (const [rider, support] of supports) {
      if (support !== id || done.has(rider) || !out[rider]) continue
      out[rider] = carryRider(before[rider], before[id], out[id])
      done.add(rider)
      if (supportFrame(before[rider])) queue.push(rider)
    }
  return next.map((i) => out[i.id])
}

describe('carrying only what the change can reach', () => {
  // A small seeded generator (mulberry32), so a failure repeats.
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  /** Crowded on purpose: overlapping pieces, trays on desks, shelves over sideboards, things on all of them. */
  function layout(rnd: () => number): DecorItem[] {
    const items: DecorItem[] = []
    const count = 4 + Math.floor(rnd() * 24)
    for (let k = 0; k < count; k++) {
      const under = items[Math.floor(rnd() * items.length)]
      const f = under && rnd() < 0.6 ? supportFrame(under) : null
      const at: Vec3 = f ? [f.x + rnd() * 0.4 - 0.2, f.top, f.z + rnd() * 0.3 - 0.15] : [rnd() * 4, 0, rnd() * 3]
      const kind = rnd()
      if (kind < 0.25) items.push(lamp(at, `i${k}`))
      else if (kind < 0.4) items.push(plant(at, `i${k}`))
      else if (kind < 0.5)
        items.push({
          ...desk([rnd() * 4, 0.6 + rnd(), 0], 0, [0.9, 0.035, 0.22]),
          id: `i${k}`,
          type: 'floatingShelf',
          facing: 'z+',
          host: 'side-bath',
        })
      else
        items.push({
          ...desk(at, Math.floor(rnd() * 24) * 15, [0.2 + rnd() * 1.2, 0.05 + rnd() * 0.8, 0.2 + rnd() * 0.6]),
          id: `i${k}`,
        })
    }
    return items
  }

  /** Moves, turns, resizes or deletes a few pieces, or all of them. */
  function edit(rnd: () => number, prev: DecorItem[]) {
    const share = rnd() < 0.1 ? 1 : 0.02 + rnd() * 0.3
    const changed: string[] = []
    const next = prev.flatMap((i): DecorItem[] => {
      if (rnd() > share) return [i]
      const how = rnd()
      if (how < 0.1) return []
      changed.push(i.id)
      if (how < 0.3 && 'rotation' in i) return [{ ...i, rotation: (i.rotation + 90) % 360 } as DecorItem]
      if (how < 0.5 && i.kind === 'furniture')
        return [{ ...i, size: [i.size[0] * 0.7, i.size[1] + 0.2, i.size[2] * 0.8] }]
      return [{ ...i, at: [i.at[0] + 0.1 + rnd(), i.at[1], i.at[2] + rnd()] } as DecorItem]
    })
    return { next, changed }
  }

  it('comes to the same as pairing up every item, on random layouts', () => {
    let carried = 0
    for (let seed = 1; seed <= 2000; seed++) {
      const rnd = random(seed)
      const prev = layout(rnd)
      const { next, changed } = edit(rnd, prev)
      const out = carry(prev, next)
      expect(out, `seed ${seed}`).toEqual(carryAll(prev, next, changed))
      if (out !== next) carried++
    }
    // Enough of them had something to carry for this to mean anything.
    expect(carried).toBeGreaterThan(500)
  })

  it('keeps every item it did not carry the same object, so only what moved draws again', () => {
    const [d, onDesk, other] = [desk([4, 0, 1]), lamp([4.3, 0.72, 1.1]), plant([1, 0, 1])]
    const next = [desk([5, 0, 1]), onDesk, other]
    const out = carry([d, onDesk, other], next)
    expect(out[0]).toBe(next[0])
    expect(out[1]).not.toBe(onDesk)
    expect(out[2]).toBe(other)
  })
})
