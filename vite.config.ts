import binaries from './src/chat/ui/liora-models.json' with { type: 'json' }
import { cpSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

// The site's CSP (ADR-007, verbatim; deploy/Caddyfile sends the same string on every response).
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

// vite preview mirrors production, because the e2e suite in CI runs against it (ADR-007). One set
// for every response by default; the opt-in experiment changes the chat document only.
const SECURITY_HEADERS = {
  'Content-Security-Policy': CSP,
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  // In production the edge Caddy sends it. Without it CI would check the Origin the chat's requests
  // carry under other conditions than production (ADR-007: no-referrer and Origin: null).
  'Referrer-Policy': 'no-referrer',
}

const modelOrigin = process.env.VITE_LIORA_MODEL_ORIGIN || ''
if (modelOrigin && (!/^https:\/\/[A-Za-z0-9.-]+$/.test(modelOrigin) && modelOrigin !== 'http://127.0.0.1:4192'
  || new URL(modelOrigin).origin !== modelOrigin)) throw new Error('Invalid public model origin')
const connect = "connect-src 'self'" + (modelOrigin ? ' ' + modelOrigin : '')

// Skip archived rigs and keep large external models out of the Vercel upload.
function publicFiles(): Plugin {
  return {
    name: 'liora-public-assets',
    apply: 'build',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        if (process.env.VITE_LIORA_VOICE === '1') return html
        return html
          .replace(/<button [^>]*data-liora-open[^>]*><\/button>/,
            '<div class="composer__presence" data-composer-presence aria-hidden="true"></div>')
          .replace(/<dialog [^>]*id="liora-room"[^>]*>[\s\S]*?<\/dialog>/, '')
      },
    },
    writeBundle(options) {
      const assets = fileURLToPath(new URL('./public/', import.meta.url))
      const allowed = new Set(['liora-studio.png', 'liora-studio-portrait.png', 'studio-grain.svg', 'studio-boucle.svg'])
      if (!modelOrigin) {
        for (const model of Object.values(binaries)) allowed.add(model.file)
      }
      allowed.add('uk_UA-ukrainian_tts-medium.onnx.txt')
      cpSync(assets, options.dir!, {
        recursive: true,
        filter(path) {
          const [folder, file] = relative(assets, path).split(/[\\/]/)
          if (folder !== 'avatar') return true
          return process.env.VITE_LIORA_VOICE === '1' && (!file || allowed.has(basename(path)))
        },
      })
    },
  }
}

// Keep Emscripten's dynamic bindings inside an isolated, same-origin worker.
// Never allow JavaScript eval or arbitrary blob workers on the chat page.
const speechWorker = 'assets/uk-speech-0.0.8-v2.js'
function isolateSpeechWorker(): Plugin {
  return {
    name: 'liora-speech-worker',
    apply: 'build',
    enforce: 'pre',
    transform(code, id) {
      if (!id.endsWith('/vosk-browser/dist/vosk.js')) return
      const embedded = /createBase64WorkerFactory\('([A-Za-z0-9+/=]+)', null, false\)/.exec(code)
      if (!embedded) throw new Error('Check the embedded Vosk worker format')
      // A cancelled download may leave the worker without an initialised model.
      const source = Buffer.from(embedded[1], 'base64').toString('utf8')
        .replace('this.model.delete();', 'this.model?.delete();')
        .replace('yield fetch(url)', `yield fetch(url, {credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',integrity:'sha256-${binaries.speech.sha256}'})`)
      if (!source.includes('sha256-' + binaries.speech.sha256)) throw new Error('Check the Vosk download implementation')
      this.emitFile({ type: 'asset', fileName: speechWorker, source })
      return code.replace(embedded[0], "function () { return new Worker('/" + speechWorker + "') }")
    },
  }
}

/**
 * The chat's caching in preview, as deploy/Caddyfile does it (spec §10.4):
 * - "/chat" → 308 to "/chat/" (Caddy's file_server); preview alone would serve the landing there;
 * - "/chat/" and "/chat/index.html", with or without a query → Cache-Control: no-store.
 * The request is rewritten to /chat/index.html: that file goes through sirv, which keeps the header,
 * while "/chat/" would go through Vite's HTML fallback and send(), which sets no-cache over it.
 * Registered directly (not returned), so it runs before Vite's own middlewares.
 */
function previewChatNoStore(): Plugin {
  return {
    name: 'liora-preview-no-store',
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value)
        const [path, query] = (req.url ?? '').split(/\?(.*)/s)
        const search = query ? `?${query}` : ''
        if (/^\/assets\/liora-tts\.worker-[\w-]+\.js$/.test(path) && process.env.VITE_LIORA_VOICE === '1') {
          res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; " + connect)
        }
        if (path === '/' + speechWorker && process.env.VITE_LIORA_VOICE === '1') {
          res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-eval'; " + connect)
        }
        if (path === '/chat') {
          res.statusCode = 308
          res.setHeader('Location', `/chat/${search}`)
          res.setHeader('Cache-Control', 'no-store')
          res.end()
          return
        }
        if (path === '/chat/' || path === '/chat/index.html') {
          res.setHeader('Cache-Control', 'no-store')
          if (process.env.VITE_LIORA_VOICE === '1') {
            res.setHeader('Content-Security-Policy', CSP
              .replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'")
              .replace("img-src 'self'", "img-src 'self' blob:")
              .replace("connect-src 'self'", connect + " blob:"))
            res.setHeader('Permissions-Policy',
              'camera=(), microphone=(self), on-device-speech-recognition=(self), geolocation=(), payment=(), usb=()')
          }
          req.url = `/chat/index.html${search}`
        }
        next()
      })
    },
  }
}

// Two pages of one static build (ADR-006, ADR-007): the landing at "/" and the chat at "/chat/".
// Both are served by Caddy; "/api/*" belongs to the server.
export default defineConfig({
  // No CSP on the dev server: Vite injects styles there through JS (<style> for HMR).
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  worker: { format: 'es' },
  plugins: [publicFiles(), previewChatNoStore(), process.env.VITE_LIORA_VOICE === '1' && isolateSpeechWorker()],
  build: {
    copyPublicDir: false,
    // No data: URIs, so a strict CSP (img-src/font-src 'self') works without exceptions.
    assetsInlineLimit: 0,
    // three.js lives in its own lazy chunk; keep the warning meaningful for the rest.
    chunkSizeWarningLimit: 700,
    // Vite 8: rollupOptions is the deprecated alias of rolldownOptions.
    rolldownOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        chat: fileURLToPath(new URL('./chat/index.html', import.meta.url)),
      },
    },
  },
})
