import { expect } from '@playwright/test'
import { gate, openChat, reply, test } from './chat-fixtures'

declare const process: { env: Record<string, string | undefined> }

test.skip(process.env.VITE_LIORA_VOICE !== '1', 'Opt-in voice room prototype')

// Playwright WebKit on Windows ships without the Web Audio / capture APIs.
// These two tests stop at permission resolution, before any DSP is needed.
function stubMissingAudio() {
  if (!navigator.mediaDevices) Object.defineProperty(navigator, 'mediaDevices', { value: {} })
  if (!window.AudioContext) {
    class TestAudio {
      async resume() {}
      async close() {}
      createMediaStreamDestination() {
        const track = { readyState: 'live', stop() { this.readyState = 'ended' } }
        return { stream: { getTracks: () => [track] } }
      }
    }
    Object.defineProperty(window, 'AudioContext', { value: TestAudio })
  }
}

function localRecognition() {
  class LocalRecognition {
    static async available() { return 'available' }
    processLocally = false
    onstart?: () => void
    onresult?: (e: { resultIndex: number; results: { isFinal: boolean; 0: { transcript: string } }[] }) => void
    start() {
      if (!this.processLocally) throw new Error('Recognition is not local')
      this.onstart?.()
      window.addEventListener('voice-turn', (event) => {
        const { text = 'Привіт', final = true } = (event as CustomEvent).detail ?? {}
        this.onresult?.({ resultIndex: 0, results: [{ isFinal: final, 0: { transcript: text } }] })
      })
    }
    abort() {}
  }
  Object.defineProperty(window, 'SpeechRecognition', { value: LocalRecognition, configurable: true })
}

test('Liora entry preserves the draft; microphone sends into the existing chat', async ({ page, api }) => {
  await page.addInitScript(localRecognition)
  const headers = (await page.request.get('/chat/')).headers()
  expect(headers['permissions-policy']).toContain('microphone=(self)')
  expect(headers['content-security-policy']).toMatch(/connect-src 'self'(?: http:\/\/127\.0\.0\.1:4192)? blob:;/)
  expect((await page.request.get('/')).headers()['permissions-policy']).toContain('microphone=()')
  await openChat(page)
  const icon = page.getByRole('button', { name: 'Розмовляти з Liora' })
  const draft = page.locator('#composer-input')
  await draft.fill('Чернетка текстового чату')
  await icon.click()
  const room = page.getByRole('dialog', { name: 'Голосова кімната Liora' })
  await expect(room.getByText('Liora', { exact: true })).toBeVisible()
  const wordmark = await room.locator('.brand__name').boundingBox()
  expect(wordmark?.width ?? 0).toBeGreaterThan(55)
  await expect(room.getByText('Кімната Liora', {exact: false})).toHaveCount(0)
  await room.locator('[data-liora-sound]').click()
  const mic = room.locator('[data-liora-mic]')
  await mic.click()
  for (const turn of [1,2]) {
    await expect(room.locator('[data-liora-status]')).toContainText('Слухаю')
    await page.evaluate(() => window.dispatchEvent(new Event('voice-turn')))
    await expect.poll(() => api.count('POST /chat/turn')).toBe(turn)
    await expect(mic).toHaveAttribute('aria-pressed', 'true')
  }
  await expect(room.locator('[data-liora-status]')).toContainText('Слухаю')
  await mic.click()
  await expect(mic).toHaveAttribute('aria-pressed','false')
  await expect(room.getByText('Привіт', {exact:true})).toHaveCount(0)
  await room.getByRole('button', { name: 'Вийти до чату' }).click()
  await expect(room).not.toBeVisible()
  await expect(draft).toHaveValue('Чернетка текстового чату')
  await expect(icon).toBeFocused()
})

test('microphone asks for permission without native Ukrainian and never opens the keyboard on denial', async ({ page }) => {
  await page.addInitScript(stubMissingAudio)
  await page.addInitScript(() => {
    Object.defineProperty(window, 'SpeechRecognition', { configurable: true, value: undefined })
    Object.defineProperty(window, 'webkitSpeechRecognition', { configurable: true, value: undefined })
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('denied', 'NotAllowedError') }
  })
  await openChat(page)
  await page.getByRole('button', { name: 'Розмовляти з Liora' }).click()
  const room = page.getByRole('dialog', { name: 'Голосова кімната Liora' })
  await room.getByRole('button', { name: 'Мікрофон', exact: true }).click()
  await expect(room.getByText(/Дозвольте доступ до мікрофона в налаштуваннях/)).toBeVisible()
  await expect(room.locator('[data-liora-mic]')).toHaveAttribute('aria-pressed', 'false')
  await expect(room.getByRole('textbox', { name: 'Написати Liora' })).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(room).not.toBeVisible()
})

