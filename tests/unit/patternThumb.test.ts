import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MaterialDef } from '../../src/model/types'
import { bathTileDef, FLOORS } from '../../src/project/finishes'
import { TILE_LAYOUTS } from '../../src/model/finishes'
import { patternFor, patternSize, patternThumb } from '../../src/scene/patterns'

type Box = [x0: number, y0: number, x1: number, y1: number]
type Matrix = [number, number, number, number, number, number]
interface Shape {
  /** What shows of it: its bounding box within the clip, in canvas pixels. */
  box: Box
  look: string
}

const EVERYWHERE: Box = [-Infinity, -Infinity, Infinity, Infinity]
const overlap = (a: Box, b: Box): Box => [
  Math.max(a[0], b[0]),
  Math.max(a[1], b[1]),
  Math.min(a[2], b[2]),
  Math.min(a[3], b[3]),
]

/** A 2D context that keeps the shapes drawn on it, with where they land and how they look. */
function recorder(shapes: Shape[]) {
  let m: Matrix = [1, 0, 0, 1, 0, 0]
  let clip = EVERYWHERE
  let path: [number, number][] = []
  const stack: { m: Matrix; clip: Box }[] = []
  const at = (x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
  const corners = (x: number, y: number, w: number, h: number) => [
    at(x, y),
    at(x + w, y),
    at(x, y + h),
    at(x + w, y + h),
  ]
  const bounds = (points: [number, number][]): Box => {
    const xs = points.map((p) => p[0])
    const ys = points.map((p) => p[1])
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
  }
  const add = (kind: string, style: string, points: [number, number][]) =>
    shapes.push({ box: overlap(bounds(points), clip), look: `${kind} ${style} ${g.globalAlpha.toFixed(6)}` })
  const g = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    save: () => stack.push({ m, clip }),
    restore: () => ({ m, clip } = stack.pop()!),
    transform: (a: number, b: number, c: number, d: number, e: number, f: number) => {
      const [x, y] = at(e, f)
      m = [m[0] * a + m[2] * b, m[1] * a + m[3] * b, m[0] * c + m[2] * d, m[1] * c + m[3] * d, x, y]
    },
    scale: (x: number, y: number) => g.transform(x, 0, 0, y, 0, 0),
    translate: (x: number, y: number) => g.transform(1, 0, 0, 1, x, y),
    beginPath: () => (path = []),
    closePath: () => {},
    moveTo: (x: number, y: number) => path.push(at(x, y)),
    lineTo: (x: number, y: number) => path.push(at(x, y)),
    rect: (x: number, y: number, w: number, h: number) => path.push(...corners(x, y, w, h)),
    arc: (x: number, y: number, r: number) => path.push(...corners(x - r, y - r, 2 * r, 2 * r)),
    clip: () => (clip = overlap(clip, bounds(path))),
    fill: () => add('fill', g.fillStyle, path),
    fillRect: (x: number, y: number, w: number, h: number) => add('fillRect', g.fillStyle, corners(x, y, w, h)),
    strokeRect: (x: number, y: number, w: number, h: number) => {
      const o = g.lineWidth / 2
      add('strokeRect', g.strokeStyle, corners(x - o, y - o, w + 2 * o, h + 2 * o))
    },
  }
  return g
}

let shapes: Shape[] = []
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => recorder(shapes) as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:,')
})
afterEach(() => vi.restoreAllMocks())

const drawn = (run: () => void) => {
  shapes = []
  run()
  return shapes
}

const PX = 112
/** The patch side the finishes panel asks for: floors, then bathroom tiles. */
const finishes: [string, MaterialDef, number][] = [
  ...Object.entries(FLOORS).map(([id, f]): [string, MaterialDef, number] => [id, f.def, 0.8]),
  ...TILE_LAYOUTS.map((layout): [string, MaterialDef, number] => [
    `bath ${layout}`,
    bathTileDef({ layout, color: '#f0eeea' }),
    0.7,
  ]),
]

describe('patternThumb', () => {
  // The full texture skips nothing, so it says which shapes belong in the patch.
  it.each(finishes)('%s: draws every shape of the pattern that shows in the patch, in order', (_, def, meters) => {
    const size = patternSize(def.pattern!)
    let scale = [1, 1]
    const full = drawn(() => {
      const { image } = patternFor(def)!.texture
      scale = [image.width / size[0], image.height / size[1]]
    })
    const k = PX / meters
    const expected: Shape[] = []
    for (const dx of [0, size[0]])
      for (const dy of [0, size[1]])
        for (const { box, look } of full) {
          const x = (v: number) => (v / scale[0] + dx - size[0] * 0.13) * k
          const y = (v: number) => (v / scale[1] + dy - size[1] * 0.21) * k
          expected.push({ look, box: overlap([x(box[0]), y(box[1]), x(box[2]), y(box[3])], [0, 0, PX, PX]) })
        }
    // Shapes that only touch the patch's edge round either way.
    const visible = (list: Shape[]) =>
      list
        .filter(({ box }) => box[2] - box[0] > 1e-6 && box[3] - box[1] > 1e-6)
        .map(({ box, look }) => `${look} ${box.map((v) => (Math.round(v * 1e4) / 1e4 + 0).toFixed(3)).join(' ')}`)

    const thumb = drawn(() => patternThumb(def, PX, meters)).slice(1) // less the background
    expect(visible(thumb)).toEqual(visible(expected))
  })

  it('skips the shapes outside the patch', () => {
    // Other sizes than above: finished thumbnails are kept. The patch is the same.
    const all = drawn(() => finishes.forEach(([, def, meters]) => patternThumb(def, PX + 1, meters)))
    // 5,041 of the 63,051 that whole patterns take.
    expect(all.length).toBeLessThan(6000)
  })
})
