import { type BigIntStats, promises as fs } from 'node:fs'
import { Effect } from 'effect'

// The listings (a plan's layouts, a space's plans) show a few facts from inside
// each file. They are remembered here, so listing again only reads the files
// that changed. There is nothing on disk to keep in step: a file edited by hand
// is noticed by its size, inode and times.

/** How many files one listing looks at in one go: more would keep a save waiting behind them. */
const AT_ONCE = 8

/**
 * How long a file must have been left alone before its facts are remembered.
 * Two edits closer together than the disk's clock ticks can carry the same time
 * (and size), so until then the file is read again on every listing. The longest
 * tick in use is 2 s, on FAT disks.
 */
const SETTLED_MS = 3000

/** Files remembered at most, over all spaces; the ones that have been there longest go first. */
const MAX_FILES = 10_000

/** Facts longer than this (someone pasted a novel as the name) are not remembered. */
const MAX_FACTS_LENGTH = 1000

/** `Promise.all(items.map(run))`, but only a few running at a time. */
export async function mapFew<A, B>(items: readonly A[], run: (item: A) => Promise<B>): Promise<B[]> {
  const out = new Array<B>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await run(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, worker))
  return out
}

const missing = (e: NodeJS.ErrnoException) => {
  if (e.code === 'ENOENT') return null
  throw e
}

/** A folder's file names; none when there is no folder. */
export const namesIn = async (dir: string) => (await fs.readdir(dir).catch(missing)) ?? []

/** Times to the nanosecond, and milliseconds cut off like Effect's FileSystem does, not rounded. */
const statOf = (file: string) => fs.stat(file, { bigint: true })

/** When a file last changed, in ms; 0 when that cannot be told. */
export const changedAt = (file: string) =>
  statOf(file).then(
    (s) => s.mtime.getTime(),
    () => 0,
  )

export interface FileFacts<T> {
  facts: T
  /** When the file last changed, in ms. */
  changed: number
}

/**
 * Remembers what `read` finds in a file until the file changes. The answer has
 * an entry per file, in order; null for one that is not there.
 *
 * An edit always changes the inode's change time (ctime), which unlike mtime
 * cannot be set back by the tool that made it. The file is looked at before it
 * is read, so an edit in between is noticed the next time.
 */
export function rememberFacts<T>(read: (file: string) => Effect.Effect<T>) {
  const known = new Map<string, { stats: BigIntStats; facts: T }>()

  const unchanged = (a: BigIntStats, b: BigIntStats) =>
    a.ctimeNs === b.ctimeNs && a.mtimeNs === b.mtimeNs && a.size === b.size && a.ino === b.ino

  const keep = (file: string, stats: BigIntStats, facts: T) => {
    known.delete(file)
    if (JSON.stringify(facts).length > MAX_FACTS_LENGTH) return
    if (known.size >= MAX_FILES) known.delete(known.keys().next().value!)
    known.set(file, { stats, facts })
  }

  return Effect.fnUntraced(function* (files: readonly string[]) {
    const now = Date.now()
    const stats = yield* Effect.promise(() => mapFew(files, (file) => statOf(file).catch(missing)))
    return yield* Effect.forEach(
      files,
      (file, i): Effect.Effect<FileFacts<T> | null> => {
        const s = stats[i]
        if (!s) return Effect.succeed(null)
        const changed = s.mtime.getTime()
        const before = known.get(file)
        if (before && unchanged(before.stats, s)) return Effect.succeed({ facts: before.facts, changed })
        return Effect.map(read(file), (facts) => {
          if (now - Number(s.ctimeMs) > SETTLED_MS) keep(file, s, facts)
          return { facts, changed }
        })
      },
      { concurrency: AT_ONCE },
    )
  })
}
