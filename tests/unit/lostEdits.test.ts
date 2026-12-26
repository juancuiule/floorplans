import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlantItem } from '../../src/model/decor'
import { LayoutServer, layoutText, leavePage, openPage, plant } from './layoutServer'

// Edits reach the saved layout whatever the connection and the page do meanwhile.

let server: LayoutServer

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  server = new LayoutServer()
  server.files.set('unit', layoutText(plant('p1'), plant('p2')))
  server.files.set('other', layoutText(plant('p1', 1.2)))
})
afterEach(() => vi.useRealTimers())

const wait = (ms = 60_000) => vi.advanceTimersByTimeAsync(ms)

async function open(search?: string) {
  const page = await openPage(search)
  await page.useDecor.getState().load()
  const { useDecor } = page
  const grow = (scale: number, id = 'p1') => useDecor.getState().update<PlantItem>(id, { scale })
  const scaleOf = (id: string) => (useDecor.getState().items.find((i) => i.id === id) as PlantItem | undefined)?.scale
  return { ...page, grow, scaleOf }
}

describe('leaving right after an edit', () => {
  it('saves it on the way out when the server answers', async () => {
    const { grow } = await open()
    grow(1.5)
    leavePage()
    await wait(0)
    expect(server.scale()).toBe(1.5)
    expect(server.puts[0].keepalive).toBe(true)
  })

  it.each([1, 400])('keeps it for the next visit when that save fails (%i pieces)', async (pieces) => {
    server.files.set('unit', layoutText(...Array.from({ length: pieces }, (_, i) => plant(`p${i + 1}`))))
    const { grow } = await open()
    grow(1.5)
    server.writes = 'offline'
    leavePage()
    await wait(0)
    // Browsers refuse a request that outlives the page above 64 KB.
    expect(server.puts[0].keepalive).toBe(pieces === 1)
    server.writes = 'ok'
    const next = await open()
    expect(next.scaleOf('p1')).toBe(1.5)
    await wait()
    expect(server.scale()).toBe(1.5)
    expect(localStorage).toHaveLength(0)
  })

  it('keeps it when the tab is only hidden, as a phone does before closing it', async () => {
    const { grow } = await open()
    grow(1.5)
    server.writes = 'offline'
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValueOnce('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    const next = await open()
    expect(next.scaleOf('p1')).toBe(1.5)
  })

  it('never puts it over a version saved since: both are kept', async () => {
    const { grow } = await open()
    grow(1.5)
    server.writes = 'offline'
    leavePage()
    server.writes = 'ok'
    const newer = layoutText(plant('p1', 1.1))
    server.files.set('unit', newer)
    const next = await open()
    await wait()
    expect(next.scaleOf('p1')).toBe(1.1)
    expect(server.files.get('unit')).toBe(newer)
    expect(next.useDecor.getState().keptAs).toBe('unit (unsaved changes)')
    expect(server.scale('p1', 'unit-unsaved-changes')).toBe(1.5)
    expect(localStorage).toHaveLength(0)
  })

  it('drops the kept copy when the edit is undone before the page really closes', async () => {
    const { grow, useDecor } = await open()
    grow(1.5)
    server.hold = true
    leavePage()
    server.writes = 'offline'
    server.release()
    await wait(0)
    server.writes = 'ok'
    server.hold = false
    useDecor.getState().undo()
    await wait()
    expect((await open()).scaleOf('p1')).toBe(1)
  })

  it('asks before closing only when the browser will not keep the edit', async () => {
    const { grow } = await open()
    const close = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    grow(1.5)
    expect(close()).toBe(true)
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    expect(close()).toBe(false)
    await wait()
    expect(close()).toBe(true)
    full.mockRestore()
  })
})

describe('a save that fails', () => {
  it.each(['offline', 'error'] as const)('is tried again until it arrives (%s), and says so meanwhile', async (how) => {
    const { grow, useDecor } = await open()
    server.writes = how
    grow(1.5)
    await wait(500)
    expect(server.puts).toHaveLength(1)
    expect(useDecor.getState().saveLate).toBe(true)
    await wait(10_000)
    // 1, 2 and 4 seconds later, not all the time.
    expect(server.puts).toHaveLength(4)
    server.writes = 'ok'
    await wait(10_000)
    expect(server.scale()).toBe(1.5)
    expect(useDecor.getState().saveLate).toBe(false)
  })

  it('is tried again at once when the connection returns, with the edits made since', async () => {
    const { grow } = await open()
    server.writes = 'offline'
    grow(1.5)
    await wait(20_000)
    grow(1.6, 'p2')
    server.writes = 'ok'
    window.dispatchEvent(new Event('online'))
    await wait(0)
    expect(server.scale('p1')).toBe(1.5)
    expect(server.scale('p2')).toBe(1.6)
  })

  it('is written again after going back to the state before, which may not be on disk any more', async () => {
    const { grow, useDecor } = await open()
    server.writes = 'cut'
    grow(1.5)
    await wait(500)
    expect(server.scale()).toBe(1.5)
    server.writes = 'ok'
    useDecor.getState().undo()
    await wait()
    expect(server.scale()).toBe(1)
  })

  it('does not come back over what someone else saved meanwhile', async () => {
    const { grow, scaleOf } = await open()
    server.writes = 'offline'
    grow(1.5)
    await wait(500)
    const newer = layoutText(plant('p1', 1.1))
    server.files.set('unit', newer)
    server.writes = 'ok'
    await wait()
    expect(server.files.get('unit')).toBe(newer)
    expect(scaleOf('p1')).toBe(1.1)
    expect(server.scale('p1', 'unit-unsaved-changes')).toBe(1.5)
  })

  it('holds back a layout switch, a copy and a rename instead of losing the edit to them', async () => {
    const { grow, useDecor, useLayouts } = await open()
    server.writes = 'offline'
    grow(1.5)
    await useDecor.getState().switchLayout('other')
    expect(useDecor.getState().layout).toBe('unit')
    await useLayouts.getState().rename('unit', 'Renamed')
    await useLayouts.getState().saveAs('Copy')
    expect(useLayouts.getState().error).toMatch(/could not be saved/)
    expect([...server.files.keys()]).toEqual(['unit', 'other'])
    server.writes = 'ok'
    await wait()
    expect(server.scale()).toBe(1.5)
  })
})

describe('a slow save', () => {
  it('is never overtaken: one write at a time, the last with the latest state', async () => {
    const { grow } = await open()
    server.hold = true
    grow(1.5)
    await wait(500)
    grow(1.6)
    await wait(500)
    grow(1.7)
    await wait(500)
    // The newest write is answered first, the oldest last.
    for (let i = 0; i < 4; i++) {
      server.release(2)
      server.release(1)
      server.release(0)
      await wait(500)
    }
    expect(server.scale()).toBe(1.7)
    expect(server.mostAtOnce).toBe(1)
  })

  it('is waited for by a layout switch, which also saves what changed meanwhile', async () => {
    const { grow, useDecor } = await open()
    server.hold = true
    grow(1.5)
    await wait(500)
    grow(1.6)
    const switching = useDecor.getState().switchLayout('other')
    await wait(100)
    expect(useDecor.getState().layout).toBe('unit')
    server.hold = false
    server.release()
    await switching
    expect(server.scale()).toBe(1.6)
    expect(useDecor.getState().layout).toBe('other')
    expect(server.scale('p1', 'other')).toBe(1.2)
  })

  it('an undo while it is on its way is saved after it', async () => {
    const { grow, useDecor } = await open()
    server.hold = true
    grow(1.5)
    await wait(500)
    useDecor.getState().undo()
    await wait(500)
    server.hold = false
    server.release()
    await wait(500)
    expect(server.scale()).toBe(1)
  })

  it('an edit made during a rename goes to the renamed layout, not to the old file', async () => {
    const { grow, useDecor, useLayouts } = await open()
    const real = globalThis.fetch
    let answer = () => {}
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const res = await real(url, init)
      if (init?.method === 'PATCH') await new Promise<void>((r) => (answer = r))
      return res
    })
    const renaming = useLayouts.getState().rename('unit', 'Renamed')
    await wait(10)
    grow(1.5)
    await wait(2000)
    answer()
    await renaming
    await wait()
    expect(useDecor.getState().layout).toBe('renamed')
    expect(server.scale('p1', 'renamed')).toBe(1.5)
    expect([...server.files.keys()]).toEqual(['other', 'renamed'])
  })

  it('a deleted layout is not written back by a save made just before', async () => {
    const { grow, useLayouts } = await open()
    server.hold = true
    grow(1.5)
    await wait(500)
    const removing = useLayouts.getState().remove('unit')
    await wait(500)
    server.hold = false
    server.release()
    await removing
    await wait()
    expect([...server.files.keys()]).toEqual(['other'])
  })
})
