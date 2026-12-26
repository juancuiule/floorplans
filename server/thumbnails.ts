import { createHash } from 'node:crypto'
import { availableParallelism } from 'node:os'
import { Context, Data, Deferred, Effect, FileSystem, Layer, Option, Path, Semaphore } from 'effect'
import { NotFound } from './api.ts'
import { fatalFileSystem, orMissing, Spaces } from './storage.ts'

// Thumbnails of the artwork library, so the panel does not download every image
// in full. Each is made the first time it is asked for and kept in the space's
// thumbnails/ folder: a cache, safe to delete, that goes with the space. Its file
// name carries the original's size and modification time, so an image replaced by
// hand gets a new one.

/** The short side, in pixels: a cell of the panel's grid is about 100 CSS pixels wide, cropped to a square. */
const SHORT_SIDE = 256
/** Long side of very elongated images, which would otherwise come out several thousand pixels long. */
const MAX_LONG_SIDE = 1024
/** Up to 200 MB of memory to decode (an interlaced PNG); a 50-megapixel phone photo is under it. */
const MAX_PIXELS = 64_000_000
/** AVIF takes far more memory: 300 MB at this limit. Bigger ones are small files anyway, sent as they are. */
const MAX_AVIF_PIXELS = 16_000_000
/** Images decoded at once. A Raspberry Pi has 4 cores, and requests other than thumbnails need some. */
const MAX_JOBS = Math.min(2, availableParallelism())
/** The formats the library takes. Everything else sharp could open (SVG, PDF…) stays blocked. */
const LOADERS = ['Jpeg', 'Png', 'Webp', 'Nsgif', 'Heif'].map((f) => `VipsForeignLoad${f}File`)

/** No thumbnail can be made of this image: not one sharp can decode, or too many pixels. */
export class NoThumbnail extends Data.TaggedError('NoThumbnail')<{ readonly cause: unknown }> {}

/** Loaded on first use: without a sharp build for the platform the server still runs, and the panel shows originals. */
const loadSharp = async () => {
  const { default: sharp } = await import('sharp')
  sharp.cache(false)
  sharp.concurrency(1)
  sharp.block({ operation: ['VipsForeignLoad'] })
  sharp.unblock({ operation: LOADERS })
  return sharp
}
let sharpModule: ReturnType<typeof loadSharp> | undefined

/** A small WebP of the image file, upright and with its proportions; an animation's first frame. */
async function shrink(file: string): Promise<Uint8Array> {
  const sharp = await (sharpModule ??= loadSharp())
  // 'error' refuses files cut short (one still being copied in), which would be cached half gray.
  const image = sharp(file, { limitInputPixels: MAX_PIXELS, failOn: 'error' })
  const { format, autoOrient } = await image.metadata()
  const { width, height } = autoOrient
  if (format === 'heif' && width * height > MAX_AVIF_PIXELS) throw new Error(`AVIF too large: ${width}×${height}`)
  const scale = Math.min(1, SHORT_SIDE / Math.min(width, height), MAX_LONG_SIDE / Math.max(width, height))
  return image
    .autoOrient()
    .resize(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)), { fit: 'fill' })
    .webp({ quality: 80 })
    .timeout({ seconds: 60 })
    .toBuffer()
}

export class Thumbnails extends Context.Service<
  Thumbnails,
  {
    /** The WebP thumbnail of an artwork image, made now if there is none of the file as it is. */
    readonly read: (space: string, name: string) => Effect.Effect<Uint8Array, NotFound | NoThumbnail>
  }
>()('server/Thumbnails') {
  static readonly layer = Layer.effect(
    Thumbnails,
    Effect.gen(function* () {
      const files = yield* FileSystem.FileSystem
      const fs = fatalFileSystem(files)
      const p = yield* Path.Path
      const spaces = yield* Spaces
      const slots = yield* Semaphore.make(MAX_JOBS)
      /** Thumbnails being made, by file: requests for the same one wait for the same job. */
      const jobs = new Map<string, Deferred.Deferred<Uint8Array, NoThumbnail>>()

      /**
       * Keeps a thumbnail, in place of those of earlier versions of its image. A
       * cache that cannot be written is not an error: the thumbnail is made again.
       */
      const keep = Effect.fnUntraced(
        function* (dir: string, key: string, name: string, body: Uint8Array) {
          // Fails when it is there already. Not recursive: a space deleted meanwhile must not come back as an empty folder.
          yield* files.makeDirectory(dir).pipe(Effect.ignore)
          const old = (yield* files.readDirectory(dir)).filter((f) => f.startsWith(key))
          // Renamed into place, so a crash never leaves half a thumbnail under its final name.
          const part = p.join(dir, `${name}.part`)
          yield* files.writeFile(part, body)
          yield* files.rename(part, p.join(dir, name))
          for (const f of old) if (f !== name) yield* files.remove(p.join(dir, f), { force: true })
        },
        Effect.catch((e) => Effect.logWarning('Could not keep a thumbnail', e)),
      )

      return Thumbnails.of({
        read: Effect.fn('Thumbnails.read')(function* (space: string, name: string) {
          yield* spaces.requireSpace(space)
          const library = spaces.libraryDir(space, 'artwork')
          const original = p.join(library, name)
          // Only the library's own files, as when reading the image itself.
          if (p.dirname(original) !== library) return yield* new NotFound({ message: 'Not found' })
          const stat = yield* fs.stat(original).pipe(orMissing(new NotFound({ message: 'Not found' })))
          const changed = Option.match(stat.mtime, { onNone: () => 0, onSome: (d) => d.getTime() })
          // A hash, because a name near the file system's limit has no room for a suffix.
          const key = createHash('sha256').update(name).digest('hex').slice(0, 32)
          const thumbnail = `${key}-${stat.size}-${changed}-${SHORT_SIDE}.webp`
          const dir = p.join(spaces.spaceDir(space), 'thumbnails')
          const file = p.join(dir, thumbnail)

          const kept = yield* fs.readFile(file).pipe(orMissing(Effect.succeed(null)))
          if (kept) return kept

          const running = jobs.get(file)
          if (running) return yield* Deferred.await(running)
          const job = Deferred.makeUnsafe<Uint8Array, NoThumbnail>()
          jobs.set(file, job)
          // Detached: whoever asked first may leave while others wait for it.
          yield* Effect.tryPromise({ try: () => shrink(original), catch: (cause) => new NoThumbnail({ cause }) }).pipe(
            Effect.tap((body) => keep(dir, key, thumbnail, body)),
            // An AVIF is decoded alone, for its memory.
            slots.withPermits(/\.avif$/i.test(name) ? MAX_JOBS : 1),
            Effect.ensuring(Effect.sync(() => jobs.delete(file))),
            Deferred.into(job),
            Effect.forkDetach,
          )
          return yield* Deferred.await(job)
        }),
      })
    }),
  )
}
