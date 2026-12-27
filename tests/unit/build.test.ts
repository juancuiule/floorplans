// @vitest-environment node
import { build, type Rolldown } from 'vite'
import { expect, it } from 'vitest'

// What the built HTML asks for (vite.config.ts), counted on a real build.

it('asks for the 3D app’s files from the HTML of a home, and links none of them on other pages', async () => {
  const { output } = (await build({ logLevel: 'silent', build: { write: false } })) as Rolldown.RolldownOutput
  const page = output.find((f) => f.fileName === 'index.html') as Rolldown.OutputAsset
  const html = String(page.source)
  const script = html.match(/<script>([^]*?)<\/script>/)!
  const files = JSON.parse(script[1].match(/(\[[^\]]*\])\)$/)![1]) as string[]

  const app = output.find((f) => f.type === 'chunk' && f.name === 'App') as Rolldown.OutputChunk
  const entry = output.find((f) => f.type === 'chunk' && f.isEntry) as Rolldown.OutputChunk
  const code = [app.fileName, ...app.imports.filter((f) => f !== entry.fileName)]
  for (const f of code) expect(files).toContain(`/${f}`)
  expect(files.some((f) => /\/App-.*\.css$/.test(f))).toBe(true)

  // Before the stylesheets, which would hold it back.
  expect(script.index).toBeLessThan(html.indexOf('rel="stylesheet"'))
  const rest = html.replace(script[0], '')
  for (const f of files) expect(rest).not.toContain(f)
  expect(entry.imports).not.toContain(app.fileName)
}, 60_000)
