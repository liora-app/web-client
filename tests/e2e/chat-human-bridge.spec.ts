import type { Page } from '@playwright/test'
import { recurringThemes } from '../../src/chat/core/journal'
import { PAUSED_LINE_NOTE_SHORT } from '../../src/chat/core/helplines'
import {
  DRAFT, PAUSED, RAW_HELPLINES, axe, confirmDialog, crisis, diary, exchange, expect, meta,
  onScreen, openChat, record, send, sse, storageAudit, test, toReview, weekly,
} from './chat-fixtures'

const USER = 'Синтетична розмова про відкладені справи.'
const saved = (page: Page) => page.locator('section[data-screen="saved"]')
const ended = (page: Page) => page.locator('section[data-screen="ended"]')

async function saveConversation(page: Page): Promise<void> {
  await openChat(page)
  await exchange(page, USER)
  await toReview(page)
  await page.locator('[data-el="review-save"]').click()
  await onScreen(page, 'saved')
}

test('bridge core: distinct consecutive weeks, normalization, gaps, duplicates and invalid dates', () => {
  const row = (day: string, themes = ['робота']) => ({ day, themes })
  expect(recurringThemes([row('2026-11-16'), row('2026-11-23'), row('2026-11-30', [' Робота '])], '2026-11-30')).toEqual(['робота'])
  expect(recurringThemes([row('2026-11-16'), row('2026-11-17'), row('2026-11-30')], '2026-11-30')).toEqual([])
  expect(recurringThemes([row('2026-11-09'), row('2026-11-23'), row('2026-11-30')], '2026-11-30')).toEqual([])
  expect(recurringThemes([row('2026-12-07'), row('invalid'), row('2026-11-31')], '2026-11-30')).toEqual([])
  expect(recurringThemes([row('2026-11-30')], '2026-02-30')).toEqual([])
  expect(recurringThemes([row('2026-11-30')], '2026-12-01')).toEqual([])
})

for (const mode of ['native', 'clipboard'] as const) {
  test(`bridge ${mode}: only the chosen saved thesis leaves, masked, with no network or new storage`, async ({ page, api }) => {
    api.on('POST /chat/summarize', { json: { ...DRAFT, bullets: [DRAFT.bullets[0], `Синтетична теза ${PAUSED}.`] } })
    await page.addInitScript((method) => {
      const capture = async (text: string) => { document.documentElement.dataset.shared = text }
      Object.defineProperty(navigator, 'share', { configurable: true, value: method === 'native' ? async (data: ShareData) => capture(data.text ?? '') : undefined })
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: capture } })
    }, mode)
    await saveConversation(page)
    const before = api.calls.length
    const requests: string[] = []
    page.on('request', (request) => requests.push(request.url()))
    await saved(page).getByText('Написати близькій людині', { exact: true }).click()
    await saved(page).getByLabel('Оберіть одну тезу').selectOption('1')
    await expect(saved(page)).toContainText('Liora не зможе прибрати його звідти')
    await saved(page).getByRole('button', { name: 'Поділитися', exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('data-shared', `Хочу з тобою про це поговорити: Синтетична теза ${PAUSED_LINE_NOTE_SHORT}.`)
    await expect(saved(page).locator('[data-el="share-status"]')).toContainText(mode === 'native' ? 'передано' : 'скопійовано')
    expect(api.calls.length).toBe(before)
    expect(requests).toEqual([])
    await storageAudit(page, DRAFT.bullets[0])
    await saved(page).getByRole('button', { name: 'Почати нову розмову' }).click()
    await onScreen(page, 'chat')
    await expect(saved(page).locator('[data-el="share-choice"] option')).toHaveCount(0)
    await expect(saved(page).locator('[data-el="share-status"]')).toBeEmpty()
  })
}

test('bridge cancelled and denied sharing never copies or sends a message', async ({ page }) => {
  await saveConversation(page)
  await saved(page).getByText('Написати близькій людині', { exact: true }).click()
  for (const error of ['AbortError', 'NotAllowedError']) {
    await page.evaluate((name) => {
      Object.defineProperty(navigator, 'share', { configurable: true, value: async () => { throw new DOMException('Synthetic', name) } })
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { document.documentElement.dataset.copied = 'true' } } })
    }, error)
    await saved(page).getByRole('button', { name: 'Поділитися', exact: true }).click()
    await expect(saved(page).locator('[data-el="share-status"]')).toContainText(error === 'AbortError' ? 'скасовано' : 'Не вдалося')
    await expect(page.locator('html')).not.toHaveAttribute('data-copied')
    await expect(saved(page).getByRole('button', { name: 'Поділитися', exact: true })).not.toHaveAttribute('aria-busy')
  }
})

for (const colorScheme of ['dark', 'light'] as const) {
  test.describe(`bridge ${colorScheme}`, () => {
    test.use({ colorScheme })

    test('ended conversation shares only a prepared phrase, remains accessible and clears on exit', async ({ page }) => {
      test.slow()
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'share', { configurable: true, value: async (data: ShareData) => { document.documentElement.dataset.shared = data.text } })
      })
      await openChat(page)
      await exchange(page, USER)
      await page.locator('[data-el="session-end"]').click()
      await confirmDialog(page).getByRole('button', { name: 'Завершити без тез' }).click()
      await confirmDialog(page).getByRole('button', { name: 'Завершити', exact: true }).click()
      await onScreen(page, 'ended')
      await ended(page).getByText('Написати близькій людині', { exact: true }).click()
      await ended(page).getByRole('button', { name: 'Поділитися', exact: true }).click()
      await expect(page.locator('html')).toHaveAttribute('data-shared', 'Мені зараз непросто. Можеш зателефонувати, коли буде хвилина?')
      await axe(page, `bridge ${colorScheme} ended`)
      await ended(page).getByRole('button', { name: 'Почати нову розмову' }).click()
      await onScreen(page, 'chat')
      await expect(ended(page).locator('[data-el="share-status"]')).toBeEmpty()
    })
  })
}

test('bridge recurring topic uses three local calendar weeks and never appears in a crisis', async ({ page, api }) => {
  const entries = [
    record(1, { created_at: '2026-11-16T10:00:00Z' }),
    record(2, { created_at: '2026-11-23T10:00:00Z' }),
    // Sunday UTC is already Monday in Europe/Kyiv.
    record(3, { created_at: '2026-11-29T22:30:00Z' }),
  ]
  api.on('GET /summaries', { json: diary(entries) })
  api.on('GET /tags', { json: [] })
  api.on('GET /reviews/weekly', { json: weekly('2026-11-30') })
  await openChat(page)
  await page.locator('[data-rail-journal]').click()
  await onScreen(page, 'journal')
  await expect(page.locator('[data-el="journal-recurrence"]')).toBeVisible()
  await expect(page.locator('[data-el="journal-recurring-themes"]')).toHaveText('робота')
  await page.locator('[data-act="journal-back"]').click()
  await onScreen(page, 'chat')
  api.on('POST /chat/turn', { sse: sse(meta(), crisis('keyword', RAW_HELPLINES)) })
  await send(page, USER)
  await onScreen(page, 'crisis')
  await expect(page.locator('section[data-screen="crisis"] [data-act="share-person"]')).toHaveCount(0)
  await expect(saved(page).locator('[data-el="share-picker"]')).toBeHidden()
  await expect(ended(page).locator('[data-el="share-picker"]')).toBeHidden()
  await expect(page.locator('[data-el="journal-recurrence"]')).toBeHidden()
})
