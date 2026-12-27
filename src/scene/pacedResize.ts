/** Shortest time between two sizes of the canvas while the window is being dragged, in milliseconds. */
export const RESIZE_INTERVAL = 200

/** The first size waits this long, as Canvas does by default: the layout is usually in by then, and mounts with the scene. */
export const OPENING_WAIT = 50

/**
 * A ResizeObserver that reports the first change at once and a rapid series at
 * most every RESIZE_INTERVAL, always ending with the last one. A new canvas
 * size reallocates every render target and draws a full frame, too much for
 * each step of a window drag; meanwhile CSS stretches the last picture
 * (.scene canvas in overlays.css).
 */
export class PacedResizeObserver implements ResizeObserver {
  private readonly observer: ResizeObserver
  private timer: ReturnType<typeof setTimeout> | undefined
  /** When the next size may be reported. */
  private nextAt = performance.now() + OPENING_WAIT

  constructor(report: ResizeObserverCallback) {
    this.observer = new ResizeObserver((entries) => {
      clearTimeout(this.timer)
      const send = () => {
        this.nextAt = performance.now() + RESIZE_INTERVAL
        report(entries, this)
      }
      const wait = this.nextAt - performance.now()
      if (wait > 0) this.timer = setTimeout(send, wait)
      else send()
    })
  }

  observe(target: Element, options?: ResizeObserverOptions) {
    this.observer.observe(target, options)
  }

  unobserve(target: Element) {
    this.observer.unobserve(target)
  }

  disconnect() {
    clearTimeout(this.timer)
    this.observer.disconnect()
  }
}
