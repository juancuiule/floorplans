import { describe, expect, it } from 'vitest'
import { DeviceSpeed, LONG_FRAME, LONG_FRAMES } from '../../src/scene/deviceSpeed'

const LONG = LONG_FRAME + 1

function judged(...frames: number[]) {
  const speed = new DeviceSpeed()
  for (const ms of frames) speed.timed(ms)
  if (speed.isSuspect()) return 'suspect'
  return speed.isSlow() ? 'slow' : speed.isFast() ? 'fast' : 'unknown'
}

describe('DeviceSpeed', () => {
  it('knows nothing before a frame is timed', () => expect(judged()).toBe('unknown'))

  it('takes one short frame as proof of a fast device', () => {
    expect(judged(2)).toBe('fast')
    expect(judged(LONG_FRAME)).toBe('fast')
  })

  it('needs several long frames for a slow one', () => {
    const long = Array.from({ length: LONG_FRAMES }, () => LONG)
    expect(judged(...long.slice(1))).toBe('suspect')
    expect(judged(...long)).toBe('slow')
  })

  it('forgives a busy moment: a short frame after long ones is fast', () => {
    expect(judged(900, 900, 2)).toBe('fast')
  })

  it('never calls a fast device slow later', () => {
    expect(judged(2, 900, 900, 900, 900)).toBe('fast')
  })

  it('takes "slow" back when a full frame proves quick', () => {
    expect(judged(900, 900, 900, 2)).toBe('fast')
  })
})
