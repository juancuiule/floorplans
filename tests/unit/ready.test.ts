import { beforeEach, describe, expect, it, vi } from 'vitest'

const invalidate = vi.hoisted(() => vi.fn())
vi.mock('@react-three/fiber', () => ({ invalidate }))

// Each test counts from the start, as a page does when it opens.
beforeEach(() => {
  vi.resetModules()
  invalidate.mockClear()
})

describe('what the opening scene waits for', () => {
  it('is loading until everything started is in, and draws a frame for each', async () => {
    const { startLoading, isLoading } = await import('../../src/scene/ready')
    expect(isLoading()).toBe(false)
    const a = startLoading()
    const b = startLoading()
    a()
    expect(isLoading()).toBe(true)
    b()
    expect(isLoading()).toBe(false)
    expect(invalidate).toHaveBeenCalledTimes(2)
  })

  it('counts something that loads and then unmounts once', async () => {
    const { startLoading, isLoading } = await import('../../src/scene/ready')
    const a = startLoading()
    startLoading()
    a()
    a()
    expect(isLoading()).toBe(true)
    expect(invalidate).toHaveBeenCalledTimes(1)
  })
})

describe('shadow updates', () => {
  it('render once at startup, then only when asked, each scheduling the frames it needs', async () => {
    const { requestShadowUpdate, takeShadowUpdate } = await import('../../src/scene/shadows')
    const taken = () => {
      let n = 0
      while (takeShadowUpdate()) n++
      return n
    }
    expect(taken()).toBe(1)
    expect(taken()).toBe(0)
    requestShadowUpdate()
    requestShadowUpdate(1)
    expect(invalidate).toHaveBeenCalledTimes(2)
    expect(taken()).toBe(2)
    // Two pending: the first frame asks for the second.
    expect(invalidate).toHaveBeenCalledTimes(3)
  })
})
