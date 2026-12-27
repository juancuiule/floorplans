import { useFrame, useThree } from '@react-three/fiber'
import type { EffectComposer, Pass, ToneMappingMode } from 'postprocessing'
import { useEffect, useRef, type RefObject } from 'react'
import type * as THREE from 'three'
import { useDecor } from '../decor/store'
import { DeviceSpeed, TIMED_APART } from './deviceSpeed'
import { SoftPicture } from './softPicture'

declare global {
  interface Window {
    /** True while the canvas shows the soft picture; the full one follows (scripts wait for it). */
    __soft?: boolean
  }
}

/** The full picture follows the last soft one after this long (ms). */
const REST = 200

/** Changes when the renderer compiles a shader or uploads an image or geometry. */
const uploads = ({ info }: THREE.WebGLRenderer) =>
  `${info.programs?.length} ${info.memory.textures} ${info.memory.geometries}`

/** Waits until the GPU has drawn what it was given; how long that took, in ms. */
function finish(gl: THREE.WebGLRenderer) {
  const context = gl.getContext()
  gl.setRenderTarget(null)
  const start = performance.now()
  context.readPixels(0, 0, 1, 1, context.RGBA, context.UNSIGNED_BYTE, new Uint8Array(4))
  return performance.now() - start
}

/**
 * On a device that needs too long for a full frame (no graphics card, or a very
 * weak one), draws the soft picture while things move and the full one once
 * they stop. Any other device shows itself with the first frame timed, one it was
 * drawing anyway, and that is all it does there.
 */
export function MovingPicture({
  composer,
  toneMapping,
}: {
  composer: RefObject<EffectComposer | null>
  toneMapping: ToneMappingMode
}) {
  const get = useThree((s) => s.get)
  const invalidate = useThree((s) => s.invalidate)
  const speed = useRef(new DeviceSpeed())
  const soft = useRef<SoftPicture>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  /** Everything is still: the next frame is the full picture. */
  const rested = useRef(false)
  /** This frame gets timed. */
  const timing = useRef(false)
  const timedAt = useRef(-Infinity)
  const uploaded = useRef('')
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
    window.__soft = speed.current.isSlow() && !rested.current && passes.length > 1
    rested.current = false
    const now = performance.now()
    timing.current =
      !window.__soft &&
      !speed.current.isFast() &&
      passes.length > 1 &&
      useDecor.getState().loaded &&
      now - timedAt.current >= TIMED_APART
    if (window.__soft) {
      soft.current ??= new SoftPicture(gl, camera, toneMapping)
      soft.current.render(gl, scene, camera)
      skipped.current = passes.filter((p) => p.enabled)
      for (const p of skipped.current) p.enabled = false
    } else if (timing.current) {
      timedAt.current = now
      finish(gl) // earlier frames are not this one's time
      uploaded.current = uploads(gl)
    }
  }, 0.5)

  // Just after it.
  useFrame(({ gl }) => {
    for (const p of skipped.current) p.enabled = true
    skipped.current = []
    if (speed.current.isFast()) return
    // A frame that compiled shaders or uploaded something says nothing about the ones to come.
    if (timing.current && uploads(gl) === uploaded.current) {
      const ms = finish(gl)
      if (!gl.getContext().isContextLost()) speed.current.timed(ms)
    }
    clearTimeout(timer.current)
    if (speed.current.isFast()) {
      soft.current?.dispose()
      soft.current = null
    } else if (window.__soft) {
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
    } else if (speed.current.isSuspect()) timer.current = setTimeout(() => invalidate(), TIMED_APART)
  }, 1.5)

  return null
}
