import { createHash } from 'node:crypto'
import binaries from '../src/chat/ui/liora-models.json' with {type:'json'}

const origin = process.env.VITE_LIORA_MODEL_ORIGIN
const local = origin === 'http://127.0.0.1:4192'
if (!origin || (!local && !/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(origin))) {
  throw new Error('Expected a public HTTPS model origin or the local model server')
}
const site = local ? 'http://127.0.0.1:4189' : 'https://liora-web-sigma.vercel.app'
for (const {file, sha256} of Object.values(binaries)) {
  const url = origin + '/avatar/' + file + '?v=' + encodeURIComponent(sha256.slice(0,12))
  const response = await fetch(url, {
    headers: {Origin:site}, redirect:'error', credentials:'omit', signal:AbortSignal.timeout(90000),
  })
  if (!response.ok || !response.body || ![site,'*'].includes(response.headers.get('access-control-allow-origin'))) {
    throw new Error('Model unavailable or missing CORS: ' + file)
  }
  const hash = createHash('sha256')
  for await (const chunk of response.body) hash.update(chunk)
  if (hash.digest('base64') !== sha256) throw new Error('Model integrity check failed: ' + file)
  console.log('Verified ' + file)
}
