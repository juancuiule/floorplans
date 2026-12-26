// Saving a layout: a debounced writer that knows what is on disk.
//
// The store hands it the serialized layout after every change. It writes once
// the changes pause, skips writes that would put back what is already on disk
// (a cancelled drag, an undo to the saved state) and remembers what it wrote,
// so the file watcher's echo of this tab's own save is not mistaken for an
// edit made somewhere else.
//
// Writes go one at a time, always the latest state: a slow one can never land
// on top of a newer one. One that fails is tried again, waiting longer each
// time, until it is on disk or something else is loaded.

export interface Unsaved<T> {
  body: string
  target: T
}

export interface WriteOptions {
  /** An earlier write failed: what is on disk now is not known. */
  retry: boolean
  /** The page is going away: the request should outlive it if it can. */
  leaving: boolean
}

export interface SaverOptions<T> {
  /** Writes `body` to `target`; rejects when it is not known to be written. */
  write: (body: string, target: T, opts: WriteOptions) => Promise<void>
  delayMs?: number
  /** Changes have been waiting too long to be saved (true), or are all saved again (false). */
  onLate?: (late: boolean) => void
  /** `target` has what the layout was last changed to, or an earlier state of it with the rest to follow. */
  onSaved?: (target: T) => void
  /** A write failed; `unsaved` is what will be tried next. */
  onFailed?: (unsaved: Unsaved<T>, error: unknown) => void
}

export interface Saver<T> {
  /** The file on disk now has `body` (it was just loaded or renamed), as `text` exactly. Cancels a pending write. */
  synced(body: string, text?: string): void
  /** The layout changed to `body`: write it to `target` once changes pause, unless it is what is on disk. */
  change(body: string, target: T): void
  /** Writes what is pending now; resolves once it is written (true) or could not be (false; it is tried again later). */
  flush(opts?: { leaving?: boolean }): Promise<boolean>
  /** After a failed write: tries again now instead of waiting. */
  retry(): void
  /** Drops a pending change without writing it. */
  cancel(): void
  /** Resolves when no write is on its way. */
  idle(): Promise<void>
  /** Runs `task` while no write is on its way, and starts none until it ends. */
  alone<R>(task: () => Promise<R>): Promise<R>
  /** What is not known to be on disk yet, if anything. */
  unsaved(): Unsaved<T> | null
  /** Whether `text` read from disk is something this saver wrote (or loaded) itself. */
  isOwn(text: string): boolean
  /** Every text the file may have without anyone else having changed it: as it was loaded, and what was written since. */
  known(): string[]
}

const FIRST_RETRY_MS = 1000
const MAX_RETRY_MS = 30_000
/** A write that takes longer than this is as good as failed to the person waiting for it. */
const LATE_MS = 5000

export function createSaver<T>({ write, delayMs = 400, onLate, onSaved, onFailed }: SaverOptions<T>): Saver<T> {
  /** The file's content, or null when a failed write left it unknown. */
  let onDisk: string | null = ''
  /** The file's text when last known: a hand edit may have formatted it its own way. */
  let confirmed = ''
  let wanted: Unsaved<T> | null = null
  /** The write (or alone() task) on its way. */
  let busy: Promise<void> | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let failures = 0
  let late = false
  /** Bodies written recently: the watcher may report them after a newer write. */
  const written: string[] = []

  const setLate = (value: boolean) => {
    if (late === value) return
    late = value
    onLate?.(value)
  }

  const schedule = (ms: number) => {
    clearTimeout(timer)
    timer = setTimeout(() => void save(), ms)
  }

  const cancel = () => {
    clearTimeout(timer)
    wanted = null
    failures = 0
    setLate(false)
  }

  /** Starts the pending write unless one is on its way; that one starts the next when it ends. */
  const save = (leaving = false): Promise<void> => {
    if (busy) return busy
    clearTimeout(timer)
    const now = wanted
    if (!now) return Promise.resolve()
    if (written.at(-1) !== now.body) written.push(now.body)
    if (written.length > 8) written.shift()
    const slow = setTimeout(() => setLate(true), LATE_MS)
    const run = async () => {
      let error: unknown
      let ok = true
      try {
        await write(now.body, now.target, { retry: failures > 0, leaving })
      } catch (e) {
        ok = false
        error = e
      }
      clearTimeout(slow)
      busy = null
      onDisk = ok ? now.body : null
      if (ok) {
        confirmed = now.body
        failures = 0
        onSaved?.(now.target)
        if (wanted?.body === now.body && wanted.target === now.target) wanted = null
        setLate(false)
        // Changed while this was being written: that waited long enough.
        if (wanted) schedule(0)
      } else if (wanted) {
        schedule(Math.min(FIRST_RETRY_MS * 2 ** failures++, MAX_RETRY_MS))
        setLate(true)
        onFailed?.(wanted, error)
      }
    }
    busy = run()
    return busy
  }

  const idle = async () => {
    while (busy) await busy
  }

  return {
    synced(body, text = body) {
      cancel()
      onDisk = body
      confirmed = text
    },
    change(body, target) {
      if (!busy && body === onDisk) {
        cancel()
        onSaved?.(target)
        return
      }
      wanted = { body, target }
      // A failed write already has its next try planned, and it takes the latest.
      if (!busy && !failures) schedule(delayMs)
    },
    async flush({ leaving = false } = {}) {
      while (busy || wanted) {
        if (busy) await idle()
        else {
          await save(leaving)
          if (failures) return false
        }
      }
      return true
    },
    retry() {
      if (failures) void save()
    },
    cancel,
    idle,
    async alone(task) {
      await idle()
      const running = task()
      const turn = running.then(
        () => {},
        () => {},
      )
      busy = turn
      try {
        return await running
      } finally {
        if (busy === turn) busy = null
        if (wanted) schedule(failures ? FIRST_RETRY_MS : delayMs)
      }
    },
    unsaved: () => wanted,
    isOwn(text) {
      return text === onDisk || written.includes(text)
    },
    known: () => [confirmed, ...written],
  }
}
