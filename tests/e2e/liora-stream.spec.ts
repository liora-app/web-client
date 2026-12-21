import { crisis, done, expect, meta, openChat, streamTurns, test, token } from './chat-fixtures'

declare const process: { env: Record<string, string | undefined> }

test.skip(process.env.VITE_LIORA_VOICE !== '1', 'Voice preview is opt-in')
test.beforeEach(async ({page}, info) => {
  test.skip(info.project.name !== 'desktop', 'Real model test in Chromium')
  test.setTimeout(90000)
  await page.addInitScript(() => {
    const play = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      const el = document.documentElement
      el.dataset.starts = String(Number(el.dataset.starts || 0) + 1)
      play.apply(this,args)
    }
  })
})

test('a checked sentence plays before done, the final fragment plays once, the cached voice survives reload', async ({page}) => {
  const stream = await streamTurns(page)
  let downloads = 0
  page.on('request', r => { if (r.url().includes('.onnx?')) downloads++ })
  for (let round=0; round<2; round++) {
    await openChat(page)
    await page.locator('[data-liora-open]').click()
    await page.locator('[data-liora-keyboard]').click()
    await page.locator('#liora-text input').fill('Привіт')
    await page.locator('#liora-text input').press('Enter')
    await stream.requests(1)
    await stream.write(meta()+token('Привіт')+token('. ')+token('Я слу'))
    await expect(page.locator('html')).toHaveAttribute('data-starts','1',{timeout:45000})
    await stream.write(token('хаю')+done())
    await stream.close()
    await expect(page.locator('html')).toHaveAttribute('data-starts','2',{timeout:25000})
    await expect(page.locator('[data-liora-status]')).toContainText('Ваша черга', {timeout:15000})
    await expect(page.locator('html')).toHaveAttribute('data-starts','2')
    const cached = await page.evaluate(async () => (await (await caches.open('liora-public-models-v1')).keys()).map(r=>r.url))
    expect(cached.some(url=>url.includes('.onnx?'))).toBe(true)
    expect(cached.every(url=>url.includes('/avatar/'))).toBe(true)
  }
  expect(downloads).toBe(1)
})

test('late crisis stops playback and cancels the queued sentences', async ({ page }) => {
  const stream = await streamTurns(page)
  await openChat(page)
  await page.locator('[data-liora-open]').click()
  await page.locator('[data-liora-keyboard]').click()
  await page.locator('#liora-text input').fill('Добрий день')
  await page.locator('#liora-text input').press('Enter')
  await stream.requests(1)
  await stream.write(meta()+token('Розкажіть, як пройшов ваш день. Я слухаю.'))
  await expect(page.locator('html')).toHaveAttribute('data-starts','1',{timeout:45000})
  await stream.write(crisis('model'))
  await stream.close()
  await expect(page.locator('#liora-room')).not.toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-screen','crisis')
  await page.waitForTimeout(3500)
  await expect(page.locator('html')).toHaveAttribute('data-starts','1')
})

test('data saver suppresses all speculative model downloads', async ({page}) => {
  await page.addInitScript(() => Object.defineProperty(navigator,'connection',{value:{saveData:true,downlink:10,effectiveType:'4g'}}))
  const models: string[] = []
  page.on('request',r=> {if(r.url().includes('/avatar/') && r.url().includes('?v=')) models.push(r.url())})
  await openChat(page)
  await page.waitForTimeout(4300)
  expect(models).toEqual([])
})

test('warmup and reload reuse Vosk without opening a microphone in the background', async ({ page }) => {
  let downloads=0
  page.on('request',r=>{if (r.url().includes('uk-nano-v3.tar.gz')) downloads++})
  await page.addInitScript(() => {
    Object.defineProperty(navigator,'connection',{value:{saveData:false,downlink:10,effectiveType:'4g'}})
    Object.defineProperty(navigator,'deviceMemory',{value:8})
    Object.defineProperty(window,'SpeechRecognition',{value:undefined})
    Object.defineProperty(window,'webkitSpeechRecognition',{value:undefined})
    navigator.mediaDevices.getUserMedia=async()=>{
      document.documentElement.dataset.mic='requested'
      return new AudioContext().createMediaStreamDestination().stream
    }
  })
  for (let round=0;round<2;round++) {
    await openChat(page)
    if (!round) await expect.poll(()=>downloads,{timeout:30000}).toBe(1)
    await expect(page.locator('html')).not.toHaveAttribute('data-mic','requested')
    await page.locator('[data-liora-open]').click()
    await page.locator('[data-liora-mic]').click()
    await expect(page.locator('[data-liora-status]')).toContainText('Слухаю',{timeout:42000})
    await expect(page.locator('html')).toHaveAttribute('data-mic','requested')
    await page.locator('[data-liora-mic]').click()
    await page.locator('[data-liora-close]').click()
  }
  expect(downloads).toBe(1)
})
