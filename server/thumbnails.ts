import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { Context, Effect, FileSystem, Layer, Option, Queue } from 'effect'
import type { LibraryImage } from './api.ts'
import { NotFound } from './api.ts'
import { ServerConfig } from './config.ts'
import { fatalFileSystem, orMissing, Spaces } from './storage.ts'

// Thumbnails of the artwork library, so the panel does not download every image
// in full. Nobody waits for one: the library's list has the URLs of those that
// are ready, the panel shows the image itself for the rest, and the missing ones
// are made afterwards, one at a time, once nobody has opened a library or
// uploaded to one for a while.
//
// They live in the space's thumbnails/ folder: a cache, safe to delete, that goes
// with the space. A thumbnail's name carries the size and modification time of its
// image, so an image replaced by hand gets a new one.

/** Part of every name: raise it when server/makeThumbnail.ts changes what it makes. */
const VERSION = 1
const NAME = /^[0-9a-f]{32}-\d+-\d+-\d+\.webp$/
/** The exit code of server/makeThumbnail.ts when sharp cannot be loaded. */
const NO_SHARP = 3
/** How long one may take, on a slow machine with other things to do. */
const TIMEOUT_MS = 120_000

/** Runs server/makeThumbnail.ts at the lowest priority: 'made', 'failed', or 'no-sharp' when it never can. */
const make = (from: string, to: string) =>
  Effect.callback<{ result: 'made' | 'failed' | 'no-sharp'; why: string }>((resume) => {
    const script = path.join(import.meta.dirname, 'makeThumbnail.ts')
    const child = execFile(
      process.execPath,
      [script, from, to],
      { timeout: TIMEOUT_MS, killSignal: 'SIGKILL' },
      (error, _out, why) =>
        resume(Effect.succeed({ result: !error ? 'made' : error.code === NO_SHARP ? 'no-sharp' : 'failed', why })),
    )
    try {
      if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW)
    } catch {
      // Already over, or not allowed: it runs like any other process.
    }
    return Effect.sync(() => child.kill('SIGKILL'))
  })

export class Thumbnails extends Context.Service<
  Thumbnails,
  {
    /** Adds the URLs of the thumbnails that are ready to a space's whole artwork list, and has the others made. */
    readonly addTo: (space: string, images: LibraryImage[]) => Effect.Effect<LibraryImage[]>
    /** A thumbnail's bytes, always WebP. */
    readonly read: (space: string, thumbnail: string) => Effect.Effect<Uint8Array, NotFound>
  }
>()('server/Thumbnails') {
  static readonly layer = Layer.effect(
    Thumbnails,
    Effect.gen(function* () {
      const files = yield* FileSystem.FileSystem
      const fs = fatalFileSystem(files)
      const spaces = yield* Spaces
      const { thumbnailsAfter } = yield* ServerConfig
      const queue = yield* Queue.unbounded<{ image: string; thumbnail: string }>()
      /** Thumbnails waiting, being made, or that cannot be made of the image as it is (until the server restarts). */
      const known = new Set<string>()
      let available = true
      /** When a library was last opened or uploaded to. */
      let busyAt = 0

      const folder = (space: string) => path.join(spaces.spaceDir(space), 'thumbnails')

      const makeNext = Effect.gen(function* () {
        const { image, thumbnail } = yield* Queue.take(queue)
        for (let wait; (wait = busyAt + thumbnailsAfter - Date.now()) > 0;) yield* Effect.sleep(wait)
        if (!available) return
        // Not recursive: a space deleted meanwhile must not come back as an empty folder.
        yield* files.makeDirectory(path.dirname(thumbnail)).pipe(Effect.ignore)
        // Renamed into place, so half a thumbnail never has its final name.
        const part = `${thumbnail}.part`
        const { result, why } = yield* make(image, part)
        if (result === 'made') {
          yield* files.rename(part, thumbnail)
          known.delete(thumbnail)
          return
        }
        yield* files.remove(part, { force: true })
        if (result === 'no-sharp') {
          available = false
          yield* Effect.logWarning('No thumbnails: sharp cannot be loaded, the artwork library shows the images', why)
        } else yield* Effect.logWarning(`No thumbnail of ${path.basename(image)}`, why)
      }).pipe(Effect.catch((e) => Effect.logWarning('Could not keep a thumbnail', e)))
      yield* makeNext.pipe(Effect.forever, Effect.forkScoped)

      return Thumbnails.of({
        addTo: Effect.fn('Thumbnails.addTo')(function* (space: string, images: LibraryImage[]) {
          busyAt = Date.now()
          const dir = folder(space)
          const kept = new Set(yield* fs.readDirectory(dir).pipe(orMissing(Effect.succeed([] as string[]))))
          const current = new Set<string>()
          const listed = yield* Effect.forEach(
            images,
            Effect.fnUntraced(function* (img) {
              const image = path.join(spaces.libraryDir(space, 'artwork'), img.name)
              const stat = yield* fs.stat(image).pipe(orMissing(Effect.succeed(null)))
              if (!stat) return img
              const changed = Option.match(stat.mtime, { onNone: () => 0, onSome: (d) => Math.floor(d.getTime()) })
              // A hash, because a name near the file system's limit has no room for a suffix.
              const key = createHash('sha256').update(img.name).digest('hex').slice(0, 32)
              const name = `${key}-${stat.size}-${Math.max(0, changed)}-${VERSION}.webp`
              current.add(name)
              if (kept.has(name)) return { ...img, thumbnail: `/api/spaces/${space}/thumbnails/${name}` }
              const thumbnail = path.join(dir, name)
              if (available && !known.has(thumbnail)) {
                known.add(thumbnail)
                yield* Queue.offer(queue, { image, thumbnail })
              }
              return img
            }),
            { concurrency: 16 },
          )
          // Those of images replaced, renamed or deleted.
          for (const name of kept)
            if (!current.has(name.replace(/\.part$/, '')))
              yield* files.remove(path.join(dir, name), { force: true }).pipe(Effect.ignore)
          return listed
        }),

        read: Effect.fn('Thumbnails.read')(function* (space: string, thumbnail: string) {
          const missing = new NotFound({ message: 'Not found' })
          if (!NAME.test(thumbnail)) return yield* missing
          return yield* fs.readFile(path.join(folder(space), thumbnail)).pipe(orMissing(missing))
        }),
      })
    }),
  )
}
