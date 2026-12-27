// @vitest-environment node
import { build, type Rolldown } from 'vite'
import { beforeAll, expect, it } from 'vitest'

// What the built HTML asks for (vite.config.ts), counted on a real build.

let output: Rolldown.RolldownOutput['output']
beforeAll(async () => {
  ;({ output } = (await build({ logLevel: 'silent', build: { write: false } })) as Rolldown.RolldownOutput)
}, 60_000)

const chunk = (name: string) => output.find((f) => f.type === 'chunk' && f.name === name) as Rolldown.OutputChunk

it('asks for the 3D app’s files from the HTML of a home, and links none of them on other pages', () => {
  const page = output.find((f) => f.fileName === 'index.html') as Rolldown.OutputAsset
  const html = String(page.source)
  const script = html.match(/<script>([^]*?)<\/script>/)!
  const files = JSON.parse(script[1].match(/(\[[^\]]*\])\)$/)![1]) as string[]

  const app = chunk('App')
  const entry = output.find((f) => f.type === 'chunk' && f.isEntry) as Rolldown.OutputChunk
  const code = [app.fileName, ...app.imports.filter((f) => f !== entry.fileName)]
  for (const f of code) expect(files).toContain(`/${f}`)
  expect(files.some((f) => /\/App-.*\.css$/.test(f))).toBe(true)

  // Before the stylesheets, which would hold it back.
  expect(script.index).toBeLessThan(html.indexOf('rel="stylesheet"'))
  const rest = html.replace(script[0], '')
  for (const f of files) if (!entry.imports.includes(f.slice(1))) expect(rest).not.toContain(f)
  for (const name of ['App', 'three']) expect(entry.imports).not.toContain(chunk(name).fileName)
})

it('keeps the libraries in files that change only with them: none has or imports our code', () => {
  const libraries = [chunk('react'), chunk('three'), chunk('rolldown-runtime')]
  const names = libraries.map((c) => c.fileName)
  for (const c of libraries) {
    expect(c.moduleIds.filter((id) => id.includes('/src/'))).toEqual([])
    for (const f of c.imports) expect(names).toContain(f)
  }
  expect(chunk('App').moduleIds.filter((id) => id.includes('/node_modules/'))).toEqual([])
})
