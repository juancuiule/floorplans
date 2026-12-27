import { defineConfig } from 'vite'

// The production server as two files instead of the thousand modules it is made
// of, which take most of its start and memory: dist-server/main.mjs, with our
// code, and packages.mjs. `pnpm dev`, the tests and the scripts run server/*.ts.
//
// The bundle sits one folder below the project, like server/, so paths from
// import.meta.dirname to the project still hold. A program the server runs from
// a file of its own needs its own entry in `input`, and a native package goes in
// `ssr.external` and in package.json's dependencies, which the image installs.

export default defineConfig({
  publicDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: true,
    target: 'node22',
    outDir: 'dist-server',
    sourcemap: true,
    rolldownOptions: {
      input: { main: 'server/main.ts' },
      output: {
        entryFileNames: '[name].mjs',
        chunkFileNames: '[name].mjs',
        codeSplitting: { groups: [{ name: 'packages', test: /node_modules/ }] },
      },
    },
  },
  plugins: [
    {
      // Node keeps the source maps it reads in memory, and the packages' is 4 MB.
      // Ours stays: it makes stack traces point at server/*.ts.
      name: 'no-packages-map',
      generateBundle(_options, bundle) {
        delete bundle['packages.mjs.map']
        const packages = bundle['packages.mjs']
        if (packages?.type === 'chunk') packages.code = packages.code.replace(/\n\/\/# sourceMappingURL=.*\s*$/, '\n')
      },
    },
  ],
})
