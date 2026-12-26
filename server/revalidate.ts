import { Effect } from 'effect'
import { HttpServerRequest, HttpServerResponse } from 'effect/http'

/** An etag without its weak mark: a cache on the way may have added one. */
const opaque = (etag: string) => etag.trim().replace(/^W\//, '')

/**
 * Answers 304, without the body, when the client's copy is still the current
 * one: its If-None-Match (one etag, a list or `*`) matches the response's etag.
 */
export const revalidated = Effect.fnUntraced(function* (res: HttpServerResponse.HttpServerResponse) {
  const { headers } = yield* HttpServerRequest.HttpServerRequest
  const { etag } = res.headers
  const known = headers['if-none-match']
  if (!etag || !known) return res
  // Splitting on commas is safe: our etags are hex digits and a dash.
  if (known.trim() !== '*' && !known.split(',').some((k) => opaque(k) === opaque(etag))) return res
  const { 'content-type': _type, 'content-length': _length, ...kept } = res.headers
  return HttpServerResponse.empty({ status: 304, headers: kept })
})
