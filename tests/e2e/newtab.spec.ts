import { expect, test } from './fixtures'

test('覆盖浏览器的新标签页', async ({ extensionContext }) => {
  const page = await extensionContext.newPage()

  await page.goto('chrome://newtab/')

  await expect(page).toHaveURL(/^chrome-extension:\/\//)
  await expect(page.getByRole('heading', { name: '新标签页' })).toBeVisible()
  await expect(page.locator('time')).toBeVisible()
})