test('late microphone permission after cancellation releases the track and preserves the draft', async ({ page }) => {
  await page.addInitScript(stubMissingAudio)
  await page.addInitScript(() => {
    Object.defineProperty(window, 'SpeechRecognition', { value: undefined })
    Object.defineProperty(window, 'webkitSpeechRecognition', { value: undefined })
    navigator.mediaDevices.getUserMedia = () => new Promise(resolve => {
      const channel = new AudioContext().createMediaStreamDestination()
      const track = channel.stream.getTracks()[0]
      window.addEventListener('grant-audio', () => {
        resolve(channel.stream)
        setTimeout(() => { document.body.dataset.track = track.readyState }, 50)
      }, { once: true })
    })
  })
  await openChat(page)
  await page.locator('[data-liora-open]').click()
  const mic = page.locator('[data-liora-mic]')
  const keyboard = page.locator('[data-liora-keyboard]')
  const field = page.locator('#liora-text input')
  await keyboard.click()
  await field.fill('Не стирати')
  await mic.click()
  await expect(field).toBeHidden()
  await expect(mic).toHaveAttribute('aria-pressed', 'true')
  await mic.click()
  await page.evaluate(() => window.dispatchEvent(new Event('grant-audio')))
  await expect(page.locator('body')).toHaveAttribute('data-track', 'ended')
  await expect(field).toBeHidden()
  await keyboard.click()
  await expect(field).toHaveValue('Не стирати')
})

test('unavailable capture leaves the keyboard closed and explains the microphone requirement', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'SpeechRecognition', { value: undefined })
    Object.defineProperty(window, 'webkitSpeechRecognition', { value: undefined })
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined })
  })
  await openChat(page)
  await page.locator('[data-liora-open]').click()
  await page.locator('[data-liora-mic]').click()
  await expect(page.locator('[data-liora-status]')).toContainText('Для мікрофона потрібен')
  await expect(page.locator('#liora-text')).toBeHidden()
})

test('local voice plays a Ukrainian reply and releases its output on exit', async ({ page, api }, info) => {
  test.skip(info.project.name !== 'desktop', 'Run the complete voice model once in Chromium')
  test.setTimeout(75000)
  api.on('POST /chat/turn', { sse: reply(['Привіт. Як пройшов ваш день?']) })
  await page.addInitScript(() => {
    const trace = { durations: [] as number[], closed: false }
    Object.assign(window, { outputTrace: trace })
    const play = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      const samples = this.buffer?.getChannelData(0)
      if (samples?.some(value => Math.abs(value) > .01)) trace.durations.push(this.buffer!.duration)
      this.context.addEventListener('statechange', () => { trace.closed = this.context.state === 'closed' })
      play.apply(this, args)
    }
  })
  await openChat(page)
  await page.locator('[data-liora-open]').click()
  await page.locator('[data-liora-keyboard]').click()
  const field = page.locator('#liora-text input')
  await field.fill('Привіт')
  await field.press('Enter')
  const output = () => page.evaluate(() =>
    (window as Window & { outputTrace?: { durations: number[]; closed: boolean } }).outputTrace)
  await expect.poll(async () => (await output())?.durations.length, {timeout: 60000}).toBe(2)
  await expect(page.locator('[data-liora-status]')).toContainText('Liora говорить')
  await page.getByRole('button', { name: 'Зупинити озвучення' }).click()
  await expect(page.locator('[data-liora-status]')).toHaveText('Озвучення зупинено.')
  await expect(page.locator('[data-liora-mic]')).toHaveAttribute('aria-pressed', 'false')
  await page.locator('[data-liora-close]').click()
  await expect.poll(async () => (await output())?.closed).toBe(true)
})

