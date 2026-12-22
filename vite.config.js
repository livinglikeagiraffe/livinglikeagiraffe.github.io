import { roomLayer } from './shared/room-layers.mjs'
import { defineConfig } from 'vite'
import path from 'node:path'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
export default defineConfig({
  root: 'web',
  plugins: [
    {
      name: 'visitor-room-layers',
      generateBundle() {
        const dir = new URL('./web/public/data/', import.meta.url)
        for (const file of readdirSync(dir)) {
          if (!/^[a-f0-9]{64}\.glb$/.test(file)) continue
          const bytes = readFileSync(new URL(file, dir))
          const doc = JSON.parse(
            bytes.subarray(20, 20 + bytes.readUInt32LE(12)),
          )
          const emit = (suffix, source) =>
            this.emitFile({
              type: 'asset',
              fileName: 'data/' + file.slice(0, -4) + suffix,
              source,
            })
          emit('.base.glb', roomLayer(bytes, null))
          for (const i of doc.asset.extras?.tiles?.keys() ?? []) {
            emit('.tile-' + i + '.webp', roomLayer(bytes, 'tile-' + i))
          }
          for (const node of doc.nodes) {
            if (!node.extras?.roomLight) continue
            const id = node.extras.roomId
            emit('.' + id + '.webp', roomLayer(bytes, id))
          }
        }
      },
    },
    {
      name: 'studio-biped-sample',
      generateBundle() {
        const model = new URL(
          './assets-source/characters/riragi-clay/riragi-biped.glb',
          import.meta.url,
        )
        if (!existsSync(model)) return
        this.emitFile({
          type: 'asset',
          fileName: 'api/admin/characters/files/riragi-biped.glb',
          source: readFileSync(model),
        })
      },
    },
  ],
  server: {
    fs: {
      strict: true,
      allow: [path.resolve('web'), path.resolve('node_modules')],
      deny: ['.env*', '*.blend', '**/.world/**'],
    },
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // Babylon loads meshoptimizer's classic script through a script element.
        // Pages serves .cjs with a non-JavaScript MIME type and nosniff.
        assetFileNames: (asset) =>
          asset.names?.includes('meshopt_decoder.cjs')
            ? 'assets/[name]-[hash].js'
            : 'assets/[name]-[hash][extname]',
      },
    },
  },
})
