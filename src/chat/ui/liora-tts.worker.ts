import { modelBytes } from './liora-assets'
import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import voice from './uk_UA-ukrainian_tts-medium.onnx.json'

// This Piper model uses Ukrainian text directly, without eSpeak or a network API.
env.wasm.numThreads = 1
env.wasm.wasmPaths = { wasm }
const session = modelBytes('voice').then(bytes => InferenceSession.create(new Uint8Array(bytes), {
  executionProviders: ['wasm'], enableCpuMemArena: false, enableMemPattern: false,
}))
const symbols = new Map(Object.entries(voice.phoneme_id_map))
const speaker = new Tensor('int64', BigInt64Array.of(BigInt(voice.speaker_id_map.mykyta)), [1])
// Lower noise and duration variance than Piper's defaults, with a gentler tempo.
const scales = new Tensor('float32', Float32Array.of(.46, 1.08, .42), [3])
const stresses = new Map([
  'твої́', 'свої́', 'мої́',
  'ві́дповідь', 'ві́дповіді', 'сього́дні', 'слу́хаю', 'підтри́мка', 'розмо́ва',
  'дя́кую', 'спокі́йно', 'розкажі́ть', 'розкажи́', 'приві́т', 'відчува́єте',
].map(word => [word.replace('\u0301', ''), word]))

session.catch(() => self.postMessage(null))

self.onmessage = async ({ data }: MessageEvent<{ text: string; id: number }>) => {
  try {
    const model = await session
    const ids = [1, 0]
    // The training alphabet represents й and ї with combining marks.
    const spoken = data.text.replace(/[а-щьюяєіїґ\u0301]+/gu, word => stresses.get(word) ?? word)
    for (const character of spoken.normalize('NFD')) {
      const phoneme = symbols.get(character)
      if (phoneme) ids.push(...phoneme, 0)
    }
    ids.push(2)
    const { output } = await model.run({
      input: new Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
      input_lengths: new Tensor('int64', BigInt64Array.of(BigInt(ids.length)), [1]),
      sid: speaker, scales,
    })
    const pcm = output.data as Float32Array<ArrayBuffer>
    self.postMessage({ pcm, id: data.id, phrase: data.text, sampleRate: voice.audio.sample_rate }, { transfer: [pcm.buffer] })
  } catch {
    self.postMessage(null)
  }
}
