import { Context, Effect, Layer, RcMap, type Scope, Stream } from 'effect'
import { FetchHttpClient, HttpClient, type HttpClientError, type HttpClientResponse } from 'effect/http'
import { BadGateway, BadRequest } from './api.ts'

// Remote images for the TV screen, fetched by the server so the page can use them
// as textures (no CORS): GET /api/image?url=<link>. Public http(s) hosts only.

const MAX_IMAGE = 15 * 1024 * 1024
/** Images kept in memory, in bytes: the least recently used go first. */
const MAX_CACHE = 64 * 1024 * 1024
/** How long to wait for an answer, and then for each next piece of the image: a slow download may take longer in all. */
const PATIENCE = '15 seconds'
/** As many as fetch follows by itself. */
const MAX_REDIRECTS = 20

// Ask like a browser: many image hosts refuse other clients (403).
const HEADERS = {
  'user-agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36',
  accept: 'image/webp,image/jpeg,image/png,image/avif,image/*;q=0.8',
  'accept-language': 'en,es;q=0.9',
}

export class ImageError extends Error {
  status = 400
}

/** Only public http(s) hosts: no local or private addresses. */
export function checkImageUrl(raw: string): URL {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    throw new ImageError('Not a link')
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new ImageError('Only http and https links')
  const h = u.hostname.toLowerCase()
  if (
    h === 'localhost' ||
    h.endsWith('.local') ||
    /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?$|\[?f[cd])/.test(h)
  )
    throw new ImageError('Not a public address')
  return u
}

interface RemoteImage {
  type: string
  body: Uint8Array
}

const badRequest = (e: unknown) => new BadRequest({ message: e instanceof Error ? e.message : String(e) })
const unreachable = () => new BadGateway({ message: 'Could not reach that image' })
const tooLarge = () => new BadRequest({ message: 'Image too large' })

/** Reads the image, giving up as soon as it is too large or stops arriving. */
const readBody = Effect.fnUntraced(function* (res: HttpClientResponse.HttpClientResponse) {
  const chunks: Uint8Array[] = []
  let size = 0
  yield* res.stream.pipe(
    Stream.mapError(unreachable),
    Stream.timeoutOrElse({ duration: PATIENCE, orElse: () => Stream.fail(unreachable()) }),
    Stream.runForEach((chunk) => {
      size += chunk.length
      if (size > MAX_IMAGE) return Effect.fail(tooLarge())
      chunks.push(chunk)
      return Effect.void
    }),
  )
  const body = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    body.set(chunk, at)
    at += chunk.length
  }
  return body
})

export class RemoteImages extends Context.Service<
  RemoteImages,
  {
    /**
     * Fetches a public image: its content type and bytes. Answers are cached in memory (the last 64 MB), and
     * requests for the same link share one download, which stops when nobody waits for it any more.
     */
    readonly fetch: (url: string) => Effect.Effect<RemoteImage, BadRequest | BadGateway>
  }
>()('server/RemoteImages') {
  static readonly layer = Layer.effect(
    RemoteImages,
    Effect.gen(function* () {
      // A request ends with its scope, so a refused or abandoned one lets go of its connection.
      const client = (yield* HttpClient.HttpClient).pipe(HttpClient.withScope)

      // Oldest use first.
      const cache = new Map<string, RemoteImage>()
      let cached = 0
      const drop = (href: string) => {
        cached -= cache.get(href)?.body.length ?? 0
        cache.delete(href)
      }
      const keep = (href: string, image: RemoteImage) => {
        drop(href)
        cache.set(href, image)
        cached += image.body.length
        for (const oldest of cache.keys()) {
          if (cached <= MAX_CACHE) break
          drop(oldest)
        }
      }

      /** Follows redirects here rather than in fetch, so that every address is checked like the first. */
      const request = (
        u: URL,
        redirects = 0,
      ): Effect.Effect<
        HttpClientResponse.HttpClientResponse,
        HttpClientError.HttpClientError | BadGateway,
        Scope.Scope
      > =>
        client.get(u, { headers: HEADERS }).pipe(
          Effect.provideService(FetchHttpClient.RequestInit, { redirect: 'manual' }),
          Effect.flatMap((res) => {
            const { location } = res.headers
            if (![301, 302, 303, 307, 308].includes(res.status) || !location) return Effect.succeed(res)
            if (redirects >= MAX_REDIRECTS) return Effect.fail(unreachable())
            return Effect.try({ try: () => checkImageUrl(new URL(location, u).href), catch: unreachable }).pipe(
              Effect.flatMap((next) => request(next, redirects + 1)),
            )
          }),
        )

      const download = Effect.fn('RemoteImages.download')(function* (href: string) {
        const res = yield* request(new URL(href)).pipe(Effect.timeout(PATIENCE), Effect.catch(unreachable))
        if (!res.status || res.status >= 400)
          return yield* new BadRequest({ message: `The image server answered ${res.status}` })
        const type = res.headers['content-type']?.split(';')[0].trim() ?? ''
        if (!type.startsWith('image/')) return yield* new BadRequest({ message: 'That link is not an image' })
        if (Number(res.headers['content-length'] ?? 0) > MAX_IMAGE) return yield* tooLarge()
        const image = { type, body: yield* readBody(res) }
        keep(href, image)
        return image
      })

      // The downloads under way, each with the requests waiting for it.
      const downloads = yield* RcMap.make({ lookup: download })

      const fetchImage = Effect.fn('RemoteImages.fetch')(function* (
        raw: string,
      ): Effect.fn.Return<RemoteImage, BadRequest | BadGateway> {
        const { href } = yield* Effect.try({ try: () => checkImageUrl(raw), catch: badRequest })
        const hit = cache.get(href)
        if (hit) {
          keep(href, hit)
          return hit
        }
        return yield* Effect.scoped(RcMap.get(downloads, href))
      })

      return RemoteImages.of({ fetch: fetchImage })
    }),
  )
}