test('speech interrupts the voice without a second click or an extra chat turn', async ({ page, api }, info) => {
  test.skip(info.project.name !== 'desktop', 'Use Chromium with the Ukrainian voice model')
  test.setTimeout(75000)
  api.on('POST /chat/turn', { sse: reply(['Розкажіть про свій день, можна почати з маленької деталі.']) })
  await page.addInitScript(localRecognition)
  await openChat(page)
  await page.locator('[data-liora-open]').click()
  const mic = page.locator('[data-liora-mic]')
  const status = page.locator('[data-liora-status]')
  const say = (text: string, final = true) => page.evaluate(detail => {
    window.dispatchEvent(new CustomEvent('voice-turn', { detail }))
  }, { text, final })
  await mic.click()
  await expect(status).toContainText('Слухаю')
  await say('Привіт')
  await expect(status).toContainText('Можете перебити', { timeout: 60000 })
  await say('Розкажіть про свій день', false)
  await expect(status).toContainText('Можете перебити')
  await say('Зачекайте', false)
  await expect(status).toContainText('Слухаю')
  expect(api.count('POST /chat/turn')).toBe(1)
  await say('Зачекайте хвилинку')
  await expect.poll(() => api.count('POST /chat/turn')).toBe(2)
  await expect(mic).toHaveAttribute('aria-pressed', 'true')
  await mic.click()
  await expect(mic).toHaveAttribute('aria-pressed', 'false')
  await say('Пізній результат')
  expect(api.count('POST /chat/turn')).toBe(2)
})

test('a continuation while waiting is sent once after the first reply', async ({ page, api }) => {
  const pending = gate()
  api.on('POST /chat/turn', async () => {
    await pending.wait
    return { sse: reply(['Слухаю']) }
  })
  await page.addInitScript(localRecognition)
  await openChat(page)
  await page.locator('[data-liora-open]').click()
  await page.locator('[data-liora-sound]').click()
  const mic = page.locator('[data-liora-mic]')
  await mic.click()
  try {
    await expect(page.locator('[data-liora-status]')).toContainText('Слухаю')
    await page.evaluate(() => window.dispatchEvent(new Event('voice-turn')))
    await expect.poll(() => api.count('POST /chat/turn')).toBe(1)
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('voice-turn', {
      detail: { text: 'Ще одна деталь' },
    })))
    await expect(page.locator('[data-liora-status]')).toContainText('Додам вашу репліку')
    expect(api.count('POST /chat/turn')).toBe(1)
  } finally { pending.open() }
  await expect.poll(() => api.count('POST /chat/turn')).toBe(2)
  expect(JSON.stringify(api.bodies('POST /chat/turn')[1])).toContain('Ще одна деталь')
  await expect(mic).toHaveAttribute('aria-pressed', 'true')
  await mic.click()
})

test('stopping a spoken turn aborts the pending reply and leaves the mic usable', async ({ page, api }) => {
  const pending = gate()
  api.on('POST /chat/turn', async () => {
    await pending.wait
    return { sse: reply(['Пізня відповідь']) }
  })
  await page.addInitScript(() => {
    class Recognition {
      static async available() { return 'available' }
      processLocally = true
      onstart?: () => void
      onresult?: (e: unknown) => void
      start() {
        this.onstart?.()
        this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: 'Привіт' } }] })
      }
      abort() {}
    }
    Object.defineProperty(window, 'SpeechRecognition', { value: Recognition, configurable: true })
  })
  await openChat(page)
  await page.locator('[data-liora-open]').click()
  const mic = page.locator('[data-liora-mic]')
  try {
    await mic.click()
    await expect.poll(() => api.count('POST /chat/turn')).toBe(1)
    await expect(mic).toBeEnabled()
    await mic.click()
    await expect(mic).toHaveAttribute('aria-pressed', 'false')
    await expect(mic).toBeEnabled()
  } finally { pending.open() }
  await expect(page.locator('[data-liora-status]')).toHaveText('Відповідь зупинено.')
  await expect(page.locator('#liora-room')).not.toContainText('Пізня відповідь')
})

test('muted keyboard replies stay in the main chat and motion can be controlled separately', async ({ page, api }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  api.on('POST /chat/turn', { sse: reply(['Відповідь для перевірки. '.repeat(12)]) })
  await openChat(page)
  await page.locator('[data-liora-open]').click()
  const motion = page.locator('[data-liora-motion]')
  await expect(motion).toHaveAttribute('aria-pressed', 'false')
  await motion.click()
  await expect(motion).toHaveAttribute('aria-pressed', 'true')
  await page.locator('[data-liora-sound]').click()
  await page.locator('[data-liora-keyboard]').click()
  const field = page.locator('#liora-text input')
  for (let i = 1; i <= 2; i++) {
    await field.fill('Повідомлення ' + i)
    await field.press('Enter')
    await expect.poll(() => api.count('POST /chat/turn')).toBe(i)
    await expect(page.locator('[data-liora-status]')).toHaveText('Відповідь у чаті.')
    await expect(page.locator('#liora-room')).not.toContainText('Відповідь для перевірки.')
    await expect(page.locator('[data-liora-mic]')).toHaveAttribute('aria-pressed', 'false')
  }
  await page.locator('[data-liora-close]').click()
  await expect(page.getByText('Повідомлення 1', {exact:true})).toBeVisible()
  await expect(page.getByText('Повідомлення 2', {exact:true})).toBeVisible()
})

