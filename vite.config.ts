import react from '@vitejs/plugin-react'
import path from 'node:path'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import { devApi } from './server/devServer.ts'
import { createApi } from './server/node.ts'
import { ID } from './server/storage.ts'
import { LAYOUT_SLUG } from './src/model/layoutNames.ts'
import { askEarly } from './src/project/early.ts'

/**
 * Writes askEarly() into the built index.html, with the files of the 3D app.
 * Only the build: the dev server watches layouts from when the app runs, so a
 * layout read before that could miss a hand edit.
 */
function earlyRequests(): Plugin {
  return {
    name: 'floorplan-early-requests',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle = {}, chunk: entry }) {
        const files = new Set<string>()
        const add = (name: string) => {
          const chunk = bundle[name]
          // The entry is in the HTML already.
          if (chunk?.type !== 'chunk' || name === entry?.fileName || files.has(`/${name}`)) return
          files.add(`/${name}`)
          chunk.viteMetadata?.importedCss.forEach((css) => files.add(`/${css}`))
          chunk.imports.forEach(add)
        }
        const app = Object.values(bundle).find((c) => c.type === 'chunk' && c.facadeModuleId?.endsWith('/src/App.tsx'))
        if (!app) this.error('No chunk for src/App.tsx: its files cannot be asked for early')
        add(app.fileName)
        const script = `(${askEarly})(location.search, ${ID}, ${LAYOUT_SLUG}, ${JSON.stringify([...files])})`
        // Before the stylesheets: a script after one waits for it.
        return html.replace('</title>', (end) => `${end}\n    <script>${script}</script>`)
      },
    },
  }
}

export default defineConfig(async ({ mode }) => {
  // FLOORPLAN_DATA is the folder with everyone's spaces (default storage/, git-ignored).
  const env = loadEnv(mode, process.cwd(), 'FLOORPLAN_')
  const dataDir = path.resolve(env.FLOORPLAN_DATA || 'storage')
  const api = await createApi({ dataDir, templatesDir: path.resolve('examples') })
  return {
    plugins: [react(), devApi(api, dataDir), earlyRequests()],
    build: {
      rolldownOptions: {
        output: {
          // Libraries apart from our code, so a browser keeps them after a deploy. React has
          // its own file: every page needs it, and only the 3D app needs the rest.
          codeSplitting: {
            groups: [
              { name: 'react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 2 },
              { name: 'three', test: /[\\/]node_modules[\\/]/, priority: 1 },
            ],
          },
        },
      },
    },
  }
})
