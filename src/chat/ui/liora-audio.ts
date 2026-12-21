import { speechUrl } from './liora-assets'
import type { KaldiRecognizer, Model } from 'vosk-browser'
import inputUrl from './liora-audio.worklet.js?url'

// One language model per open room, one media stream per microphone session.
export function localMicrophone() {
  let model: Model | undefined
  let session: AbortController | undefined
  let warm: { controller: AbortController; ready: Promise<Model> } | undefined

  // Vosk persists the expanded model in IndexedDB under its versioned URL.
  // Loading the recognizer never requests microphone permission.
  function prepare(): Promise<Model> {
    if (warm) return warm.ready
    const controller = new AbortController()
    const { signal } = controller
    const ready = import('vosk-browser').then(({ Model }) => {
      signal.throwIfAborted()
      const engine = new Model(speechUrl, -1)
      model = engine
      return new Promise<Model>((resolve, reject) => {
        const timeout = window.setTimeout(() => controller.abort(), 120000)
        const finish = (ok: boolean) => {
          clearTimeout(timeout)
          if (ok) resolve(engine)
          else reject(new Error('Unable to load speech recognition'))
        }
        engine.on('load', e => finish(e.event === 'load' && e.result))
        engine.on('error', () => finish(false))
        signal.addEventListener('abort', () => finish(false), {once:true})
      })
    }).catch(error => {
      if (warm?.controller === controller) releaseModel()
      throw error
    })
    warm = { controller, ready }
    return ready
  }
  function stop() {
    session?.abort()
    session = undefined
    if (!model?.ready) releaseModel()
  }
  function close() {
    session?.abort()
    session = undefined
    releaseModel()
  }
  function releaseModel() {
    warm?.controller.abort()
    warm = undefined
    model?.terminate()
    model = undefined
  }
  async function listen(status: (text: string) => void, ready: () => void, result: (text: string, final: boolean) => void, activity: () => void, fail: (reason: unknown) => void) {
    const controller = new AbortController()
    session = controller
    const { signal } = controller
    let source: MediaStreamAudioSourceNode | undefined
    let node: AudioWorkletNode | undefined
    let recognizer: KaldiRecognizer | undefined
    let context: AudioContext | undefined
    let timer: number | undefined
    const timeout = () => { if (!signal.aborted) fail(new Error('timeout')) }
    signal.addEventListener('abort', () => {
      clearTimeout(timer)
      source?.disconnect()
      node?.port.close()
      node?.disconnect()
      recognizer?.remove()
      if (context && context.state !== 'closed') void context.close()
    }, { once: true })
    try {
      status('Дозвольте доступ до мікрофона в браузері.')
      context = new AudioContext({ sampleRate: 16000 })
      const resumed = context.resume().then(() => true, () => false)
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      })
      const release = () => stream.getTracks().forEach(track => track.stop())
      if (signal.aborted) return release()
      signal.addEventListener('abort', release, { once: true })
      stream.getAudioTracks()[0].addEventListener('ended', () => fail(new Error('device')), { signal })
      timer = window.setTimeout(timeout, 120000)
      if (!model?.ready) status('Готую українське розпізнавання. Перше завантаження — 78 МБ.')
      const engine = await prepare()
      if (signal.aborted) return
      const [running] = await Promise.all([resumed, context.audioWorklet.addModule(inputUrl)])
      if (!running) throw new Error('Audio context unavailable')
      if (signal.aborted) return
      const rate = context.sampleRate
      recognizer = new engine.KaldiRecognizer(rate)
      recognizer.on('partialresult', e => {
        if (!signal.aborted && e.event === 'partialresult' && e.result.partial.trim()) result(e.result.partial, false)
      })
      recognizer.on('result', e => {
        if (!signal.aborted && e.event === 'result' && e.result.text.trim()) result(e.result.text, true)
      })
      recognizer.on('error', () => { if (!signal.aborted) fail(new Error('recognition')) })
      source = context.createMediaStreamSource(stream)
      node = new AudioWorkletNode(context, 'liora-mic', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' })
      node.onprocessorerror = () => fail(new Error('processor'))
      node.port.onmessage = (e: MessageEvent<Float32Array>) => {
        if (signal.aborted) return
        let energy = 0
        for (const sample of e.data) energy += sample * sample
        if (energy > e.data.length * .025 ** 2) activity()
        recognizer?.acceptWaveformFloat(e.data, rate)
      }
      source.connect(node)
      clearTimeout(timer)
      ready()
    } catch (error) {
      if (!signal.aborted) fail(error)
    }
  }
  return { listen, stop, close, prepare }
}
