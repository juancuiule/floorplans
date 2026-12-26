// What the scene is still waiting for. It opens before its images are in, and
// each one asks for its own frame when it arrives (docs/adr/0006); this counts
// them, so window.__ready() can tell a finished picture from an early one.

import { invalidate } from '@react-three/fiber'

let loading = 0

/** Something the picture needs started loading. Call the result once it is in, or will never be: it draws a frame. */
export function startLoading(): () => void {
  loading++
  let waiting = true
  return () => {
    if (!waiting) return
    waiting = false
    loading--
    invalidate()
  }
}

export const isLoading = () => loading > 0
