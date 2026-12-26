import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { emptySketch, type Sketch } from '../../src/model/sketch'
import type { Tool } from '../../src/pages/floorplan/editing'
import { FloorplanCanvas } from '../../src/pages/floorplan/FloorplanCanvas'

// Dragging in the floor plan editor when the last pointer move and the release
// arrive together, before the page has drawn that move: what a slow computer does.

let root: Root
let committed: Sketch[]

/** The canvas as the page holds it, on a drawing where one screen pixel is one centimeter. */
function Page({ start, tool }: { start: Sketch; tool: Tool }) {
  const [sketch, setSketch] = useState(start)
  return createElement(FloorplanCanvas, {
    sketch,
    preview: null,
    tool,
    fittingType: 'toilet',
    selection: { kind: 'room', id: 'a' },
    onChange: (next, commit) => {
      setSketch(next)
      if (commit) committed.push(next)
    },
    onSelect: () => {},
    onDrawing: () => {},
    onMeasured: () => {},
    fitNonce: 0,
  })
}

beforeEach(() => {
  committed = []
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  // jsdom has no SVG geometry.
  const proto = SVGElement.prototype as unknown as Record<string, unknown>
  proto.getScreenCTM = () => ({ inverse: () => null })
  proto.setPointerCapture = () => {}
  vi.stubGlobal(
    'DOMPoint',
    class {
      constructor(
        private x: number,
        private y: number,
      ) {}
      matrixTransform() {
        return { x: this.x / 100, y: this.y / 100 }
      }
    },
  )
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

const fire = (el: Element, type: string, x: number, y: number) =>
  el.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX: x * 100, clientY: y * 100 }))

/** Drags from one plan point to another (meters); the last move and the release come in the same frame. */
function drag(from: [number, number], to: [number, number], handle?: Element) {
  const svg = document.querySelector('svg')!
  const half = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2] as const
  act(() => void fire(handle ?? svg, 'pointerdown', ...from))
  act(() => void fire(svg, 'pointermove', ...half))
  act(() => {
    fire(svg, 'pointermove', ...to)
    fire(svg, 'pointerup', ...to)
  })
}

const rect = (x0: number, z0: number, x1: number, z1: number): [number, number][] => [
  [x0, z0],
  [x1, z0],
  [x1, z1],
  [x0, z1],
]
const oneRoom = (): Sketch => ({
  ...emptySketch(),
  rooms: [{ id: 'a', name: '', kind: 'living', points: rect(0, 0, 4, 3) }],
})
const xs = (s: Sketch, i = 0) => s.rooms[i].points.map((p) => p[0])

it('a wall ends where it was let go', () => {
  act(() => root.render(createElement(Page, { start: oneRoom(), tool: 'select' })))
  // The dot in the middle of the wall at x = 4.
  const dot = [...document.querySelectorAll('circle, rect')].find((el) => {
    const n = (a: string) => Number(el.getAttribute(a))
    const [x, y] = el.tagName === 'circle' ? [n('cx'), n('cy')] : [n('x') + n('width') / 2, n('y') + n('height') / 2]
    return Math.abs(x - 4) < 1e-6 && Math.abs(y - 1.5) < 1e-6
  })!
  drag([4, 1.5], [6, 1.5], dot)
  expect(committed).toHaveLength(1)
  expect(Math.max(...xs(committed[0]))).toBe(6)
})

it('a room ends where it was let go', () => {
  act(() => root.render(createElement(Page, { start: oneRoom(), tool: 'select' })))
  drag([2, 1.5], [5, 1.5])
  expect(committed).toHaveLength(1)
  expect(Math.min(...xs(committed[0]))).toBe(3)
})

it('a room drawn in one drag reaches where it was let go', () => {
  act(() => root.render(createElement(Page, { start: emptySketch(), tool: 'room' })))
  drag([0, 0], [4, 3])
  expect(committed).toHaveLength(1)
  expect(Math.max(...xs(committed[0]))).toBe(4)
})

it('a click on a room without moving it changes nothing', () => {
  act(() => root.render(createElement(Page, { start: oneRoom(), tool: 'select' })))
  const svg = document.querySelector('svg')!
  act(() => void fire(svg, 'pointerdown', 2, 1.5))
  act(() => void fire(svg, 'pointerup', 2, 1.5))
  expect(xs(committed.at(-1) ?? oneRoom())).toEqual([0, 4, 4, 0])
})
