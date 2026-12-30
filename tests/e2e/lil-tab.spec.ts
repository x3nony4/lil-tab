import { expect, test } from './fixtures'

test('覆盖浏览器的新标签页并显示正式名称', async ({ extensionContext }) => {
  const page = await extensionContext.newPage()

  await page.goto('chrome://newtab/')

  await expect(page).toHaveURL(/^chrome-extension:\/\//)
  await expect(page.getByRole('heading', { name: '微页 - LilTab' })).toBeVisible()
  await expect(page.locator('time')).toBeVisible()
})
