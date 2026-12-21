import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
const root = process.cwd()
const { preview } = await import(pathToFileURL(path.join(root,'node_modules/vite/dist/node/index.js')).href)
const api = 'http://127.0.0.1:8787'
const origin = 'http://127.0.0.1:4189'
const local = {name: 'liora-local-session', enforce: 'pre', configurePreviewServer(server) {
  server.middlewares.use(async (req,res,next) => {
    if (req.headers.host !== '127.0.0.1:4189') { res.writeHead(403); res.end(); return }
    if (req.url !== '/local' && !req.url?.startsWith('/api/v1/auth/google/start')) return next()
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Security-Policy',"default-src 'none'; form-action 'self'; frame-ancestors 'none'")
    if (req.method === 'GET') {
      res.setHeader('Content-Type','text/html; charset=utf-8')
      res.end('<!doctype html><html lang="uk"><meta name="viewport" content="width=device-width"><title>Liora</title><main><h1>Liora</h1><p>Локальний чат із Qwen3 4B. Google не потрібен.</p><form method="post" action="/local"><button>Відкрити локальну сесію</button></form></main></html>')
      return
    }
    if (req.method !== 'POST' || req.headers.origin !== origin) { res.writeHead(403); res.end(); return }
    try {
      const login = await fetch(api+'/api/v1/auth/dev',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
        body:JSON.stringify({email:randomUUID()+'@example.com',client:'web'}),signal:AbortSignal.timeout(6000)})
      if (!login.ok || !login.headers.has('set-cookie')) throw new Error()
      res.writeHead(303,{'Set-Cookie':login.headers.getSetCookie(),Location:'/chat/'})
      res.end()
    } catch {res.writeHead(503);res.end('Local API unavailable')}
  })
}}
await preview({root,build:{outDir:process.env.LIORA_DEMO_OUT},plugins:[local],
  preview:{host:'127.0.0.1',port:4189,strictPort:true,open:false,proxy:{'/api':{target:api}}}})
console.log('Liora: '+origin+'/local')
