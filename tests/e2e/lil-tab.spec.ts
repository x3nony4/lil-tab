import { expect, test } from './fixtures'

test('覆盖浏览器的新标签页并显示正式名称', async ({ extensionContext }) => {
  const page = await extensionContext.newPage()

  await page.goto('chrome://newtab/')

  await expect(page).toHaveURL(/^chrome-extension:\/\//)
  await expect(page.getByRole('heading', { name: '微页 - LilTab' })).toBeVisible()
  await expect(page.locator('time')).toBeVisible()
  await expect(page.getByRole('searchbox', { name: '搜索' })).toBeVisible()

  const permissions = await page.evaluate(() => {
    const runtime = (
      globalThis as typeof globalThis & {
        chrome?: {
          runtime?: {
            getManifest: () => { permissions?: string[] }
          }
        }
      }
    ).chrome?.runtime

    return runtime?.getManifest().permissions ?? []
  })

  expect(permissions).toEqual(['storage'])
})

test('在窄屏设置面板中管理焦点且不产生横向溢出', async ({ extensionContext }) => {
  const page = await extensionContext.newPage()
  await page.setViewportSize({ width: 320, height: 640 })

  await page.goto('chrome://newtab/')
  await expect(page).toHaveURL(/^chrome-extension:\/\//)

  const openSettings = page.getByRole('button', { name: '打开设置' })
  await expect(openSettings).toBeVisible()
  await expect.poll(() => page.evaluate(() => {
    return document.documentElement.scrollWidth > document.documentElement.clientWidth
  })).toBe(false)

  await openSettings.click()

  const dialog = page.getByRole('dialog', { name: '设置' })
  const closeSettings = page.getByRole('button', { name: '关闭设置' })
  await expect(dialog).toBeVisible()
  await expect(closeSettings).toBeFocused()

  const panelBox = await dialog.boundingBox()
  expect(panelBox).not.toBeNull()
  expect(panelBox?.x).toBeGreaterThanOrEqual(0)
  expect((panelBox?.x ?? 0) + (panelBox?.width ?? 0)).toBeLessThanOrEqual(320)
  await expect.poll(() => page.evaluate(() => {
    return document.documentElement.scrollWidth > document.documentElement.clientWidth
  })).toBe(false)

  const addEngine = page.getByRole('button', { name: '添加搜索引擎' })
  await addEngine.click()
  await expect(page.getByRole('form', { name: '自定义搜索引擎' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => {
    return document.documentElement.scrollWidth > document.documentElement.clientWidth
  })).toBe(false)

  await page.getByRole('button', { name: '取消' }).click()
  await expect(addEngine).toBeFocused()

  await page.keyboard.press('Escape')

  await expect(dialog).toBeHidden()
  await expect(openSettings).toBeFocused()
})

test('在两个新标签页之间合并并同步本地配置', async ({ extensionContext }) => {
  const firstPage = await extensionContext.newPage()
  const secondPage = await extensionContext.newPage()

  await Promise.all([
    firstPage.goto('chrome://newtab/'),
    secondPage.goto('chrome://newtab/'),
  ])
  await expect(firstPage).toHaveURL(/^chrome-extension:\/\//)
  await expect(secondPage).toHaveURL(/^chrome-extension:\/\//)

  const firstThemeButton = firstPage.getByRole('button', { name: '切换到深色模式' })
  await expect(firstThemeButton).toBeEnabled()
  await expect(secondPage.getByRole('button', { name: '切换到深色模式' })).toBeEnabled()

  await firstThemeButton.click()

  await expect(firstPage.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(secondPage.locator('html')).toHaveAttribute('data-theme', 'dark')

  await secondPage.getByRole('button', { name: '打开设置' }).click()
  const defaultEngine = secondPage.getByRole('combobox', { name: '默认搜索引擎' })
  await defaultEngine.selectOption('google')

  await expect(defaultEngine).toBeEnabled()
  await expect(firstPage.getByRole('combobox', { name: '搜索引擎' })).toHaveValue('google')

  await firstPage.reload()

  await expect(firstPage.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(firstPage.getByRole('combobox', { name: '搜索引擎' })).toHaveValue('google')
})

test('在提交前不联网并在提交后于当前标签页执行 Bing 搜索', async ({ extensionContext }) => {
  const externalRequests: string[] = []
  extensionContext.on('request', (request) => {
    if (/^https?:\/\//.test(request.url())) {
      externalRequests.push(request.url())
    }
  })

  const page = await extensionContext.newPage()
  await page.goto('chrome://newtab/')
  await expect(page).toHaveURL(/^chrome-extension:\/\//)

  const expectedUrl = 'https://www.bing.com/search?q=%E5%BE%AE%E9%A1%B5%20%E6%9C%AC%E5%9C%B0%E4%BC%98%E5%85%88'
  const pagesBeforeSubmit = extensionContext.pages().length
  const searchInput = page.getByRole('searchbox', { name: '搜索' })

  await searchInput.fill('微页 本地优先')
  await page.waitForTimeout(300)
  expect(externalRequests).toEqual([])

  await extensionContext.route('https://www.bing.com/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><title>Bing search result</title><h1>Search result</h1>',
  }))

  await searchInput.press('Enter')
  await page.waitForURL(expectedUrl)

  expect(externalRequests).toEqual([expectedUrl])
  expect(extensionContext.pages()).toHaveLength(pagesBeforeSubmit)
})

test('通过设置创建的自定义搜索引擎可以持久化并执行搜索', async ({ extensionContext }) => {
  const externalRequests: string[] = []
  extensionContext.on('request', (request) => {
    if (/^https?:\/\//.test(request.url())) {
      externalRequests.push(request.url())
    }
  })

  const page = await extensionContext.newPage()
  await page.goto('chrome://newtab/')
  await expect(page).toHaveURL(/^chrome-extension:\/\//)

  await page.getByRole('button', { name: '打开设置' }).click()
  await page.getByRole('button', { name: '添加搜索引擎' }).click()
  await page.getByLabel('名称').fill('文档搜索')
  await page.getByLabel('搜索模板').fill('https://search.example/results?q={query}')
  await page.getByRole('button', { name: '保存' }).click()

  const openSettings = page.getByRole('button', { name: '打开设置' })
  await expect(openSettings).toBeEnabled()
  await expect(
    page.getByRole('list', { name: '搜索引擎' }).getByText('文档搜索', { exact: true }),
  ).toBeVisible()

  await page.reload()
  await expect(page).toHaveURL(/^chrome-extension:\/\//)
  await expect(openSettings).toBeEnabled()
  await expect(page.getByRole('combobox', { name: '搜索引擎' })).toContainText('文档搜索')

  await page.getByRole('combobox', { name: '搜索引擎' }).selectOption({ label: '文档搜索' })
  const searchInput = page.getByRole('searchbox', { name: '搜索' })
  const expectedUrl = 'https://search.example/results?q=%E6%9C%AC%E5%9C%B0%20%E9%85%8D%E7%BD%AE'

  await searchInput.fill('本地 配置')
  expect(externalRequests).toEqual([])

  await extensionContext.route('https://search.example/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><title>Custom search result</title><h1>Search result</h1>',
  }))

  await searchInput.press('Enter')
  await page.waitForURL(expectedUrl)

  expect(externalRequests).toEqual([expectedUrl])
})
