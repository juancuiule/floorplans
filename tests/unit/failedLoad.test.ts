import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlantItem } from '../../src/model/decor'
import { LayoutServer, layoutText, leavePage, openPage, plant } from './layoutServer'

// A layout that did not load must be said to have failed, and nothing that is
// then on screen may ever be written over the saved one.

let server: LayoutServer
const SAVED = layoutText(plant('p1'), plant('p2'))
const OTHER = layoutText(plant('p1', 1.2))

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  server = new LayoutServer()
  server.files.set('unit', SAVED)
  server.files.set('other', OTHER)
})
afterEach(() => vi.useRealTimers())

const wait = (ms = 60_000) => vi.advanceTimersByTimeAsync(ms)

describe.each(['offline', 'error', 'cut'] as const)('a layout whose load ends %s', (outcome) => {
  it('is reported, not shown as an empty home', async () => {
    server.reads = outcome
    const { useDecor } = await openPage()
    await useDecor.getState().load()
    expect(useDecor.getState().saveStatus).toBe('load-failed')
    expect(useDecor.getState().loaded).toBe(false)
  })

  it('opens and saves again after a retry', async () => {
    server.reads = outcome
    const { useDecor } = await openPage()
    await useDecor.getState().load()
    server.reads = 'ok'
    await useDecor.getState().load()
    expect(useDecor.getState().saveStatus).toBe('ok')
    expect(useDecor.getState().items.map((i) => i.id)).toEqual(['p1', 'p2'])
    useDecor.getState().update<PlantItem>('p1', { scale: 1.5 })
    await wait()
    expect(server.scale()).toBe(1.5)
  })

  /** Everything a person or the browser could do on the page after the failed load. */
  const after: Record<string, (p: Awaited<ReturnType<typeof openPage>>) => unknown> = {
    'editing (autosave)': () => {},
    'a flush': (p) => p.flushSave(),
    'leaving the page': () => leavePage(),
    'undo and redo': (p) => {
      p.useDecor.getState().undo()
      p.useDecor.getState().redo()
    },
    'a layout switch': (p) => p.useDecor.getState().switchLayout('other'),
    'a compare toggle': (p) => {
      p.useDecor.getState().setCompareWith('other')
      return p.useDecor.getState().toggleCompare()
    },
    'the connection coming back': () => window.dispatchEvent(new Event('online')),
    'saving as a new layout': (p) => p.useLayouts.getState().saveAs('Copy'),
    'another failed try': (p) => p.useDecor.getState().load(),
  }
  it.each(Object.keys(after))('is never overwritten: %s', async (name) => {
    server.reads = outcome
    const page = await openPage()
    const { useDecor } = page
    await useDecor.getState().load()
    const edit = () => {
      useDecor.getState().startPlacing(plant('new'))
      useDecor.getState().stopMoving()
      useDecor.getState().setFinishes({ wallPaint: '#eeeeee' })
    }
    edit()
    await after[name](page)
    edit()
    await wait()
    leavePage()
    expect(server.puts).toEqual([])
    expect([...server.files]).toEqual([
      ['unit', SAVED],
      ['other', OTHER],
    ])
    // Nor by the next page, from anything this one left in the browser.
    server.reads = 'ok'
    const next = await openPage()
    await next.useDecor.getState().load()
    await wait()
    expect(server.files.get('unit')).toBe(SAVED)
    expect(next.useDecor.getState().items.map((i) => i.id)).toEqual(['p1', 'p2'])
  })

  it('is not overwritten by the layout left on screen when switching to it fails', async () => {
    const { useDecor } = await openPage()
    await useDecor.getState().load()
    server.reads = outcome
    await useDecor.getState().switchLayout('other')
    expect(useDecor.getState().saveStatus).toBe('load-failed')
    useDecor.getState().update<PlantItem>('p1', { scale: 1.7 })
    await wait()
    leavePage()
    expect(server.puts).toEqual([])
  })

  it('cannot be renamed into being overwritten', async () => {
    server.reads = outcome
    const { useDecor, useLayouts } = await openPage()
    await useDecor.getState().load()
    server.reads = 'ok'
    await useLayouts.getState().rename('unit', 'Renamed')
    useDecor.getState().setFinishes({ wallPaint: '#eeeeee' })
    await wait()
    expect(server.puts).toEqual([])
    expect(server.scale('p2', 'renamed')).toBe(1)
  })
})

it('while a switch is still loading, edits do not go to the layout being opened', async () => {
  const { useDecor } = await openPage()
  await useDecor.getState().load()
  const real = globalThis.fetch
  let answer = () => {}
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (!init?.method) await new Promise<void>((r) => (answer = r))
    return real(url, init)
  })
  const switching = useDecor.getState().switchLayout('other')
  await wait(10)
  useDecor.getState().update<PlantItem>('p1', { scale: 1.7 })
  await wait(2000)
  expect(server.puts).toEqual([])
  answer()
  await switching
  expect(server.files.get('other')).toBe(OTHER)
})

it('a new layout, empty because nothing was saved yet, still opens and saves', async () => {
  const { useDecor } = await openPage('?decor=brand-new')
  await useDecor.getState().load()
  expect(useDecor.getState().saveStatus).toBe('ok')
  useDecor.getState().startPlacing(plant('first'))
  useDecor.getState().stopMoving()
  await wait()
  expect(server.scale('first', 'brand-new')).toBe(1)
})

it('a saved layout whose file is broken still pauses saving and opens once fixed', async () => {
  server.files.set('unit', '{ "version": 1, "items": [')
  const { useDecor } = await openPage()
  await useDecor.getState().load()
  expect(useDecor.getState().saveStatus).toBe('broken-file')
  useDecor.getState().setFinishes({ wallPaint: '#eeeeee' })
  await wait()
  expect(server.puts).toEqual([])
  server.files.set('unit', SAVED)
  await useDecor.getState().load()
  expect(useDecor.getState().items).toHaveLength(2)
})
