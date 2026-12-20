import {
  DRAFT, confirmDialog, exchange, expect, fail, onScreen, openChat, test,
} from './chat-fixtures'

test('Vercel release lifts the input when the visual viewport shrinks by 280px', async ({ page }, info) => {
  test.skip(info.project.name === 'desktop', 'Touch input only')
  await openChat(page)
  await exchange(page, 'Привіт')
  const field = page.locator('#composer-input')
  await field.focus()
  await expect(field).toBeFocused()
  const height = await page.evaluate(() => {
    const view = window.visualViewport!
    const height = view.height
    Object.defineProperty(view, 'height', { configurable: true, get: () => height - 280 })
    view.dispatchEvent(new Event('resize'))
    return view.height + view.offsetTop
  })
  await expect(page.locator('html')).toHaveAttribute('data-kb', '')
  await expect.poll(() => field.evaluate(node => node.getBoundingClientRect().bottom))
    .toBeLessThanOrEqual(height + 1)
  expect(await field.evaluate(node => node.getBoundingClientRect().top)).toBeGreaterThanOrEqual(0)
  await page.evaluate(() => {
    const view = window.visualViewport!
    Reflect.deleteProperty(view, 'height')
    view.dispatchEvent(new Event('resize'))
  })
  await expect(page.locator('html')).not.toHaveAttribute('data-kb', '')
  await expect(page.locator('.composer')).toHaveCSS('bottom', '0px')
})

test('Vercel release keeps the conversation at the daily draft limit and resumes manually', async ({ page, api }) => {
  api.on('POST /chat/summarize', fail(503, 'llm_quota'), { json: DRAFT })
  await openChat(page)
  await exchange(page, 'Привіт')
  await page.locator('[data-el="session-end"]').click()
  await confirmDialog(page).getByRole('button', { name: 'Підсумувати' }).click()
  await onScreen(page, 'summarizing')
  await expect(page.locator('[data-el="sum-status"]')).toContainText('Ліміт відповідей ШІ вичерпано')
  expect(api.count('POST /chat/summarize')).toBe(1)
  await page.getByRole('button', { name: 'Скласти ще раз' }).click()
  await onScreen(page, 'review')
  expect(api.count('POST /chat/summarize')).toBe(2)
  expect(api.count('POST /summaries')).toBe(0)
})