test('the floating Liora mark opens the home page', async ({ page }) => {
  await openChat(page)
  await page.locator('[data-liora-open]').click()
  const room = page.locator('#liora-room')
  const home = room.getByRole('link', { name: 'Liora — на головну' })
  await expect(home).toHaveAttribute('href', '/')
  // Reproduce the renderer's stacking order even on runners without WebGL.
  await room.locator('[data-liora-stage]').evaluate(stage => {
    if (!stage.querySelector('canvas')) stage.append(document.createElement('canvas'))
  })
  await home.locator('.brand__name').click({ trial: true })
  const top = await room.evaluate(el => el.querySelector('[data-liora-stage]')!.getBoundingClientRect().top - el.getBoundingClientRect().top)
  expect(Math.abs(top)).toBeLessThan(1)
  await home.locator('.brand__mark').click()
  await expect(page).toHaveURL(new URL('/', page.url()).href)
})

test('voice room prioritises the scene and keyboard fallback stays in this conversation', async ({ page }) => {
  await openChat(page)
  const opener = page.getByRole('button', { name: 'Розмовляти з Liora' })
  await opener.click()
  const room = page.getByRole('dialog', { name: 'Голосова кімната Liora' })
  const mic = room.getByRole('button', { name: 'Мікрофон', exact: true })
  const exit = room.getByRole('button', { name: 'Вийти до чату' })
  const keyboard = room.locator('[data-liora-keyboard]')
  const field = room.getByRole('textbox', { name: 'Написати Liora' })
  await expect(mic).toBeFocused()
  await expect(field).toBeHidden()
  await expect(keyboard).toHaveAttribute('aria-expanded', 'false')
  await keyboard.click()
  await expect(field).toBeFocused()
  await field.fill('Перевірка кімнати')
  await keyboard.click()
  await expect(field).toBeHidden()
  await keyboard.click()
  await expect(field).toHaveValue('Перевірка кімнати')
  await room.getByRole('button', { name: 'Надіслати' }).click()
  await expect(field).toHaveValue('')
  await expect(room.locator('[data-liora-caption]')).toHaveCount(0)

  // DOM geometry only: status and typing never cover the WebGL aperture.
  const layout = await room.evaluate((el) => {
    const box = (selector: string) => el.querySelector(selector)!.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    const s = box('[data-liora-stage]'), c = box('.liora-room__deck'), m = box('[data-liora-mic]'), e = box('[data-liora-close]')
    const k = box('[data-liora-keyboard]')
    const centerY = (rect: DOMRect) => rect.top + rect.height / 2
    return {
      viewport: r.width, stage: s.height, gap: c.top - s.bottom,
      micCenter: m.left + m.width / 2 - (r.left + r.width / 2),
      leftGap: m.left - e.right, rightGap: k.left - m.right,
      alignment: Math.max(Math.abs(centerY(e)-centerY(m)), Math.abs(centerY(k)-centerY(m))),
      bottom: r.bottom - m.bottom,
    }
  })
  expect(layout.viewport).toBeGreaterThan(300)
  expect(layout.stage).toBeGreaterThan(150)
  expect(layout.gap).toBeGreaterThanOrEqual(-1)
  expect(Math.abs(layout.micCenter)).toBeLessThan(2)
  expect(layout.leftGap).toBeGreaterThan(0)
  expect(Math.abs(layout.leftGap - layout.rightGap)).toBeLessThan(2)
  expect(layout.alignment).toBeLessThan(2)
  expect(layout.bottom).toBeGreaterThanOrEqual(0)
  expect(layout.bottom).toBeLessThan(45)
  await exit.click()
  await opener.click()
  await expect(field).toBeHidden()
  await expect(room.locator('[data-liora-caption]')).toBeHidden()
  await room.locator('.brand__name').click()
  await expect(page.getByRole('button', { name: 'Залишитися', exact: true })).toBeVisible()
  await expect(room).not.toBeVisible()
  await page.getByRole('button', { name: 'Піти', exact: true }).click()
  await expect(page).toHaveURL(new URL('/', page.url()).href)
})
