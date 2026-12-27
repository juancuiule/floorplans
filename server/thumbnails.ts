import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { Context, Effect, FileSystem, Layer, Option, Queue } from 'effect'
import type { LibraryImage } from './api.ts'
import { NotFound } from './api.ts'
import { ServerConfig } from './config.ts'
import { fatalFileSystem, orMissing, Spaces } from './storage.ts'

// Copies of the artwork library's images, so nobody downloads them in full: a
// thumbnail for the panel, and for the 3D scene, after the thumbnail, a scene copy
// with all the detail a print shows. Nobody waits for one: the library's list has
// the URLs of those that are ready, the image itself shows for the rest, and the
// missing ones are made afterwards, one image at a time, once nobody has opened a
// library or uploaded to one for a while.
//
// They live in the space's thumbnails/ folder: a cache, safe to delete, that goes
// with the space. A copy's name carries the size and modification time of its
// image, so an image replaced by hand gets new ones. The thumbnail comes last: with
// it there, an image without a scene copy is one that is better off without.

/** Part of every name: raise it when server/makeThumbnail.ts changes what it makes. */
const VERSION = 2
const NAME = /^[0-9a-f]{32}-\d+-\d+-\d+(-panel|-scene)?\.webp$/
/** How the names of an image's copies end. A panel-only thumbnail would not look like the image on a wall. */
const COPY = { thumbnail: '.webp', panelOnly: '-panel.webp', scene: '-scene.webp' }
const ENDING = /(-panel|-scene)?\.webp(\.part)?$/
/** The exit code of server/makeThumbnail.ts when sharp cannot be loaded. */
const NO_SHARP = 3
/** Free memory it takes to start one, in bytes: well over the most one uses. Short of it, they wait. */
const MIN_FREE = 400 * 1024 * 1024
const LOW_MEMORY_PAUSE = 30_000
/** How long one may take, on a slow machine with other things to do. */
const TIMEOUT_MS = 120_000

/** Runs server/makeThumbnail.ts at the lowest priority: 'made' and what it said, 'failed', or 'no-sharp' when it never can. */
const make = (from: string, thumbnail: string, scene: string) =>
  Effect.callback<{ result: 'made' | 'failed' | 'no-sharp'; said: string; why: string }>((resume) => {
    const script = path.join(import.meta.dirname, 'makeThumbnail.ts')
    const child = execFile(
      process.execPath,
      [script, from, thumbnail, scene],
      { timeout: TIMEOUT_MS, killSignal: 'SIGKILL' },
      (error, said, why) =>
        resume(
          Effect.succeed({ result: !error ? 'made' : error.code === NO_SHARP ? 'no-sharp' : 'failed', said, why }),
        ),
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
    /** Adds the URLs of the copies that are ready to a space's whole artwork list, and has the others made. */
    readonly addTo: (space: string, images: LibraryImage[]) => Effect.Effect<LibraryImage[]>
    /** A thumbnail's or scene copy's bytes, always WebP. */
    readonly read: (space: string, thumbnail: string) => Effect.Effect<Uint8Array, NotFound>
  }
>()('server/Thumbnails') {
  static readonly layer = Layer.effect(
    Thumbnails,
    Effect.gen(function* () {
      const files = yield* FileSystem.FileSystem
      const fs = fatalFileSystem(files)
      const spaces = yield* Spaces
      const { thumbnailsAfter, thumbnails } = yield* ServerConfig
      const queue = yield* Queue.unbounded<{ image: string; copies: string }>()
      /** Copies waiting, being made, or that cannot be made of the image as it is (until the server restarts). */
      const known = new Set<string>()
      let available = thumbnails
      /** When a library was last opened or uploaded to. */
      let busyAt = 0

      const folder = (space: string) => path.join(spaces.spaceDir(space), 'thumbnails')

      const makeNext = Effect.gen(function* () {
        const { image, copies } = yield* Queue.take(queue)
        for (let wait; (wait = busyAt + thumbnailsAfter - Date.now()) > 0;) yield* Effect.sleep(wait)
        if (!available) return
        while (os.freemem() < MIN_FREE) yield* Effect.sleep(LOW_MEMORY_PAUSE)
        // Not recursive: a space deleted meanwhile must not come back as an empty folder.
        yield* files.makeDirectory(path.dirname(copies)).pipe(Effect.ignore)
        // Renamed into place, so half a copy never has its final name.
        const thumbnail = `${copies}${COPY.thumbnail}.part`
        const scene = `${copies}${COPY.scene}.part`
        const { result, said, why } = yield* make(image, thumbnail, scene)
        if (result === 'made') {
          if (said.includes('scene')) yield* files.rename(scene, copies + COPY.scene)
          yield* files.rename(thumbnail, copies + (said.includes('panel') ? COPY.panelOnly : COPY.thumbnail))
          known.delete(copies)
          return
        }
        yield* files.remove(thumbnail, { force: true })
        yield* files.remove(scene, { force: true })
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
              const name = `${key}-${stat.size}-${Math.max(0, changed)}-${VERSION}`
              current.add(name)
              const url = (copy: string) => `/api/spaces/${space}/thumbnails/${name}${copy}`
              if (kept.has(name + COPY.panelOnly)) return { ...img, thumbnail: url(COPY.panelOnly) }
              if (kept.has(name + COPY.thumbnail))
                return {
                  ...img,
                  thumbnail: url(COPY.thumbnail),
                  scene: kept.has(name + COPY.scene) ? url(COPY.scene) : img.url,
                }
              const copies = path.join(dir, name)
              if (available && !known.has(copies)) {
                known.add(copies)
                yield* Queue.offer(queue, { image, copies })
              }
              return img
            }),
            { concurrency: 16 },
          )
          // Those of images replaced, renamed or deleted.
          for (const name of kept)
            if (!current.has(name.replace(ENDING, '')))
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
