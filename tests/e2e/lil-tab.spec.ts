import type { Page } from '@playwright/test'
import { Buffer } from 'node:buffer'
import { createServer } from 'node:http'
import { expect, test } from './fixtures'

async function setDockEnabled(
  page: Page,
  enabled: boolean,
  expectedCurrent?: boolean,
) {
  await page.getByRole('button', { name: '打开设置' }).click()
  const settings = page.getByRole('dialog', { name: '设置' })
  const toggle = settings.getByRole('switch', { name: '启用 Dock 栏' })
  if (expectedCurrent === true) {
    await expect(toggle).toBeChecked()
  }
  else if (expectedCurrent === false) {
    await expect(toggle).not.toBeChecked()
  }

  if (enabled) {
    await toggle.check()
    await expect(toggle).toBeChecked()
  }
  else {
    await toggle.uncheck()
    await expect(toggle).not.toBeChecked()
  }
  await expect(toggle).toBeEnabled()
  await settings.getByRole('button', { name: '关闭设置' }).click()
  await expect(settings).toBeHidden()
}

async function addDockItem(page: Page, name: string, url: string) {
  const dock = page.getByRole('region', { name: 'Dock 栏' })
  await dock.getByRole('button', { name: '添加 Dock 项' }).click()
  const dialog = page.getByRole('dialog', { name: '添加 Dock 项' })
  await dialog.getByRole('textbox', { name: '名称' }).fill(name)
  await dialog.getByRole('textbox', { name: '网址' }).fill(url)
  await dialog.getByRole('button', { name: '保存' }).click()
  await expect(dialog).toBeHidden()
}

async function createRasterImageBase64(page: Page, mimeType: 'image/jpeg' | 'image/png' | 'image/webp') {
  return page.evaluate(async (type) => {
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 320
    const context = canvas.getContext('2d')
    if (!context) {
      throw new Error('Expected a 2D canvas context')
    }

    const image = context.createImageData(canvas.width, canvas.height)
    let seed = 0x12345678
    for (let offset = 0; offset < image.data.length; offset += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      image.data[offset] = seed & 0xFF
      image.data[offset + 1] = (seed >>> 8) & 0xFF
      image.data[offset + 2] = (seed >>> 16) & 0xFF
      image.data[offset + 3] = 0xFF
    }
    context.putImageData(image, 0, 0)

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) {
          resolve(result)
        }
        else {
          reject(new Error(`Could not encode ${type}`))
        }
      }, type, 0.95)
    })
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let binary = ''
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
    }
    return btoa(binary)
  }, mimeType)
}

