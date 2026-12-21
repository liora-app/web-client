import { canPrefetch, modelBytes } from './liora-assets'
import { canSendNow, type Model } from '../core/state'
import { codePoints, MAX_CONTENT } from '../core/limits'
import { maskPausedLine } from '../core/helplines'
import { localMicrophone } from './liora-audio'
import { lioraVoice } from './liora-voice'
import type { LioraScene } from './liora-scene'

type RecognitionResult = Readonly<{ isFinal: boolean; 0: { transcript: string } }>
type Recognizer = {
  lang: string
  processLocally: boolean
  continuous: boolean
  interimResults: boolean
  onspeechstart: (() => void) | null
  onstart: (() => void) | null
  onresult: ((e: { resultIndex: number; results: ArrayLike<RecognitionResult> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  abort(): void
}
type Recognition = {
  new (): Recognizer
  available?(options: { langs: string[]; processLocally: boolean }): Promise<string>
}

export function createLioraRoom(model: () => Model, send: (text: string) => void, abortVoiceTurn: () => void) {
  const opener = document.querySelector<HTMLButtonElement>('[data-liora-open]')!
  const room = document.querySelector<HTMLDialogElement>('#liora-room')!
  const get = <T extends HTMLElement = HTMLElement>(selector: string) => room.querySelector<T>(selector)!
  const stage = get('[data-liora-stage]')
  const sceneStatus = get('[data-liora-scene-status]')
  const status = get('[data-liora-status]')
  const sound = get<HTMLButtonElement>('[data-liora-sound]')
  const motion = get<HTMLButtonElement>('[data-liora-motion]')
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  let animate = !reduced.matches
  let readAloud = true
  const mic = get<HTMLButtonElement>('[data-liora-mic]')
  const micLabel = get('[data-liora-mic-label]')
  const keyboard = get<HTMLButtonElement>('[data-liora-keyboard]')
  const form = get<HTMLFormElement>('form')
  const input = get<HTMLInputElement>('input')
  const submit = get<HTMLButtonElement>('button[type=submit]')
  const closeButton = get<HTMLButtonElement>('[data-liora-close]')
  const browser = window as Window & { SpeechRecognition?: Recognition; webkitSpeechRecognition?: Recognition }
  const language = { langs: ['uk-UA'], processLocally: true }
  let scene: LioraScene | null = null
  let recognizer: Recognizer | null = null
  const audio = localMicrophone()
  let listening = false
  let micRun = 0
  let restartTimer: number | undefined
  let queuedSpeech = ''
  let outputWords = ''
  let echoUntil = 0
  const words = (text: string) => text.toLowerCase().normalize('NFC').replace(/[^а-яіїєґa-z0-9]+/gu, ' ').trim()
  let loadingScene: AbortController | null = null
  let spokenLine = ''
  let speechDuration: number | undefined
  let awaiting: { count: number; approach: boolean; byMic: boolean; speak: boolean } | null = null
  let voiced = 0
  let micBusy = false
  let queuedApproach = false

  const voice = lioraVoice({
    onStart(duration, phrase) {
      if (!room.open || document.hidden || !readAloud || !spokenLine) return stopSpeaking()
      outputWords = (outputWords + ' ' + words(phrase)).slice(-350)
      spokenLine = phrase
      speechDuration = duration
      status.textContent = micBusy ? 'Liora говорить. Можете перебити голосом.' : 'Liora говорить. Натисніть стоп, щоб перервати.'
      scene?.speak(spokenLine, voice, duration)
    },
    onEnd() {
      finishSpeech('Ваша черга. Натисніть мікрофон, щоб відповісти.')
    },
    onError() {
      if (awaiting) awaiting.speak = false
      finishSpeech('Не вдалося відтворити голос. Відповідь доступна в чаті.')
    },
  })
  function finishSpeech(message: string) {
    scene?.silence()
    echoUntil = performance.now() + 950
    speechDuration = undefined
    if (spokenLine && room.open && !document.hidden) {
      status.textContent = awaiting ? 'Liora готує продовження…' : message
    }
    spokenLine = ''
    controls()
    resumeListening()
  }

  // Use only the same filtered text as the chat. Hold numbers and links for
  // the complete response so the phone-number mask never sees a split number.
  function speakPart(text: string, final: boolean) {
    let end = text.length
    if (!final) {
      const tail = text.slice(voiced)
      if (!/[.!?…]/u.test(tail)) return
      end = voiced
      for (const match of tail.matchAll(/[.!?…]+[»”"]?(?=\s|$)/gu)) {
        const length = match.index + match[0].length
        if (/[\p{N}\[\]]|https?:/iu.test(tail.slice(0,length))) break
        end = voiced + length
      }
    }
    if (end <= voiced) return
    const segment = maskPausedLine(text.slice(voiced,end)).trim()
    voiced = end
    if (!segment || !/[а-щьюяєіїґ0-9]|\bai\b|\bliora\b|https?:/iu.test(segment)) return
    if (!spokenLine) {
      status.textContent = 'Готую озвучення на пристрої…'
      spokenLine = segment
      if (!voice.append(segment)) spokenLine = ''
    } else voice.append(segment)
  }

  function resumeListening() {
    if (!micBusy || !listening || awaiting || spokenLine || !room.open || document.hidden) return
    scene?.listen(true)
    status.textContent = 'Слухаю. Мікрофон увімкнено.'
  }
  function isEcho(text: string, final: boolean) {
    if (!outputWords || (!spokenLine && performance.now() > echoUntil)) return false
    const heard = words(text)
    if (heard === 'стоп' || (final && !heard.includes(' '))) return false
    return (' ' + outputWords + ' ').includes(' ' + heard + ' ')
  }
  function releaseNative() {
    if (recognizer) {
      recognizer.onspeechstart = recognizer.onend = recognizer.onerror = recognizer.onresult = recognizer.onstart = null
      try { recognizer.abort() } catch { /* Already stopped */ }
      recognizer = null
    }
  }
  function syncSettings() {
    motion.setAttribute('aria-pressed', String(animate))
    motion.title = animate ? 'Призупинити анімації' : 'Увімкнути анімації'
    sound.setAttribute('aria-pressed', String(readAloud))
    sound.title = readAloud ? 'Вимкнути озвучення' : 'Увімкнути озвучення'
  }
  function stopMic() {
    ++micRun
    micBusy = false
    window.clearTimeout(restartTimer)
    listening = false
    queuedSpeech = ''
    outputWords = ''
    scene?.listen(false)
    releaseNative()
    audio.stop()
    controls()
  }
  function stopSpeaking() {
    spokenLine = ''
    speechDuration = undefined
    if (awaiting) awaiting.speak = false
    voice.stop()
    scene?.silence()
    controls()
  }
  function textPanel(show: boolean, focus = false) {
    form.hidden = !show
    keyboard.setAttribute('aria-expanded', String(show))
    const name = show ? 'Сховати поле для повідомлення' : 'Написати повідомлення'
    keyboard.setAttribute('aria-label', name)
    keyboard.title = name
    if (show && focus) input.focus({ preventScroll: true })
  }
  let scheduled = false
  let idleTimer: number | undefined
  let expireTimer: number | undefined
  let warming: AbortController | undefined
  function cancelWarmup() {
    window.clearTimeout(idleTimer)
    window.clearTimeout(expireTimer)
    warming?.abort()
    warming = undefined
    if (!room.open) {
      audio.close()
      voice.close()
    }
  }
  function scheduleWarmup() {
    if (scheduled || !canPrefetch()) return
    scheduled = true
    idleTimer = window.setTimeout(async () => {
      const load = new AbortController()
      const idle = () => !load.signal.aborted && !room.open && canPrefetch() && model().state.s === 'chat'
      if (!idle()) return
      warming = load
      expireTimer = window.setTimeout(() => {
        if (!room.open) cancelWarmup()
      }, 120000)
      try {
        await modelBytes('avatar', load.signal)
        if (!idle()) return
        if (readAloud) voice.prepare()
        const Speech = browser.SpeechRecognition ?? browser.webkitSpeechRecognition
        const native = await Speech?.available?.(language).catch(() => 'unavailable')
        if (idle() && native !== 'available' && typeof navigator.mediaDevices?.getUserMedia === 'function') await audio.prepare()
      } catch {
        // Optional preload. Explicit actions retry and report any errors.
      }
    }, 3500)
  }
  function close() {
    cancelWarmup()
    stopMic()
    stopSpeaking()
    audio.close()
    voice.close()
    loadingScene?.abort()
    loadingScene = null
    scene?.dispose()
    scene = null
    awaiting = null
    queuedApproach = false
    input.value = ''
    textPanel(false)
    if (room.open) room.close()
  }
  function controls(current = model()) {
    const allowed = current.state.s === 'chat' && canSendNow(current.state)
    const stopping = micBusy || !!spokenLine || !!awaiting?.byMic || !!awaiting?.speak
    mic.disabled = !allowed && !stopping
    mic.setAttribute('aria-pressed', String(stopping))
    mic.title = micBusy ? 'Зупинити мікрофон' : awaiting?.byMic ? 'Зупинити відповідь'
      : stopping ? 'Зупинити озвучення' : 'Мікрофон'
    micLabel.textContent = mic.title
    submit.disabled = !allowed
  }
  function submitText(raw: string, byMic = false) {
    const current = model().state
    const value = raw.trim()
    if (!room.open || current.s !== 'chat' || !canSendNow(current) || awaiting || !value) return false
    if (codePoints(value) > MAX_CONTENT) {
      status.textContent = 'Скоротіть повідомлення й спробуйте ще раз.'
      return false
    }
    scene?.listen(false)
    stopSpeaking()
    const request = value.normalize('NFC').toLocaleLowerCase('uk')
    const approach = /(?:підійди ближче|підійди до мене|покажи як ходиш|пройдись|пройдися)/u.test(request)
      && !/(?:^|\s)не\s/u.test(request)
    voiced = 0
    outputWords = ''
    awaiting = { count: current.session.messages.length, approach, byMic, speak: readAloud }
    status.textContent = 'Liora готує відповідь…'
    if (readAloud) voice.prepare()
    send(value)
    return true
  }
  async function startMic() {
    textPanel(false)
    stopSpeaking()
    const run = ++micRun
    const current = () => run === micRun && room.open && !document.hidden
    micBusy = true
    controls()
    const statusText = (text: string) => { if (current()) status.textContent = text }
    const ready = () => {
      if (!current()) return
      listening = true
      resumeListening()
    }
    const activity = () => {
      if (current() && voice.speaking) voice.duck()
    }
    const result = (text: string, final: boolean) => {
      if (!current() || !listening || !text.trim() || isEcho(text, final)) return
      if (spokenLine) {
        echoUntil = performance.now() + 950
        stopSpeaking()
        resumeListening()
      }
      if (!final) {
        if (awaiting) awaiting.speak = false
        return
      }
      if (awaiting) {
        // Let the server finish checking the first turn, then send the continuation.
        const combined = (queuedSpeech + ' ' + text).trim()
        if (codePoints(combined) <= MAX_CONTENT) {
          queuedSpeech = combined
          awaiting.speak = false
          statusText('Слухаю. Додам вашу репліку до розмови.')
        } else statusText('Репліка завелика. Скажіть коротше.')
      } else submitText(text, true)
    }
    const fail = (error: unknown) => {
      if (!current()) return
      stopMic()
      const reason = error instanceof DOMException || error instanceof Error ? error.name : error
      status.textContent = reason === 'NotAllowedError' || reason === 'not-allowed' || reason === 'service-not-allowed'
        ? 'Дозвольте доступ до мікрофона в налаштуваннях сайту й повторіть.'
        : reason === 'NotFoundError' || reason === 'audio-capture'
          ? 'Мікрофон не знайдено. Перевірте підключення.'
          : 'Не вдалося ввімкнути розпізнавання. Перевірте мікрофон і спробуйте ще раз.'
    }
    const fallback = () => {
      if (!current()) return
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
        stopMic()
        status.textContent = 'Для мікрофона потрібен браузер із доступом до аудіо через HTTPS або localhost.'
        return
      }
      void audio.listen(statusText, ready, result, activity, fail)
    }
    const Speech = browser.SpeechRecognition ?? browser.webkitSpeechRecognition
    if (!Speech?.available || !window.isSecureContext) return fallback()
    statusText('Перевіряю українське розпізнавання на пристрої…')
    try {
      const availability = await Speech.available(language)
      if (!current()) return
      if (availability !== 'available') return fallback()
      const startNative = () => {
        if (!current() || recognizer) return
        const engine = new Speech()
        if (!('processLocally' in engine)) return fallback()
        recognizer = engine
        engine.lang = 'uk-UA'
        engine.processLocally = true
        engine.continuous = true
        engine.interimResults = true
        engine.onstart = ready
        engine.onspeechstart = activity
        engine.onresult = (event) => {
          const parts = Array.from(event.results).slice(event.resultIndex)
          const final = parts.filter(part => part.isFinal).map(part => part[0].transcript).join(' ')
          if (final) result(final, true)
          else result(parts.map(part => part[0].transcript).join(' '), false)
        }
        engine.onerror = ({ error }) => {
          if (error === 'language-not-supported') {
            releaseNative()
            fallback()
          } else if (error !== 'no-speech') fail(error)
        }
        engine.onend = () => {
          if (!current() || recognizer !== engine) return
          recognizer = null
          engine.onstart = engine.onerror = engine.onresult = engine.onspeechstart = null
          restartTimer = window.setTimeout(startNative, 150)
        }
        try { engine.start() } catch (error) { fail(error) }
      }
      startNative()
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotAllowedError') fail(error)
      else fallback()
    }
  }

  opener.addEventListener('click', () => {
    if (room.open || model().state.s !== 'chat') return
    window.clearTimeout(idleTimer)
    window.clearTimeout(expireTimer)
    syncSettings()
    room.showModal()
    if (readAloud && canPrefetch()) voice.prepare()
    status.textContent = 'Натисніть мікрофон один раз, щоб почати розмову.'
    sceneStatus.textContent = 'Завантажуємо кімнату…'
    controls()
    const load = new AbortController()
    loadingScene = load
    void import('./liora-scene').then((m) => m.createLioraScene(stage, load.signal, () => animate,
      () => form.hidden && !micBusy && !awaiting && !spokenLine && !document.hidden))
      .then((ready) => {
        if (load.signal.aborted) return ready?.dispose()
        scene = ready
        if (queuedApproach && scene && !document.hidden) scene.approach()
        queuedApproach = false
        sceneStatus.textContent = ready ? '' : '3D недоступне. Розмова працює без сцени.'
        scene?.listen(listening)
        if (voice.speaking && spokenLine) scene?.speak(spokenLine, voice, speechDuration)
      }).catch(() => {
        if (!load.signal.aborted) sceneStatus.textContent = 'Не вдалося завантажити сцену. Розмова доступна.'
      })
  })
  keyboard.addEventListener('click', () => {
    const show = form.hidden === true
    textPanel(show, show)
  })
  motion.addEventListener('click', () => {
    animate = !animate
    syncSettings()
  })
  reduced.addEventListener('change', () => {
    if (reduced.matches) {
      animate = false
      syncSettings()
    }
  })
  sound.addEventListener('click', () => {
    readAloud = !readAloud
    syncSettings()
    if (!readAloud && (spokenLine || awaiting)) {
      stopSpeaking()
      resumeListening()
    }
    if (!micBusy) status.textContent = readAloud ? 'Наступні відповіді звучатимуть уголос.' : 'Озвучення вимкнено.'
  })
  mic.addEventListener('click', () => {
    if (micBusy || spokenLine || awaiting) {
      const cancel = awaiting?.byMic
      const recording = micBusy
      if (cancel) awaiting = null
      stopMic()
      stopSpeaking()
      if (cancel) abortVoiceTurn()
      status.textContent = cancel ? 'Відповідь зупинено.' : recording ? 'Мікрофон вимкнено.' : 'Озвучення зупинено.'
      return
    }
    if (readAloud) voice.unlock()
    void startMic()
  })
  form.addEventListener('submit', (e) => {
    e.preventDefault()
    if (readAloud) voice.unlock()
    if (submitText(input.value)) input.value = ''
  })
  closeButton.addEventListener('click', close)
  room.addEventListener('cancel', (e) => { e.preventDefault(); close() })
  room.addEventListener('close', () => {
    if (!room.open && model().state.s === 'chat' && opener.getClientRects().length) opener.focus({ preventScroll: true })
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (!room.open) cancelWarmup()
      stopMic()
      stopSpeaking()
      if (room.open) status.textContent = 'Мікрофон вимкнено.'
    }
  })

  return {
    close,
    update(current: Model) {
      if (!room.open) {
        if (current.state.s === 'chat') scheduleWarmup()
        else if (warming) cancelWarmup()
        return
      }
      if (current.state.s !== 'chat' || current.overlay.length) return close()
      if (!awaiting) return controls(current)
      const { session, pending, turn } = current.state
      if (turn.p === 'streaming') {
        if (awaiting.speak && readAloud && !document.hidden) speakPart(turn.partial, false)
        return controls(current)
      }
      if (turn.p !== 'idle' && voiced) {
        // A retry can replace the whole answer. Never replay an old prefix.
        stopSpeaking()
        voiced = 0
      }
      const response = session.messages.at(-1)
      if (session.messages.length > awaiting.count && response?.role === 'assistant' && !pending && turn.p === 'idle') {
        const { approach, speak } = awaiting
        awaiting = null
        if (!spokenLine) status.textContent = 'Відповідь у чаті.'
        if (!document.hidden) {
          if (approach) {
            if (scene) scene.approach()
            else queuedApproach = true
          }
          if (queuedSpeech) {
            const continuation = queuedSpeech
            queuedSpeech = ''
            const run = micRun
            queueMicrotask(() => {
              if (run === micRun && micBusy && !document.hidden) submitText(continuation, true)
            })
          } else if (speak && readAloud) {
            speakPart(response.content, true)
            if (!spokenLine) resumeListening()
          } else resumeListening()
        }
      } else if (turn.p === 'idle' && pending?.status !== 'sending') {
        awaiting = null
        stopSpeaking()
        stopMic()
        status.textContent = 'Репліка не була надіслана. Поверніться в чат, щоб переглянути підказку.'
      }
      controls(current)
    },
  }
}
