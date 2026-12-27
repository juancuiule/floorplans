// Whether this device draws the full picture too slowly to follow a moving
// camera, judged from the time its own frames take. A wrong "slow" costs a
// fast device its sharp picture while things move, so every rule leans the
// other way: "slow" needs several long frames in a row and is taken back by one
// short one; "fast" needs a single short frame and is final.

/** How long the GPU may work on one frame (ms) before the frame counts as long. Under 10 frames a second, softness is the lesser evil. */
export const LONG_FRAME = 100
/** Long frames in a row that make a device slow: a busy moment does not last this many, TIMED_APART. */
export const LONG_FRAMES = 3
/** Shortest time between two timed frames (ms). */
export const TIMED_APART = 500

export class DeviceSpeed {
  private long = 0
  private fast = false

  /** Frames so far were long, too few to tell: worth asking for another. */
  isSuspect() {
    return !this.fast && this.long > 0 && !this.isSlow()
  }

  isSlow() {
    return !this.fast && this.long >= LONG_FRAMES
  }

  isFast() {
    return this.fast
  }

  /**
   * Counts one timed frame.
   * @param ms GPU time after the frame was handed over: CPU load is not in it.
   */
  timed(ms: number) {
    if (ms <= LONG_FRAME) this.fast = true
    else this.long++
  }
}
