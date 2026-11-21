/**
 * The whiteboard page of Appbuilder Personal as a bundle of its own: dist/whiteboard/index.html (one file, Excalidraw
 * inside) plus dist/whiteboard/fonts (Excalidraw's fonts, served by the local server so nothing comes from a CDN).
 * Run after the main build (`npm run build` does both): the main build empties dist/.
 */
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'
import path from 'node:path'
import fs from 'node:fs'

const here = import.meta.dirname
const out = path.resolve(here, 'dist', 'whiteboard')

/** Excalidraw's own fonts next to the page: it loads them from EXCALIDRAW_ASSET_PATH + 'fonts/' */
function excalidrawFonts(): Plugin {
  return {
    name: 'appbuilder-excalidraw-fonts',
    closeBundle() {
      const from = path.resolve(here, 'node_modules', '@excalidraw', 'excalidraw', 'dist', 'prod', 'fonts')
      fs.cpSync(from, path.join(out, 'fonts'), { recursive: true })
    },
  }
}

/**
 * Excalidraw falls back to a public CDN (esm.sh) for a font it does not find next to the page. The product never
 * asks the internet for anything while drawing: the fallback is pointed at this server too. The build fails when the
 * address is not found any more (a new Excalidraw version), so the CDN cannot come back unnoticed.
 */
function noFontCdn(): Plugin {
  let replaced = 0
  return {
    name: 'appbuilder-excalidraw-no-font-cdn',
    enforce: 'pre',
    transform(code, id) {
      if (!id.includes('@excalidraw') || !code.includes('https://esm.sh/')) return null
      replaced++
      return { code: code.split('`https://esm.sh/').join('`${window.location.origin}/whiteboard/_none/'), map: null }
    },
    generateBundle(_o, bundle) {
      if (!replaced) this.error('Excalidraw\'s font fallback address was not found: check how this version loads fonts (vite.whiteboard.config.ts).')
      for (const f of Object.values(bundle)) {
        const text = f.type === 'chunk' ? f.code : typeof f.source === 'string' ? f.source : ''
        if (text.includes('esm.sh')) this.error(`The whiteboard bundle still names the CDN esm.sh (${f.fileName}).`)
      }
    },
  }
}

export default defineConfig({
  root: path.resolve(here, 'src', 'whiteboard'),
  base: '/whiteboard/',
  plugins: [noFontCdn(), react(), viteSingleFile(), excalidrawFonts()],
  resolve: { alias: { '@': path.resolve(here, 'src') } },
  define: { 'process.env.IS_PREACT': JSON.stringify('false') },
  build: { outDir: out, emptyOutDir: true, chunkSizeWarningLimit: 20_000 },
})
