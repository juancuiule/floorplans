import { Effect } from 'effect'
import { HttpServerResponse } from 'effect/http'
import { HttpApiBuilder } from 'effect/http-api'
import { Api } from './api.ts'
import { RemoteImages } from './imageProxy.ts'
import { Layouts } from './layouts.ts'
import { Libraries } from './library.ts'
import { Spaces } from './storage.ts'
import { Thumbnails } from './thumbnails.ts'

export const TemplatesHandlers = HttpApiBuilder.group(
  Api,
  'templates',
  Effect.fn(function* (handlers) {
    const spaces = yield* Spaces
    return handlers.handleAll({
      listTemplates: () => spaces.listTemplates(),
    })
  }),
)

export const SpacesHandlers = HttpApiBuilder.group(
  Api,
  'spaces',
  Effect.fn(function* (handlers) {
    const spaces = yield* Spaces
    return handlers.handleAll({
      createSpace: ({ payload }) => spaces.createSpace(payload.name).pipe(Effect.map((id) => ({ id }))),
      getSpace: ({ params }) => spaces.space(params.space),
      renameSpace: ({ params, payload }) =>
        spaces.renameSpace(params.space, payload.name).pipe(Effect.map(() => ({ ok: true as const }))),
      deleteSpace: ({ params }) => spaces.deleteSpace(params.space).pipe(Effect.map(() => ({ ok: true as const }))),
    })
  }),
)

export const PlansHandlers = HttpApiBuilder.group(
  Api,
  'plans',
  Effect.fn(function* (handlers) {
    const spaces = yield* Spaces
    return handlers.handleAll({
      createPlan: ({ params, payload }) => spaces.createPlan(params.space, payload).pipe(Effect.map((id) => ({ id }))),
      readPlan: ({ params }) => spaces.readPlan(params.space, params.plan),
      writePlan: ({ params, payload }) =>
        spaces
          .writePlan(params.space, params.plan, payload as Record<string, unknown>)
          .pipe(Effect.map(() => ({ ok: true as const }))),
      deletePlan: ({ params }) =>
        spaces.deletePlan(params.space, params.plan).pipe(Effect.map(() => ({ ok: true as const }))),
    })
  }),
)

export const LayoutsHandlers = HttpApiBuilder.group(
  Api,
  'layouts',
  Effect.fn(function* (handlers) {
    const layouts = yield* Layouts
    return handlers.handleAll({
      readLayout: ({ params, query }) => layouts.read(params.space, params.plan, query.file ?? null),
      writeLayout: ({ params, query, payload }) =>
        layouts
          .write(params.space, params.plan, query.file ?? null, payload)
          .pipe(Effect.map(() => ({ ok: true as const }))),
      listLayouts: ({ params, query }) => layouts.list(params.space, params.plan, query.all === '1'),
      createLayout: ({ params, payload }) => layouts.create(params.space, params.plan, payload),
      renameLayout: ({ params, query, payload }) =>
        layouts.rename(params.space, params.plan, query.file ?? null, payload.name),
      deleteLayout: ({ params, query }) =>
        layouts.remove(params.space, params.plan, query.file ?? null).pipe(Effect.map(() => ({ ok: true as const }))),
    })
  }),
)

export const LibraryHandlers = HttpApiBuilder.group(
  Api,
  'library',
  Effect.fn(function* (handlers) {
    const libraries = yield* Libraries
    const thumbnails = yield* Thumbnails
    const listArtwork = (space: string) =>
      libraries.list(space, 'artwork').pipe(Effect.flatMap((images) => thumbnails.addTo(space, images)))
    return handlers.handleAll({
      listImages: ({ params }) =>
        params.library === 'artwork' ? listArtwork(params.space) : libraries.list(params.space, params.library),
      uploadImage: ({ params, query, payload }) =>
        libraries.upload(params.space, params.library, query.name, payload).pipe(
          // Listing has the new image's thumbnail made, for the next time the library opens.
          Effect.tap(() => (params.library === 'artwork' ? listArtwork(params.space) : Effect.void)),
        ),
      readImage: ({ params }) =>
        libraries.read(params.space, params.library, params.name).pipe(
          Effect.map(({ type, body }) =>
            HttpServerResponse.uint8Array(body, {
              contentType: type,
              headers: { 'cache-control': 'max-age=3600' },
            }),
          ),
        ),
    })
  }),
)

export const ThumbnailsHandlers = HttpApiBuilder.group(
  Api,
  'thumbnails',
  Effect.fn(function* (handlers) {
    const thumbnails = yield* Thumbnails
    return handlers.handleAll({
      readThumbnail: ({ params }) =>
        thumbnails.read(params.space, params.thumbnail).pipe(
          Effect.map((body) =>
            HttpServerResponse.uint8Array(body, {
              contentType: 'image/webp',
              // Another version of the image has a thumbnail with another name.
              headers: { 'cache-control': 'max-age=31536000, immutable' },
            }),
          ),
        ),
    })
  }),
)

export const ImagesHandlers = HttpApiBuilder.group(
  Api,
  'images',
  Effect.fn(function* (handlers) {
    const images = yield* RemoteImages
    return handlers.handleAll({
      fetchImage: ({ query }) =>
        images.fetch(query.url).pipe(
          Effect.map(({ type, body }) =>
            HttpServerResponse.uint8Array(body, {
              contentType: type,
              headers: { 'cache-control': 'max-age=86400' },
            }),
          ),
        ),
    })
  }),
)
