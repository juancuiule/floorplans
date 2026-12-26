import type { Unsaved } from './persistence'

// Edits the server does not have yet, kept in this browser so that closing the
// page, losing the connection or a failed last write does not lose them: one
// unsaved copy per layout, taken up again the next time the layout opens.
//
// It remembers which versions of the file it was made on. If the file has any
// other content by then, someone changed it since, and the copy must not
// replace it (src/decor/store.ts keeps it as a layout of its own instead).

interface UnsavedCopy {
  body: string
  /** Hashes of the texts the file may have had when this was kept. */
  madeOn: string[]
}

/** Which layout: null is the plan's main one. */
type Slug = string | null

export function createUnsavedCopies(space: string | null, plan: string) {
  const keyOf = (slug: Slug) => `floorplan.unsaved:${space}/${plan}/${slug ?? ''}`
  /** What this page kept, by key: it never removes a copy another tab put there since. */
  const mine = new Map<string, string>()

  return {
    /** Keeps `body`; false when the browser would not (storage full or blocked). */
    keep({ body, target }: Unsaved<Slug>, known: string[]): boolean {
      const key = keyOf(target)
      const entry = JSON.stringify({ body, madeOn: known.map(hash) } satisfies UnsavedCopy)
      try {
        localStorage.setItem(key, entry)
        mine.set(key, entry)
        return true
      } catch {
        return false
      }
    },

    /** The unsaved copy of a layout, and whether the file (`text`) is still a version it was made on. */
    find(slug: Slug, text: string): { body: string; upToDate: boolean } | null {
      const key = keyOf(slug)
      try {
        const entry = localStorage.getItem(key)
        if (!entry) return null
        mine.set(key, entry)
        const { body, madeOn } = JSON.parse(entry) as UnsavedCopy
        return { body, upToDate: madeOn.includes(hash(text)) }
      } catch {
        return null
      }
    },

    /** The layout is saved, or gone: drops the copy this page kept or found. */
    drop(slug: Slug) {
      const key = keyOf(slug)
      if (!mine.has(key)) return
      try {
        if (localStorage.getItem(key) === mine.get(key)) localStorage.removeItem(key)
      } catch {
        /* storage blocked: nothing was kept */
      }
      mine.delete(key)
    },
  }
}

/** A 53-bit hash (cyrb53), with the length: enough to tell versions of one file apart without keeping them. */
function hash(text: string): string {
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return `${text.length}:${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`
}
