import binaries from './liora-models.json'

// Only these immutable public binaries can enter the cache. No chat or audio data.
type Binary = 'avatar' | 'voice'
const origin = import.meta.env.VITE_LIORA_MODEL_ORIGIN || location.origin
function assetUrl(key: keyof typeof binaries) {
  const { file, sha256 } = binaries[key]
  return origin + '/avatar/' + file + '?v=' + encodeURIComponent(sha256.slice(0,12))
}
export const speechUrl = assetUrl('speech')
const loading = new Map<Binary, Promise<ArrayBuffer>>()

async function load(key: Binary, signal: AbortSignal): Promise<ArrayBuffer> {
  const digest = binaries[key].sha256
  const url = assetUrl(key)
  let cache: Cache | undefined
  try {
    cache = await globalThis.caches?.open('liora-public-models-v1')
  } catch {
    // Some private browsing modes throw on access to the CacheStorage getter.
  }
  const hit = await cache?.match(url).catch(() => undefined)
  if (hit) {
    const bytes = await hit.arrayBuffer().catch(() => null)
    if (bytes && crypto.subtle && btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))) === digest) return bytes
    await cache?.delete(url).catch(() => false)
  }
  const response = await fetch(url, {
    signal, integrity: 'sha256-' + digest, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
  })
  if (!response.ok) throw new Error('Model unavailable: ' + key)
  const bytes = await response.arrayBuffer()
  // Storage can be full or unavailable in private browsing. Playback still works.
  if (cache) void cache.put(url, new Response(bytes)).catch(() => undefined)
  return bytes
}

export function modelBytes(key: Binary, signal = AbortSignal.timeout(120000)): Promise<ArrayBuffer> {
  const existing = loading.get(key)
  if (existing) return existing.catch(error => {
    if (error instanceof DOMException && error.name === 'AbortError' && !signal.aborted) return modelBytes(key, signal)
    throw error
  })
  const task = load(key, signal).finally(() => loading.delete(key))
  loading.set(key, task)
  return task
}

export function canPrefetch() {
  const device = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string; downlink?: number; type?: string }
    deviceMemory?: number
  }
  const net = device.connection
  return !document.hidden && navigator.onLine && !!net && !net.saveData && net.type !== 'cellular'
    && net.effectiveType === '4g' && (net.downlink ?? 0) >= 8 && (device.deviceMemory ?? 0) >= 4
    && !matchMedia('(pointer: coarse)').matches
}
