type Callbacks = {
  onStart(duration: number, phrase: string): void
  onEnd(): void
  onError(): void
}
type AudioChunk = { pcm: Float32Array<ArrayBuffer>; sampleRate: number; id: number; phrase: string }
const digits = ['нуль', 'один', 'два', 'три', 'чотири', 'п’ять', 'шість', 'сім', 'вісім', 'дев’ять']

function phrases(text: string) {
  const clean = text.toLowerCase()
    .replace(/https?:\/\/\S+/gu, 'посилання у тексті')
    .replace(/\bai\b/gu, 'штучний інтелект').replace(/\bliora\b/gu, 'ліо́ра')
    .replace(/(?<!\p{L})ші(?!\p{L})/gu, 'штучний інтелект')
    .replace(/\d/g, n => ' ' + digits[Number(n)] + ' ')
    .replace(/[’ʼ‘]/gu, "'").replace(/…/gu, '.').replace(/\n+/gu, '. ')
    .replace(/[^а-щьюяєіїґ\u0301'—.,:;?!\s-]/gu, ' ').replace(/\s+/gu, ' ').trim()
  // Bound the model's working set and let the first sentence start immediately.
  const parts: string[] = []
  for (const sentence of clean.match(/[^.!?]+[.!?]*/gu) ?? []) {
    let tail = sentence.trim()
    while (tail.length > 110) {
      const pause = tail.lastIndexOf(',', 108)
      const space = tail.lastIndexOf(' ', 108)
      const cut = pause > 48 ? pause + 1 : space > 0 ? space : 108
      parts.push(tail.slice(0, cut))
      tail = tail.slice(cut).trim()
    }
    parts.push(tail)
  }
  return parts.filter(s => /[а-щьюяєіїґ]/u.test(s))
}

export function lioraVoice(events: Callbacks) {
  let context: AudioContext | undefined
  let worker: Worker | undefined
  let output: GainNode | undefined
  let node: AudioBufferSourceNode | undefined
  let next: AudioChunk | undefined
  let queue: string[] = []
  let started = 0, serial = 0, pending = false, speaking = false
  let timer: number | undefined

  function stop() {
    serial++
    if (output && context) {
      output.gain.cancelScheduledValues(context.currentTime)
      output.gain.setValueAtTime(1, context.currentTime)
    }
    window.clearTimeout(timer)
    if (node) {
      node.onended = null
      node.stop()
      node.disconnect()
    }
    node = undefined
    next = undefined
    queue = []
    pending = speaking = false
  }

  function fail() {
    const notify = speaking || pending || queue.length > 0
    stop()
    worker?.terminate()
    worker = undefined
    if (notify) events.onError()
  }

  function play({ pcm, sampleRate, phrase }: AudioChunk) {
    if (!context || context.state !== 'running' || !pcm.length) return fail()
    const buffer = context.createBuffer(1, pcm.length, sampleRate)
    buffer.copyToChannel(pcm, 0)
    node = context.createBufferSource()
    node.buffer = buffer
    if (!output) {
      output = context.createGain()
      output.connect(context.destination)
    }
    node.connect(output)
    node.onended = () => {
      node?.disconnect()
      node = undefined
      if (next) {
        const chunk = next
        next = undefined
        play(chunk)
      } else if (!pending) {
        speaking = false
        events.onEnd()
      }
    }
    started = context.currentTime
    node.start()
    speaking = true
    events.onStart(buffer.duration, phrase)
    requestChunk()
  }

  function requestChunk() {
    if (!queue.length || pending || next) return
    pending = true
    timer = window.setTimeout(fail, 60000)
    worker?.postMessage({ id: serial, text: queue.shift() })
  }

  function prepare() {
    if (worker) return
    try {
      const instance = new Worker(new URL('./liora-tts.worker.ts', import.meta.url), { type: 'module' })
      worker = instance
      instance.onerror = () => { if (instance === worker) fail() }
      instance.onmessage = ({ data }: MessageEvent<AudioChunk | null>) => {
        if (instance !== worker) return
        if (!data) return fail()
        if (data.id !== serial) return
        window.clearTimeout(timer)
        pending = false
        if (node) next = data
        else play(data)
      }
    } catch {
      fail()
    }
  }

  function unlock() {
    if (!window.AudioContext) return
    try {
      context ??= new AudioContext()
      const device = context
      if (device.state !== 'running') void device.resume().catch(() => {
        if (context === device) fail()
      })
    } catch {
      fail()
    }
  }

  function elapsed() {
    return node && context?.state === 'running' ? Math.max(0, context.currentTime - started) : 0
  }

  return {
    unlock, prepare, stop, elapsed,
    // Quiet playback at the onset of speech, restoring it after non-verbal noise.
    duck() {
      if (!context || !output || !speaking) return
      const now = context.currentTime
      output.gain.cancelScheduledValues(now)
      output.gain.setTargetAtTime(.12, now, .025)
      output.gain.setTargetAtTime(1, now + .48, .09)
    },
    append(text: string) {
      const parts = phrases(text)
      if (!parts.length) return false
      if (!context) {
        events.onError()
        return false
      }
      queue.push(...parts)
      prepare()
      if (worker) requestChunk()
      return !!worker
    },
    get speaking() { return speaking },
    level() {
      if (!node?.buffer || !context || context.state !== 'running') return 0
      const pcm = node.buffer.getChannelData(0)
      const sample = Math.round(elapsed() * node.buffer.sampleRate)
      const a = Math.max(0, sample - 350), b = Math.min(pcm.length, sample + 350)
      if (b <= a) return 0
      let sum = 0
      for (let i = a; i < b; i++) sum += pcm[i] ** 2
      return Math.min(1, Math.max(0, Math.sqrt(sum / (b - a)) * 17 - .045))
    },
    close() {
      stop()
      worker?.terminate()
      worker = undefined
      output?.disconnect()
      output = undefined
      if (context?.state !== 'closed') void context?.close?.()?.catch(() => {
        // The browser can revoke the output device while the room is closing.
      })
      context = undefined
    },
  }
}
