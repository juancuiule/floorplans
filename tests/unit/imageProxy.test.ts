// @vitest-environment node
import { Effect, Fiber, Layer } from 'effect'
import { FetchHttpClient } from 'effect/http'
import { TestClock } from 'effect/testing'
import { describe, expect, it } from 'vitest'
import { RemoteImages } from '../../server/imageProxy'

const MB = 1024 * 1024
const LINK = 'https://images.example.com/a.png'
const png = { headers: { 'content-type': 'image/png' } }

/** An image server: counts what it is asked for and what is abandoned half way. */
function imageServer(answer: (url: string, signal: AbortSignal) => Response | Promise<Response>) {
  const asked: string[] = []
  const stub = { asked, aborted: 0 }
  const fetch = (async (input: string | URL, init: RequestInit) => {
    asked.push(String(input))
    init.signal!.addEventListener('abort', () => stub.aborted++)
    return answer(String(input), init.signal!)
  }) as typeof globalThis.fetch
  const layer = RemoteImages.layer.pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provideMerge(Layer.succeed(FetchHttpClient.Fetch, fetch)),
    Layer.provideMerge(TestClock.layer()),
  )
  const run = <A, E>(effect: Effect.Effect<A, E, RemoteImages>) => Effect.runPromise(effect.pipe(Effect.provide(layer)))
  return Object.assign(stub, { run })
}

/** A body sent by hand, one piece at a time. */
function body() {
  let out!: ReadableStreamDefaultController<Uint8Array>
  const stream = new ReadableStream<Uint8Array>({ start: (c) => void (out = c) })
  return { stream, send: (bytes: number) => out.enqueue(new Uint8Array(bytes)), end: () => out.close() }
}

const get = (url: string) => Effect.flatMap(RemoteImages, (images) => images.fetch(url))
/** Lets the promises and fibers under way get as far as they can. */
const settle = Effect.promise(() => new Promise((r) => setTimeout(r, 20)))

describe('remote images', () => {
  it('requests for one link at once share a download, and later ones the cache', async () => {
    const pic = body()
    const server = imageServer(() => new Response(pic.stream, png))
    await server.run(
      Effect.gen(function* () {
        const people = yield* Effect.forEach(Array.from({ length: 20 }), () => Effect.forkChild(get(LINK)))
        yield* settle
        pic.send(10)
        pic.end()
        for (const image of yield* Fiber.joinAll(people)) expect(image.body.length).toBe(10)
        yield* get(LINK)
        expect(server.asked).toEqual([LINK])
      }),
    )
  })

  it('who gives up does not stop a download others wait for; the last one does', async () => {
    let pic = body()
    const server = imageServer(() => new Response((pic = body()).stream, png))
    await server.run(
      Effect.gen(function* () {
        const [first, second] = [yield* Effect.forkChild(get(LINK)), yield* Effect.forkChild(get(LINK))]
        yield* settle
        yield* Fiber.interrupt(first)
        yield* settle
        expect(server.aborted).toBe(0)
        pic.send(10)
        pic.end()
        expect((yield* Fiber.join(second)).body.length).toBe(10)

        const other = `${LINK}?other`
        const alone = yield* Effect.forkChild(get(other))
        yield* settle
        const before = server.aborted
        yield* Fiber.interrupt(alone)
        yield* settle
        expect(server.aborted).toBe(before + 1)
        // Nothing of it is left: asking again starts over.
        const again = yield* Effect.forkChild(get(other))
        yield* settle
        pic.send(7)
        pic.end()
        expect((yield* Fiber.join(again)).body.length).toBe(7)
      }),
    )
  })

  it('a failed download is not remembered', async () => {
    let status = 500
    const server = imageServer(() => new Response('x', { ...png, status }))
    await server.run(
      Effect.gen(function* () {
        expect((yield* Effect.flip(get(LINK))).message).toBe('The image server answered 500')
        status = 200
        expect((yield* get(LINK)).type).toBe('image/png')
      }),
    )
  })

  it('keeps 64 MB of images, dropping the least recently used', async () => {
    const server = imageServer(() => new Response(new Uint8Array(14 * MB), png))
    await server.run(
      Effect.gen(function* () {
        for (const i of [1, 2, 3, 4]) yield* get(`${LINK}?${i}`)
        yield* get(`${LINK}?1`)
        expect(server.asked).toHaveLength(4)
        yield* get(`${LINK}?5`)
        yield* get(`${LINK}?1`)
        expect(server.asked).toHaveLength(5)
        yield* get(`${LINK}?2`)
        expect(server.asked).toHaveLength(6)
      }),
    )
  })

  it('stops reading an image as soon as it is too large', async () => {
    let sent = 0
    const endless = () =>
      new ReadableStream<Uint8Array>({
        pull: (c) => {
          sent += MB
          c.enqueue(new Uint8Array(MB))
        },
      })
    const server = imageServer(() => new Response(endless(), png))
    const error = await server.run(Effect.flip(get(LINK)))
    expect(error).toMatchObject({ _tag: 'BadRequest', message: 'Image too large' })
    expect(sent).toBeLessThanOrEqual(18 * MB)
  })

  it('gives up on a download that stalls, not on a slow one', async () => {
    let pic = body()
    const server = imageServer(() => new Response((pic = body()).stream, png))
    await server.run(
      Effect.gen(function* () {
        const slow = yield* Effect.forkChild(get(LINK))
        yield* settle
        for (let i = 0; i < 6; i++) {
          yield* TestClock.adjust('10 seconds')
          pic.send(5)
          yield* settle
        }
        pic.end()
        expect((yield* Fiber.join(slow)).body.length).toBe(30)

        const stalled = yield* Effect.forkChild(Effect.flip(get(`${LINK}?stalled`)))
        yield* settle
        pic.send(5)
        yield* settle
        yield* TestClock.adjust('16 seconds')
        expect(yield* Fiber.join(stalled)).toMatchObject({
          _tag: 'BadGateway',
          message: 'Could not reach that image',
        })
      }),
    )
  })

  it('follows redirects between public addresses only', async () => {
    const to = (location: string) => new Response(null, { status: 302, headers: { location } })
    const server = imageServer((url) => {
      if (url.endsWith('/moved')) return to('/a.png')
      if (url.endsWith('/private')) return to('http://192.168.1.1/a.png')
      if (url.endsWith('/loop')) return to('/loop')
      return new Response(new Uint8Array(3), png)
    })
    await server.run(
      Effect.gen(function* () {
        expect((yield* get('https://images.example.com/moved')).body.length).toBe(3)
        expect(server.asked).toEqual(['https://images.example.com/moved', LINK])
        for (const bad of ['private', 'loop'])
          expect(yield* Effect.flip(get(`https://images.example.com/${bad}`))).toMatchObject({
            _tag: 'BadGateway',
            message: 'Could not reach that image',
          })
        expect(server.asked.filter((u) => u.includes('192.168'))).toEqual([])
      }),
    )
  })
})
