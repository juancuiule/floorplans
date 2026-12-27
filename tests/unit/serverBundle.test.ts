// @vitest-environment node
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { build } from 'vite'
import { afterAll, beforeAll, expect, it } from 'vitest'

// The production server's bundle (vite.server.config.ts), made in a temporary
// folder laid out like the image: dist-server/, dist/ and examples/, no packages.

let root: string
let main: string

beforeAll(async () => {
  root = mkdtempSync(path.join(tmpdir(), 'floorplan-bundle-'))
  const outDir = path.join(root, 'dist-server')
  main = path.join(outDir, 'main.mjs')
  await build({ configFile: 'vite.server.config.ts', logLevel: 'error', build: { outDir, emptyOutDir: true } })
  symlinkSync(path.resolve('examples'), path.join(root, 'examples'))
}, 60_000)

afterAll(() => rmSync(root, { recursive: true, force: true }))

/** The bundled server in `cwd`, and all it prints. */
function start(cwd: string, port: number) {
  const child = spawn(process.execPath, ['--enable-source-maps', main], {
    cwd,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', FLOORPLAN_DATA: path.join(root, 'data') },
  })
  let printed = ''
  child.stdout.on('data', (d) => (printed += d))
  child.stderr.on('data', (d) => (printed += d))
  const exit = new Promise<number | null>((done) => child.on('close', done))
  return { child, exit, printed: () => printed }
}

const freePort = () =>
  new Promise<number>((done) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo
      s.close(() => done(port))
    })
  })

it('loads two files and nothing from node_modules or server/', () => {
  for (const name of ['main.mjs', 'packages.mjs']) {
    const code = readFileSync(path.join(root, 'dist-server', name), 'utf8')
    const imported = [...code.matchAll(/^(?:import|export)\b[^"';]*?["']([^"']+)["'];?$/gm)].map((m) => m[1])
    expect(imported.length).toBeGreaterThan(0)
    const others = imported.filter((id) => !id.startsWith('node:') && !builtinModules.includes(id))
    expect(others).toEqual(name === 'main.mjs' ? ['./packages.mjs'] : [])
  }
  // A program run from its source file is not in the image: give it an entry in vite.server.config.ts.
  expect(readFileSync(main, 'utf8').match(/["'`][\w./-]+\.ts["'`]/g) ?? []).toEqual([])
})

it('serves the app and the API, and stops when asked', async () => {
  mkdirSync(path.join(root, 'dist'))
  writeFileSync(path.join(root, 'dist/index.html'), '<p>app</p>')
  const port = await freePort()
  const { child, exit, printed } = start(root, port)
  await expect.poll(printed, { timeout: 20_000 }).toContain('floorplan on')
  const get = (url: string) => fetch(`http://127.0.0.1:${port}${url}`, { headers: { connection: 'close' } })
  expect(await (await get('/')).text()).toBe('<p>app</p>')
  expect(await (await get('/api/templates')).json()).not.toEqual([])
  child.kill('SIGTERM')
  await exit
  await expect(get('/')).rejects.toThrow()
}, 30_000)

it('points at the source in stack traces', async () => {
  const { exit, printed } = start(tmpdir(), await freePort())
  expect(await exit).not.toBe(0)
  expect(printed()).toContain('No build in dist/')
  expect(printed()).toMatch(/server\/main\.ts:\d+/)
}, 30_000)
