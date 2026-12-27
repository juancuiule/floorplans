import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

// pnpm start: runs the server pnpm build made (vite.server.config.ts), and says so
// when there is none or when it was made from other sources than the ones here.

const dir = path.resolve(import.meta.dirname, '../dist-server')
const main = path.join(dir, 'main.mjs')
if (!existsSync(main)) {
  console.error('No server in dist-server/: run pnpm build first.')
  process.exit(1)
}

/** The first source file that is not what the bundle was made from, according to its source map. */
function changedSource() {
  const { sources, sourcesContent } = JSON.parse(readFileSync(`${main}.map`, 'utf8'))
  return sources.find((source, i) => {
    const file = path.resolve(dir, source)
    return !existsSync(file) || readFileSync(file, 'utf8') !== sourcesContent[i]
  })
}

const changed = existsSync(`${main}.map`) && changedSource()
if (changed)
  console.warn(
    `The server in dist-server/ is out of date (${path.relative('.', path.resolve(dir, changed))} changed): run pnpm build.`,
  )

await import(main)