test('覆盖浏览器的新标签页并显示正式名称', async ({ extensionContext }) => {
  const page = await extensionContext.newPage()

  await page.goto('chrome://newtab/')

  await expect(page).toHaveURL(/^chrome-extension:\/\//)
  await expect(page.getByRole('heading', { name: '微页 - LilTab' })).toBeVisible()
  await expect(page.locator('time')).toBeVisible()
  await expect(page.getByRole('searchbox', { name: '搜索' })).toBeVisible()

  const manifestPermissions = await page.evaluate(() => {
    const runtime = (
      globalThis as typeof globalThis & {
        chrome?: {
          runtime?: {
            getManifest: () => {
              permissions?: string[]
              optional_host_permissions?: string[]
            }
          }
        }
      }
    ).chrome?.runtime

    const manifest = runtime?.getManifest()
    return {
      permissions: manifest?.permissions ?? [],
      optionalHostPermissions: manifest?.optional_host_permissions ?? [],
    }
  })

  expect(manifestPermissions).toEqual({
    permissions: ['storage'],
    optionalHostPermissions: ['http://*/*', 'https://*/*'],
  })

  const grantedPermissions = await page.evaluate(async () => {
    const runtime = (
      globalThis as typeof globalThis & {
        chrome?: {
          permissions?: {
            getAll: () => Promise<{
              origins?: string[]
              permissions?: string[]
            }>
          }
        }
      }
    ).chrome?.permissions

    return runtime
      ? runtime.getAll()
      : undefined
  })
  expect(grantedPermissions?.permissions).toContain('storage')
  expect(grantedPermissions?.origins ?? []).toEqual([])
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
  await expect(dialog.getByRole('heading', { name: '跨设备同步' })).toBeVisible()
  await expect(dialog.getByLabel('WebDAV 目录地址')).toBeVisible()
  await expect(dialog.getByLabel('用户名')).toBeVisible()
  await expect(dialog.getByLabel('密码')).toBeVisible()
  await expect(dialog).toContainText('建议使用应用专用密码')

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

test('在真实新标签页中完成 Dock 配置、排序与窄屏布局', async ({ extensionContext }) => {
  const externalRequests: string[] = []
  extensionContext.on('request', (request) => {
    if (/^https?:\/\//.test(request.url())) {
      externalRequests.push(request.url())
    }
  })

  const page = await extensionContext.newPage()
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('chrome://newtab/')
  await expect(page).toHaveURL(/^chrome-extension:\/\//)
  await expect(page.getByRole('heading', { name: '微页 - LilTab' })).toBeVisible()

  const stableLocators = [
    page.locator('main p').first(),
    page.locator('time'),
    page.getByRole('heading', { name: '微页 - LilTab' }),
    page.getByRole('searchbox', { name: '搜索' }),
  ]
  const initialBoxes = await Promise.all(stableLocators.map(locator => locator.boundingBox()))
  const expectMainPositionsUnchanged = async () => {
    const currentBoxes = await Promise.all(stableLocators.map(locator => locator.boundingBox()))
    currentBoxes.forEach((current, index) => {
      const initial = initialBoxes[index]
      if (!current || !initial) {
        throw new Error('Expected the main content to remain visible')
      }
      expect(Math.abs(current.x - initial.x)).toBeLessThan(0.5)
      expect(Math.abs(current.y - initial.y)).toBeLessThan(0.5)
      expect(Math.abs(current.width - initial.width)).toBeLessThan(0.5)
      expect(Math.abs(current.height - initial.height)).toBeLessThan(0.5)
    })
  }
  await setDockEnabled(page, true, false)

  const dock = page.getByRole('region', { name: 'Dock 栏' })
  await expect(dock).toBeVisible()
  await expect(dock.getByText('还没有 Dock 项')).toBeVisible()
  const addDockItem = dock.getByRole('button', { name: '添加 Dock 项' })
  await expect(addDockItem).toBeVisible()
  await expectMainPositionsUnchanged()

  await addDockItem.click()
  let dialog = page.getByRole('dialog', { name: '添加 Dock 项' })
  await dialog.getByRole('textbox', { name: '名称' }).fill('Broken')
  await dialog.getByRole('textbox', { name: '网址' }).fill('ftp://example.com')
  await dialog.getByRole('button', { name: '保存' }).click()
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('请输入以 http:// 或 https:// 开头的完整网址')

  await dialog.getByRole('textbox', { name: '名称' }).fill('Docs')
  await dialog.getByRole('textbox', { name: '网址' }).fill('https://example.com/docs')
  await dialog.getByRole('button', { name: '保存' }).click()
  await expect(dialog).toBeHidden()
  await expect(dock.getByRole('link', { name: 'Docs' })).toHaveAttribute(
    'href',
    'https://example.com/docs',
  )
  await expect(dock.getByText('还没有 Dock 项')).toBeHidden()

  await addDockItem.click()
  dialog = page.getByRole('dialog', { name: '添加 Dock 项' })
  await dialog.getByRole('textbox', { name: '网址' }).fill('https://Example.org/path')
  await dialog.getByRole('button', { name: '保存' }).click()
  await expect(dialog).toBeHidden()
  await expect(dock.getByRole('link', { name: 'example.org' })).toBeVisible()

  await dock.getByRole('button', { name: '编辑 Dock 项：Docs' }).click()
  const editDialog = page.getByRole('dialog', { name: '编辑 Dock 项' })
  await expect(editDialog.getByRole('textbox', { name: '名称' })).toHaveValue('Docs')
  await expect(editDialog.getByRole('textbox', { name: '网址' })).toHaveValue('https://example.com/docs')
  await editDialog.getByRole('textbox', { name: '名称' }).fill('Documentation')
  await editDialog.getByRole('textbox', { name: '网址' }).fill('https://example.com/guide')
  await editDialog.getByRole('button', { name: '保存' }).click()
  await expect(editDialog).toBeHidden()
  const documentationLink = dock.getByRole('link', { name: 'Documentation' })
  await expect(documentationLink).toHaveAttribute('href', 'https://example.com/guide')
  expect(await documentationLink.getAttribute('target')).toBeNull()

  await dock.getByRole('button', { name: '后移：Documentation' }).click()
  const dockLinkNames = () => {
    return dock
      .getByRole('link')
      .evaluateAll(links => links.map(link => link.getAttribute('aria-label')))
  }
  await expect.poll(dockLinkNames).toEqual(['example.org', 'Documentation'])

  await page.reload()
  await expect(dock).toBeVisible()
  await expect.poll(dockLinkNames).toEqual(['example.org', 'Documentation'])

  const documentationItem = dock.locator('li').filter({ hasText: 'Documentation' })
  const exampleItem = dock.locator('li').filter({ hasText: 'example.org' })
  await documentationItem.locator('[draggable="true"]').dragTo(exampleItem)
  await expect.poll(dockLinkNames).toEqual(['Documentation', 'example.org'])

  await setDockEnabled(page, false)
  await expect(dock).toBeHidden()
  await expectMainPositionsUnchanged()
  await setDockEnabled(page, true)
  await expect(dock).toBeVisible()
  await expectMainPositionsUnchanged()

  await page.setViewportSize({ width: 320, height: 640 })
  await expect.poll(() => page.evaluate(() => {
    return document.documentElement.scrollWidth > document.documentElement.clientWidth
  })).toBe(false)
  const itemsScroller = dock.locator('ul').locator('..')
  await expect.poll(() => itemsScroller.evaluate((element) => {
    return element.scrollWidth > element.clientWidth
  })).toBe(true)
  const addBox = await addDockItem.boundingBox()
  const dockBox = await dock.boundingBox()
  const searchBox = await page.getByRole('searchbox', { name: '搜索' }).boundingBox()
  if (!addBox || !dockBox || !searchBox) {
    throw new Error('Expected the Dock controls and search box to stay visible on narrow screens')
  }
  expect(addBox.x).toBeGreaterThanOrEqual(0)
  expect(addBox.x + addBox.width).toBeLessThanOrEqual(320)
  expect(addBox.y + addBox.height).toBeLessThanOrEqual(640)
  expect(searchBox.y + searchBox.height).toBeLessThanOrEqual(dockBox.y)

  for (let index = 0; index < 20; index += 1) {
    await page.keyboard.press('Tab')
    if (await documentationLink.evaluate(element => document.activeElement === element)) {
      break
    }
  }
  expect(await documentationLink.evaluate(element => document.activeElement === element)).toBe(true)
  const focusOutline = await documentationLink.evaluate((element) => {
    const style = getComputedStyle(element)
    return {
      style: style.outlineStyle,
      width: Number.parseFloat(style.outlineWidth),
    }
  })
  expect(focusOutline.style).not.toBe('none')
  expect(focusOutline.width).toBeGreaterThan(0)

  await page.getByRole('button', { name: '切换到深色模式' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(dock).toBeVisible()
  await expect.poll(() => page.evaluate(() => {
    return document.documentElement.scrollWidth > document.documentElement.clientWidth
  })).toBe(false)

  const deleteExample = dock.getByRole('button', { name: '删除 Dock 项：example.org' })
  await deleteExample.click()
  let confirmation = page.getByRole('alertdialog', { name: '删除 Dock 项' })
  await expect(confirmation).toBeVisible()
  await confirmation.getByRole('button', { name: '取消' }).click()
  await expect(confirmation).toBeHidden()
  await expect(dock.getByRole('link', { name: 'example.org' })).toBeVisible()

  await deleteExample.click()
  confirmation = page.getByRole('alertdialog', { name: '删除 Dock 项' })
  await confirmation.getByRole('button', { name: '确认删除' }).click()
  await expect(confirmation).toBeHidden()
  await expect(dock.getByRole('link', { name: 'example.org' })).toHaveCount(0)
  await expect(documentationLink).toBeVisible()

  const narrowStableLocators = [
    page.locator('time'),
    page.getByRole('heading', { name: '微页 - LilTab' }),
    page.getByRole('searchbox', { name: '搜索' }),
  ]
  const narrowBoxes = await Promise.all(narrowStableLocators.map(locator => locator.boundingBox()))
  await setDockEnabled(page, false)
  await expect(dock).toBeHidden()
  const boxesAfterToggle = await Promise.all(narrowStableLocators.map(locator => locator.boundingBox()))
  boxesAfterToggle.forEach((current, index) => {
    const initial = narrowBoxes[index]
    if (!current || !initial) {
      throw new Error('Expected the narrow main content to remain visible')
    }
    expect(Math.abs(current.x - initial.x)).toBeLessThan(0.5)
    expect(Math.abs(current.y - initial.y)).toBeLessThan(0.5)
  })
  expect(externalRequests).toEqual([])

  await setDockEnabled(page, true)
  await expect(dock).toBeVisible()
  await extensionContext.route('https://example.com/guide', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><title>Dock target</title><h1>Dock target</h1>',
  }))
  const pagesBeforeActivation = extensionContext.pages().length
  await documentationLink.click()
  await expect(page).toHaveURL('https://example.com/guide')
  expect(extensionContext.pages()).toHaveLength(pagesBeforeActivation)
})

test('在真实 Chrome 中本地压缩并持久化 PNG、JPEG 与静态 WebP 图标', async ({ extensionContext }) => {
  const externalRequests: string[] = []
  extensionContext.on('request', (request) => {
    if (/^https?:\/\//.test(request.url())) {
      externalRequests.push(request.url())
    }
  })

  const page = await extensionContext.newPage()
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('chrome://newtab/')
  await expect(page).toHaveURL(/^chrome-extension:\/\//)
  await setDockEnabled(page, true)
  await page.getByRole('region', { name: 'Dock 栏' })
    .getByRole('button', { name: '添加 Dock 项' })
    .click()

  const dialog = page.getByRole('dialog', { name: '添加 Dock 项' })
  await dialog.getByRole('textbox', { name: '名称' }).fill('Local Icon')
  await dialog.getByRole('textbox', { name: '网址' }).fill('https://local-icon.example/')
  await expect.poll(() => page.evaluate(() => {
    return document.documentElement.scrollWidth > document.documentElement.clientWidth
  })).toBe(false)

  const fileInput = dialog.locator('input[type="file"]')
  const uploadButton = dialog.getByRole('button', { name: '上传图标' })
  let previousSource = ''
  const formats = [
    ['PNG', 'image/png', 'icon.png'],
    ['JPEG', 'image/jpeg', 'icon.jpg'],
    ['WebP', 'image/webp', 'icon.webp'],
  ] as const

  for (const [label, mimeType, filename] of formats) {
    const base64 = await createRasterImageBase64(page, mimeType)
    const sourceBytes = Buffer.from(base64, 'base64')
    expect(sourceBytes.length, `${label} source should require compression`).toBeGreaterThan(16 * 1024)

    const upload = {
      name: filename,
      mimeType,
      buffer: sourceBytes,
    }
    if (label === 'PNG') {
      const [fileChooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        uploadButton.click(),
      ])
      await fileChooser.setFiles(upload)
    }
    else {
      await fileInput.setInputFiles(upload)
    }
    await expect(uploadButton).toBeEnabled()
    const preview = dialog.locator('img').first()
    await expect.poll(() => preview.getAttribute('src')).not.toBe(previousSource)

    const source = await preview.getAttribute('src')
    if (!source) {
      throw new Error(`Expected a ${label} icon preview`)
    }
    const separator = source.indexOf(',')
    expect(source.slice(0, separator)).toMatch(/^data:image\/(?:jpeg|png|webp);base64$/)
    const finalBytes = Buffer.from(source.slice(separator + 1), 'base64')
    expect(finalBytes.length, `${label} final icon should be at most 16 KiB`)
      .toBeLessThanOrEqual(16 * 1024)
    previousSource = source
  }

  await fileInput.setInputFiles({
    name: 'icon.png',
    mimeType: 'image/png',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><path /></svg>'),
  })
  await expect(dialog.getByRole('alert')).toContainText('不支持 SVG 图像')
  await expect(dialog.locator('img').first()).toHaveAttribute('src', previousSource)
  await expect.poll(() => page.evaluate(() => {
    return document.documentElement.scrollWidth > document.documentElement.clientWidth
  })).toBe(false)

  await dialog.getByRole('button', { name: '保存' }).click()
  await expect(dialog).toBeHidden()
  const dock = page.getByRole('region', { name: 'Dock 栏' })
  const dockIcon = dock.getByRole('link', { name: 'Local Icon' }).locator('img')
  await expect(dockIcon).toHaveAttribute('src', previousSource)

  await page.reload()
  await expect(page).toHaveURL(/^chrome-extension:\/\//)
  await expect(dock.getByRole('link', { name: 'Local Icon' }).locator('img'))
    .toHaveAttribute('src', previousSource)
  expect(externalRequests).toEqual([])
})

test('Dock 锚点保留中键和修饰键新标签页行为并让左键在当前页导航', async ({ extensionContext }) => {
  let serverDocumentLoads = 0
  const pageBody = '<!doctype html><title>Dock anchor target</title><h1>Dock anchor target</h1>'
  const server = createServer((request, response) => {
    if (request.url === '/favicon.ico') {
      response.writeHead(204, { 'cache-control': 'no-store' })
      response.end()
      return
    }
    if (request.url === '/anchor-target') {
      serverDocumentLoads += 1
    }
    response.writeHead(200, {
      'cache-control': 'no-store',
      'content-type': 'text/html; charset=utf-8',
    })
    response.end(pageBody)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })

  try {
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('Expected a local mock server port')
    }
    const targetOrigin = `http://127.0.0.1:${address.port}`
    const targetUrl = `${targetOrigin}/anchor-target`
    let routedDocumentLoads = 0
    const unexpectedExternalRequests: string[] = []
    extensionContext.on('request', (request) => {
      const url = request.url()
      if (/^https?:\/\//.test(url) && !url.startsWith(targetOrigin)) {
        unexpectedExternalRequests.push(url)
      }
    })
    await extensionContext.route(`${targetOrigin}/**`, (route) => {
      if (route.request().resourceType() === 'document') {
        routedDocumentLoads += 1
      }
      if (new URL(route.request().url()).pathname === '/favicon.ico') {
        return route.fulfill({ status: 204, body: '' })
      }
      return route.fulfill({
        status: 200,
        contentType: 'text/html',
        headers: { 'cache-control': 'no-store' },
        body: pageBody,
      })
    })

    const page = await extensionContext.newPage()
    await page.goto('chrome://newtab/')
    await expect(page).toHaveURL(/^chrome-extension:\/\//)
    await setDockEnabled(page, true)
    await addDockItem(page, 'Anchor Target', targetUrl)

    const dock = page.getByRole('region', { name: 'Dock 栏' })
    const link = dock.getByRole('link', { name: 'Anchor Target' })
    await expect(link).toHaveAttribute('href', targetUrl)

    const currentUrl = page.url()
    const pagesBeforeMiddleClick = new Set(extensionContext.pages())
    await link.click({ button: 'middle' })
    await expect.poll(() => {
      return extensionContext.pages().filter(candidate => !pagesBeforeMiddleClick.has(candidate)).length
    }).toBe(1)
    const middleClickPage = extensionContext.pages().find(candidate => !pagesBeforeMiddleClick.has(candidate))
    if (!middleClickPage) {
      throw new Error('Expected middle click to open a new tab')
    }
    await expect(middleClickPage).toHaveURL(targetUrl)
    await expect(page).toHaveURL(currentUrl)
    await expect(page.getByRole('heading', { name: '微页 - LilTab' })).toBeVisible()
    await middleClickPage.close()

    const pagesBeforeModifierClick = new Set(extensionContext.pages())
    await link.click({
      modifiers: ['ControlOrMeta'],
    })
    await expect.poll(() => {
      return extensionContext.pages().filter(candidate => !pagesBeforeModifierClick.has(candidate)).length
    }).toBe(1)
    const modifierClickPage = extensionContext.pages().find(candidate => !pagesBeforeModifierClick.has(candidate))
    if (!modifierClickPage) {
      throw new Error('Expected modifier click to open a new tab')
    }
    await expect(modifierClickPage).toHaveURL(targetUrl)
    await expect(page).toHaveURL(currentUrl)
    await expect(page.getByRole('heading', { name: '微页 - LilTab' })).toBeVisible()
    await modifierClickPage.close()

    const pagesBeforePlainClick = extensionContext.pages().length
    await link.click()
    await expect(page).toHaveURL(targetUrl)
    expect(extensionContext.pages()).toHaveLength(pagesBeforePlainClick)
    expect(routedDocumentLoads).toBeGreaterThanOrEqual(1)
    expect(routedDocumentLoads + serverDocumentLoads).toBeGreaterThanOrEqual(3)
    expect(unexpectedExternalRequests).toEqual([])
  }
  finally {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => {
      server.close(error => error
        ? reject(error)
        : resolve())
    })
  }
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
