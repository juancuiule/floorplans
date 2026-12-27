// @vitest-environment node
import { mkdtempSync, promises as fs, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NodeFileSystem, NodePath } from '@effect/platform-node'
import { Effect, FileSystem, Layer, ManagedRuntime } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServerConfig } from '../../server/config'
import { mapFew, rememberFacts } from '../../server/fileFacts'
import { Layouts } from '../../server/layouts'
import { Spaces } from '../../server/storage'

// Listing layouts and plans remembers what it found in each file. These tests
// count the files read, and edit files behind the server's back.

let root: string
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'floorplan-facts-'))
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

/** Moves the server's clock on, so files just written count as left alone. */
const later = (ms = 60_000) => {
  const now = Date.now()
  vi.spyOn(Date, 'now').mockReturnValue(now + ms)
}

/** The disk's clock can take a few ms to move on; `later` skips the wait the server relies on. */
const tick = () => new Promise((r) => setTimeout(r, 30))

describe('rememberFacts', () => {
  const setup = () => {
    const reads: string[] = []
    const facts = rememberFacts((file) =>
      Effect.promise(async () => {
        reads.push(path.basename(file))
        return await fs.readFile(file, 'utf8')
      }),
    )
    const at = (name: string) => path.join(root, name)
    const look = async (...names: string[]) => (await Effect.runPromise(facts(names.map(at)))).map((f) => f && f.facts)
    return { reads, at, look }
  }

  it('reads a file once until it changes, and only the one that changed', async () => {
    const { reads, at, look } = setup()
    await fs.writeFile(at('a'), 'one')
    await fs.writeFile(at('b'), 'two')
    later()
    expect(await look('a', 'b')).toEqual(['one', 'two'])
    expect(await look('b', 'a')).toEqual(['two', 'one'])
    expect(reads.sort()).toEqual(['a', 'b'])
    await tick()
    await fs.writeFile(at('b'), 'three')
    expect(await look('a', 'b')).toEqual(['one', 'three'])
    expect(reads).toEqual(['a', 'b', 'b'])
  })

  it('sees every one of many edits of the same size, made as fast as possible', async () => {
    const { at, look } = setup()
    await fs.writeFile(at('a'), '099')
    for (let i = 100; i < 300; i++) {
      // In place: emptying a file first makes some disks flush it, which takes long.
      await fs.writeFile(at('a'), String(i), { flag: 'r+' })
      expect(await look('a')).toEqual([String(i)])
    }
  })

  it('sees an edit of the same size that puts the old time back', async () => {
    const { reads, at, look } = setup()
    await fs.writeFile(at('a'), 'one')
    const { atime, mtime } = await fs.stat(at('a'))
    later()
    await look('a')
    await look('a')
    expect(reads).toHaveLength(1)
    await tick()
    await fs.writeFile(at('a'), 'two')
    await fs.utimes(at('a'), atime, mtime)
    expect(await look('a')).toEqual(['two'])
  })

  it('does not remember a file that changed moments ago, or that says it changes in the future', async () => {
    const { reads, at, look } = setup()
    await fs.writeFile(at('a'), 'one')
    await look('a')
    await look('a')
    expect(reads).toHaveLength(2)
    later(-60_000)
    await look('a')
    await look('a')
    expect(reads).toHaveLength(4)
  })

  it('answers null for a missing file, and notices it coming back', async () => {
    const { at, look } = setup()
    await fs.writeFile(at('a'), 'one')
    later()
    await look('a')
    await tick()
    await fs.rm(at('a'))
    expect(await look('a', 'never')).toEqual([null, null])
    await fs.writeFile(at('a'), 'two')
    expect(await look('a')).toEqual(['two'])
  })

  it('does not hold on to very long facts', async () => {
    const { reads, at, look } = setup()
    await fs.writeFile(at('a'), 'x'.repeat(5000))
    later()
    await look('a')
    await look('a')
    expect(reads).toHaveLength(2)
  })
})

describe('mapFew', () => {
  it('keeps the order and runs only a few at a time', async () => {
    let running = 0
    let most = 0
    const out = await mapFew([...Array(50).keys()], async (i) => {
      most = Math.max(most, ++running)
      await new Promise((r) => setTimeout(r, i % 3))
      running--
      return i * 2
    })
    expect(out).toEqual([...Array(50).keys()].map((i) => i * 2))
    expect(most).toBe(8)
  })
})

describe('listing layouts and plans', () => {
  it('reads each file once, then only what changed', async () => {
    const reads: string[] = []
    const counted = Layer.effect(
      FileSystem.FileSystem,
      Effect.map(FileSystem.FileSystem, (real) => ({
        ...real,
        readFileString: (file: string, encoding?: string) => {
          reads.push(path.basename(file))
          return real.readFileString(file, encoding)
        },
      })),
    ).pipe(Layer.provide(NodeFileSystem.layer))
    const rt = ManagedRuntime.make(
      Layouts.layer.pipe(
        Layer.provideMerge(Spaces.layer),
        Layer.provide(
          Layer.mergeAll(
            counted,
            NodePath.layer,
            ServerConfig.layerFromValues({ dataDir: root, templatesDir: path.resolve('examples') }),
          ),
        ),
      ),
    )
    const spaces = rt.runSync(Spaces)
    const layouts = rt.runSync(Layouts)
    await rt.runPromise(spaces.createSpace('Test', 's1'))
    for (const name of ['One', 'Two', 'Three']) await rt.runPromise(spaces.createPlan('s1', { template: 'loft', name }))
    for (let i = 1; i <= 20; i++) await rt.runPromise(layouts.create('s1', 'one', { name: `Layout ${i}` }))
    later()

    const listLayouts = () => rt.runPromise(layouts.list('s1', 'one'))
    const first = await listLayouts()
    expect(first.map((l) => l.name)).toEqual(['Current', ...Array.from({ length: 20 }, (_, i) => `Layout ${i + 1}`)])
    reads.length = 0
    expect(await listLayouts()).toEqual(first)
    expect(reads).toEqual([])
    const file = path.join(spaces.layoutsDir('s1', 'one'), 'decor.layout-7.json')
    await fs.utimes(file, 1_700_000_000, 1_700_000_000.0009)
    expect((await listLayouts()).find((l) => l.slug === 'layout-7')?.updated).toBe('2023-11-14T22:13:20.000Z')
    reads.length = 0
    await fs.writeFile(file, JSON.stringify({ name: 'By hand', items: [1, 2] }))
    expect((await listLayouts()).find((l) => l.slug === 'layout-7')).toMatchObject({ name: 'By hand', items: 2 })
    expect(reads).toEqual(['decor.layout-7.json'])

    const plans = await rt.runPromise(spaces.plans('s1'))
    reads.length = 0
    expect(await rt.runPromise(spaces.plans('s1'))).toEqual(plans)
    expect(reads).toEqual([])
    const plan = JSON.parse(await fs.readFile(spaces.planFile('s1', 'two'), 'utf8'))
    await fs.writeFile(spaces.planFile('s1', 'two'), JSON.stringify({ ...plan, name: 'By hand' }))
    expect((await rt.runPromise(spaces.plans('s1'))).find((l) => l.id === 'two')?.name).toBe('By hand')
    expect(reads).toEqual(['two.plan.json'])
    await rt.dispose()
  })
})
