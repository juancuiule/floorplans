import { beforeEach, describe, expect, it, vi } from 'vitest'
import { OPENING_WAIT, PacedResizeObserver, RESIZE_INTERVAL } from '../../src/scene/pacedResize'

let resize: (width: number) => void
const disconnected = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(report: (entries: unknown[]) => void) {
        resize = (width) => report([{ contentRect: { width } }])
      }
      observe() {}
      unobserve() {}
      disconnect = disconnected
    },
  )
  return () => vi.useRealTimers()
})

function observe() {
  const widths: number[] = []
  const observer = new PacedResizeObserver(([e]) => widths.push(e.contentRect.width))
  observer.observe(document.createElement('div'))
  // The size it opens at, long before anyone resizes the window.
  resize(700)
  expect(widths).toEqual([])
  vi.advanceTimersByTime(OPENING_WAIT)
  expect(widths).toEqual([700])
  vi.advanceTimersByTime(10 * RESIZE_INTERVAL)
  widths.length = 0
  return { observer, widths }
}

describe('PacedResizeObserver', () => {
  it('reports a single change at once, and only once', () => {
    const { widths } = observe()
    resize(800)
    expect(widths).toEqual([800])
    vi.advanceTimersByTime(10 * RESIZE_INTERVAL)
    expect(widths).toEqual([800])
    resize(900)
    expect(widths).toEqual([800, 900])
  })

  it('paces a series, without waiting for it to end, and finishes with the last size', () => {
    const { widths } = observe()
    const steps = 30
    const every = 20
    for (let i = 1; i <= steps; i++) {
      resize(i)
      vi.advanceTimersByTime(every)
    }
    vi.advanceTimersByTime(RESIZE_INTERVAL)
    expect(widths.length).toBeGreaterThan(2)
    expect(widths.length).toBeLessThanOrEqual(2 + (steps * every) / RESIZE_INTERVAL)
    expect(widths.at(-1)).toBe(steps)
  })

  it('reports nothing after disconnecting', () => {
    const { observer, widths } = observe()
    resize(1)
    resize(2)
    observer.disconnect()
    vi.advanceTimersByTime(RESIZE_INTERVAL)
    expect(widths).toEqual([1])
    expect(disconnected).toHaveBeenCalled()
  })
})
