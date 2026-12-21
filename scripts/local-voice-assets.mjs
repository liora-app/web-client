// Loopback equivalent of the three public R2 objects, never a general file server.
import { createReadStream, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { pipeline } from 'node:stream'
import binaries from '../src/chat/ui/liora-models.json' with {type:'json'}

const assets = new Map(Object.values(binaries)
  .map(({file:name}) => ['/avatar/' + name, new URL('../public/avatar/' + name, import.meta.url)]))
const origins = new Set(['http://127.0.0.1:4189','http://127.0.0.1:4173','http://localhost:4173'])
createServer((req,res) => {
  const file = assets.get(req.url.split('?')[0])
  const origin = req.headers.origin
  if (!file || !['GET','HEAD'].includes(req.method) || req.headers.host !== '127.0.0.1:4192'
      || (origin && !origins.has(origin))) {
    res.writeHead(404).end()
    return
  }
  const stat = statSync(file,{throwIfNoEntry:false})
  if (!stat?.isFile()) return res.writeHead(404).end()
  if (origin) res.setHeader('Access-Control-Allow-Origin', origin)
  res.writeHead(200,{
    'Content-Length':stat.size, 'Content-Type':'application/octet-stream',
    'Cache-Control':'public, max-age=31536000, immutable', 'Vary':'Origin',
    'X-Content-Type-Options':'nosniff',
  })
  if (req.method === 'HEAD') return res.end()
  pipeline(createReadStream(file),res,error => {
    if (error && error.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(error.code)
  })
}).listen(4192,'127.0.0.1',()=>console.log('Local Liora model storage ready'))
