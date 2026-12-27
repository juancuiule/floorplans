import { invalidate } from '@react-three/fiber'

let asked = false

/**
 * Asks for one frame for a small change nothing follows, such as a clock's
 * hands. While everything else is still it is drawn as the full picture, never
 * the soft one first (MovingPicture.tsx).
 */
export function loneFrame() {
  asked = true
  invalidate()
}

/** Whether this frame was asked for that way; forgets it. */
export function takeLoneFrame() {
  const taken = asked
  asked = false
  return taken
}
