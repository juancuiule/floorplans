import { vi } from 'vitest'
import type { DecorItem, PlantItem } from '../../src/model/decor'
import { openTestPlan } from './plans'

// A stand-in for the layouts API whose connection a test can cut, slow down or
// break, for the tests of what happens to edits when it does.

type Store = typeof import('../../src/decor/store')
type Layouts = typeof import('../../src/decor/layouts')

export const plant = (id: string, scale = 1): PlantItem => ({
  kind: 'plant',
  id,
  species: 'monstera',
  pot: 'ceramic',
  at: [4, 0, 1],
  rotation: 0,
  scale,
})
export const layoutText = (...items: DecorItem[]) => JSON.stringify({ version: 1, items }, null, 2) + '\n'

/** How a request ends: answered, not answered, answered with an error, or cut off halfway through the body. */
type Outcome = 'ok' | 'offline' | 'error' | 'cut'

export class LayoutServer {
  /** Layout files by slug ('' is the main one). */
  files = new Map<string, string>()
  reads: Outcome = 'ok'
  writes: Outcome = 'ok'
  /** While true, PUTs wait for release() and are only stored then. */
  hold = false
  /** Every PUT that arrived, in order: what it carried and where to. */
  puts: { slug: string; body: string; keepalive: boolean }[] = []
  /** The most PUTs that were ever in flight at once. */
  mostAtOnce = 0
  private waiting: (() => void)[] = []
  private inFlight = 0

  constructor() {
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => this.answer(String(url), init))
  }

  /** Scale of plant `id` in the stored layout, the edit these tests make. */
  scale(id = 'p1', slug = 'unit') {
    return (JSON.parse(this.files.get(slug)!).items as PlantItem[]).find((i) => i.id === id)?.scale
  }

  /** Lets the held PUTs through, the `n`th first. */
  release(n = 0) {
    this.waiting.splice(n, 1)[0]?.()
  }

  private async answer(url: string, init: RequestInit = {}): Promise<Response> {
    const { pathname, searchParams } = new URL(url, 'http://x')
    const slug = searchParams.get('file') ?? ''
    const method = init.method ?? 'GET'
    if (pathname.endsWith('/decor') && method === 'PUT') return this.put(slug, init)
    const outcome = this.reads
    if (outcome === 'offline') throw new TypeError('Failed to fetch')
    if (outcome === 'error') return new Response('<html>502 Bad Gateway</html>', { status: 502 })
    if (pathname.endsWith('/decor')) {
      const text = this.files.get(slug) ?? '{"version":1,"items":[]}'
      if (outcome === 'ok') return new Response(text)
      const cut = new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode(text.slice(0, text.length / 2)))
          c.error(new TypeError('network error'))
        },
      })
      return new Response(cut)
    }
    if (method === 'GET') return new Response('[]')
    const body = JSON.parse((init.body as string | undefined) ?? '{}') as { name: string; data: object }
    if (method === 'POST') {
      const made = body.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/-$/, '')
      this.files.set(made, JSON.stringify({ version: 1, name: body.name, ...body.data }, null, 2) + '\n')
      return Response.json({ slug: made, name: body.name })
    }
    if (method === 'PATCH') {
      const { version, name: _, ...rest } = JSON.parse(this.files.get(slug)!)
      this.files.delete(slug)
      this.files.set('renamed', JSON.stringify({ version, name: body.name, ...rest }, null, 2) + '\n')
      return Response.json({ slug: 'renamed', name: body.name })
    }
    this.files.delete(slug)
    return new Response('{"ok":true}')
  }

  private async put(slug: string, init: RequestInit) {
    const body = init.body as string
    this.puts.push({ slug, body, keepalive: !!init.keepalive })
    this.mostAtOnce = Math.max(this.mostAtOnce, ++this.inFlight)
    try {
      if (this.hold) await new Promise<void>((r) => this.waiting.push(r))
      if (this.writes === 'offline') throw new TypeError('Failed to fetch')
      if (this.writes === 'error') return new Response('{"message":"disk full"}', { status: 500 })
      this.files.set(slug, body)
      // The answer is lost, not the write.
      if (this.writes === 'cut') throw new TypeError('network error')
      return new Response('{"ok":true}')
    } finally {
      this.inFlight--
    }
  }
}

const listeners: [EventTarget, string, EventListenerOrEventListenerObject][] = []
for (const target of [window, document]) {
  const add = target.addEventListener.bind(target)
  target.addEventListener = (type: string, fn: EventListenerOrEventListenerObject, opts?: AddEventListenerOptions) => {
    listeners.push([target, type, fn])
    add(type, fn, opts)
  }
}

/** The app opened again, as a new page: nothing of the previous one runs any more. */
export async function openPage(search = '?decor=unit'): Promise<Store & Layouts> {
  vi.clearAllTimers()
  for (const [target, type, fn] of listeners.splice(0)) target.removeEventListener(type, fn)
  window.history.replaceState(null, '', `/${search}`)
  vi.resetModules()
  await openTestPlan()
  return { ...(await import('../../src/decor/store')), ...(await import('../../src/decor/layouts')) }
}

/** The page goes away, as when its tab is closed, reloaded or follows a link. */
export function leavePage() {
  window.dispatchEvent(new Event('pagehide'))
}
