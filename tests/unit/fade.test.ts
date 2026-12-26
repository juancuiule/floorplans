import { describe, expect, it } from 'vitest'
import { makeFade, stepFade } from '../../src/scene/fade'

/** Fades a wall away with a frame every `dt` seconds; the opacity after each one. */
function run(dt: number, first = dt) {
  const f = makeFade(1)
  const values: number[] = []
  let now = 100
  let more = stepFade(f, 0, now, first)
  values.push(f.value)
  while (more) {
    now += dt
    more = stepFade(f, 0, now, dt)
    values.push(f.value)
  }
  return values
}

describe('stepFade', () => {
  it('is smooth and over in about 0.7 s at 60 frames per second', () => {
    const v = run(1 / 60)
    expect(v.length).toBeGreaterThan(35)
    expect(v.length).toBeLessThan(50)
    expect(v[0]).toBeCloseTo(Math.exp(-9 / 60))
    expect(Math.max(...v.slice(1).map((x, i) => v[i] - x))).toBeLessThan(0.15)
    expect(v.at(-1)).toBe(0)
  })

  it('does not jump when the first frame comes after an idle spell', () => {
    expect(run(1 / 60, 30)[0]).toBeGreaterThan(0.7)
  })

  it('takes three frames, not twenty, at one frame per second', () => {
    expect(run(1)).toHaveLength(3)
    expect(run(2.6)).toHaveLength(2)
  })

  it('starts over when the target changes on the way, and rests at it', () => {
    const f = makeFade(1)
    stepFade(f, 0, 0, 0.016)
    expect(stepFade(f, 1, 1.4, 0.016)).toBe(true)
    expect(stepFade(f, 1, 2, 0.016)).toBe(true)
    expect(stepFade(f, 1, 3, 0.016)).toBe(false)
    expect(f.value).toBe(1)
    expect(stepFade(f, 1, 9, 5)).toBe(false)
  })
})
