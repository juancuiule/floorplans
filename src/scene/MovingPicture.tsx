import { useFrame, useThree } from '@react-three/fiber'
import type { EffectComposer, Pass, ToneMappingMode } from 'postprocessing'
import { useEffect, useMemo, useRef, type RefObject } from 'react'
import { takeLoneFrame } from './loneFrame'
import { SoftPicture } from './softPicture'
import { isSoftwareRenderer, rendererName } from './softwareRenderer'

declare global {
  interface Window {
    /** True while the canvas shows the soft picture; the full one follows (scripts wait for it). */
    __soft?: boolean
  }
}

/** The full picture follows the last soft one after this long (ms). */
const REST = 200

/**
 * Without a graphics card a full frame takes about a second: draws the soft
 * picture while things move and the full one once they stop. With one, does
 * nothing.
 */
export function MovingPicture(props: { composer: RefObject<EffectComposer | null>; toneMapping: ToneMappingMode }) {
  const gl = useThree((s) => s.gl)
  const software = useMemo(() => isSoftwareRenderer(rendererName(gl.getContext())), [gl])
  return software ? <SoftWhileMoving {...props} /> : null
}

function SoftWhileMoving({
  composer,
  toneMapping,
}: {
  composer: RefObject<EffectComposer | null>
  toneMapping: ToneMappingMode
}) {
  const get = useThree((s) => s.get)
  const invalidate = useThree((s) => s.invalidate)
  const soft = useRef<SoftPicture>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  /** Everything is still: the next frame is the full picture. */
  const rested = useRef(false)
  /** The composer's passes, while they sit out a soft frame. */
  const skipped = useRef<Pass[]>([])

  useEffect(
    () => () => {
      clearTimeout(timer.current)
      soft.current?.dispose()
      soft.current = null
      window.__soft = false
    },
    [],
  )

  // Just before the composer (priority 1): draw in its place, or let it draw.
  useFrame(({ gl, scene, camera }) => {
    const passes = composer.current?.passes ?? []
    const lone = takeLoneFrame() && !window.__soft
    window.__soft = !rested.current && !lone && passes.length > 1
    rested.current = false
    clearTimeout(timer.current)
    if (!window.__soft) return
    soft.current ??= new SoftPicture(gl, camera, toneMapping)
    soft.current.render(gl, scene, camera)
    skipped.current = passes.filter((p) => p.enabled)
    for (const p of skipped.current) p.enabled = false
  }, 0.5)

  // Just after it.
  useFrame(() => {
    for (const p of skipped.current) p.enabled = true
    skipped.current = []
    if (!window.__soft) return
    const rest = () => {
      // Something still moves.
      if (get().internal.frames > 0) {
        timer.current = setTimeout(rest, REST)
        return
      }
      rested.current = true
      invalidate()
    }
    timer.current = setTimeout(rest, REST)
  }, 1.5)

  return null
}
