/** A wall's opacity on its way to `target`. */
export interface Fade {
  value: number
  target: number
  /** When this fade started (seconds), or null at rest. */
  since: number | null
}

const SPEED = 9
/** Longest step in one frame: after an idle spell (on-demand rendering), or a hiccup, dt can be seconds. */
const MAX_DT = 1 / 30
/**
 * Seconds a fade may last. At 30 frames per second it takes 0.7; at one frame
 * per second the capped steps would drag it out to 20, so it ends here instead.
 */
const MAX_DURATION = 1.5

export const makeFade = (value: number): Fade => ({ value, target: value, since: null })

/** One frame of a fade toward `target`. True while it needs more frames. */
export function stepFade(f: Fade, target: number, now: number, dt: number): boolean {
  if (target !== f.target) {
    f.target = target
    f.since = now
  }
  if (f.since === null) return false
  f.value += (target - f.value) * (1 - Math.exp(-SPEED * Math.min(dt, MAX_DT)))
  if (Math.abs(target - f.value) > 0.002 && now - f.since < MAX_DURATION) return true
  f.value = target
  f.since = null
  return false
}
