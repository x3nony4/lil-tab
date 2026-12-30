import type { LocalConfig } from '@/entrypoints/newtab/config'
import type { DockIconProcessingErrorCode } from '@/entrypoints/newtab/dock-icon'
import { Buffer } from 'node:buffer'
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  DOCK_ICON_MAX_BYTES,
  DockIconProcessingError,
} from '@/entrypoints/newtab/dock-icon'
import {
  createDeferred,
  createLocalConfigHub,
  createTestEnvironment,
  mountNewTab,
  testMessages,
} from './helpers/new-tab'

const TEST_ICON_DATA = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const ALTERNATE_ICON_DATA = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAACXBIWXMAAAsTAAALEwEAmpwYAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAHESURBVHgBjVNNMgNREO5vxE+VhbmBbP1VcQJxgziA5NkwVuIE4QSRlbCacAC5QY5glGCZcYNYKKu89vUwaihEL+Z1Xnd/+frrfpBv1hi68PVFr1V0HSIjnu2L1atT+cWC7xcsboloJVDpiiKBoBXducpvALBPlgCtm+9Fq4Gg11nt7robF85M+yGTUgIlSkaYQruzFKefDKL7WlPh+16kqpAKgJEX3Fow3ohHBEsECC1GZg0d+3706Mo5QElVHKn2Lta62z9RJJOt3LdCP/Y3MvYNkyvXoAzRW/mHGXWAbQgWPluwjwKbRVqTjO2s58KyRaSmOnsbHjy46qRiKFK2XTbd9gY7jWwKpvbstPbpjs4LPf9l0aDet13JWjC1RSXlmEL5pzE35RGWorvaMTVY5FWVdNqTCt9pB5bvKGZcoiBNWxBu3kln7fJ4EgD35JAahBQvnpvHUckuA9V2sXiPy0V0JwYMnJwtx70iCPvONvXD/2r7g3oLKgaWsNHQe39dfAv27xTvOf+dMcj2gFqYz7fgjF5nJX8LOuTsmoxXLI/ZIRAkXwCyPch2/eN1qT7ZYdPZv69xQu9x04rBo/OVOM4B3gCn4dLeryIYgQAAAABJRU5ErkJggg=='
const UPLOADED_ICON = {
  source: 'upload',
  mediaType: 'image/png',
  data: TEST_ICON_DATA,
} as const
const WEBSITE_ICON = {
  source: 'website',
  mediaType: 'image/png',
  data: TEST_ICON_DATA,
} as const
const BASE_CONFIG: LocalConfig = {
  schemaVersion: 2,
  appearance: {
    theme: 'light',
  },
  search: {
    defaultEngine: 'bing',
    customEngines: [],
  },
  browser: {
    dockEnabled: false,
  },
  dock: {
    items: [],
  },
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('dock item title and icon enhancements', () => {
  it('renders a persisted Dock item icon after reopening', async () => {
    const storedItem = {
      id: 'dock-1',
      name: 'Docs',
      url: 'https://docs.example/',
      icon: {
        source: 'upload',
        mediaType: 'image/png',
        data: TEST_ICON_DATA,
      },
    } as const
    const hub = createLocalConfigHub({
      initialConfig: {
        ...BASE_CONFIG,
        browser: {
          dockEnabled: true,
        },
        dock: {
          items: [storedItem],
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const firstPage = mountNewTab(environment)

    await flushPromises()

    expect(firstPage.find('[role="alert"]').exists()).toBe(false)
    const image = firstPage.get('[aria-label="Dock 栏"] img')
    expect(image.attributes('src')).toBe(`data:image/png;base64,${TEST_ICON_DATA}`)
    expect(firstPage.get('[aria-label="Dock 栏"] a').text()).toContain('Docs')
    firstPage.unmount()

    const reopened = mountNewTab(environment)

    await flushPromises()

    expect(reopened.get('[aria-label="Dock 栏"] img').attributes('src')).toBe(
      `data:image/png;base64,${TEST_ICON_DATA}`,
    )
    expect(reopened.find('[role="alert"]').exists()).toBe(false)
    reopened.unmount()
  })

  it('uploads a local image, previews it, and persists it with source metadata', async () => {
    const hub = createLocalConfigHub({
      initialConfig: {
        ...BASE_CONFIG,
        browser: {
          dockEnabled: true,
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const prepareDockIconUpload = vi.fn(async () => UPLOADED_ICON)
    Object.assign(environment, { prepareDockIconUpload })
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await wrapper.get('button[aria-label="添加 Dock 项"]').trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    expect(dialog.find('button').text()).not.toContain('上传图标')
    expect(dialog.findAll('button').some(button => button.text() === '上传图标')).toBe(true)

    await dialog.get('input[name="name"]').setValue('Uploaded')
    await dialog.get('input[name="url"]').setValue('https://upload.example/')
    const fileInput = dialog.get('input[type="file"]')
    const file = new File([
      Uint8Array.from([0x89, 0x50, 0x4E, 0x47]),
    ], 'icon.png', {
      type: 'image/png',
    })
    Object.defineProperty(fileInput.element, 'files', {
      configurable: true,
      value: [file],
    })
    await fileInput.trigger('change')
    await flushPromises()

    expect(prepareDockIconUpload).toHaveBeenCalledWith(file)
    expect(dialog.get('img').attributes('src')).toBe(`data:image/png;base64,${TEST_ICON_DATA}`)

    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [
          {
            name: 'Uploaded',
            url: 'https://upload.example/',
            icon: UPLOADED_ICON,
          },
        ],
      },
    })
    expect(wrapper.get('[aria-label="Dock 栏"] img').attributes('src')).toBe(
      `data:image/png;base64,${TEST_ICON_DATA}`,
    )
    wrapper.unmount()

    const reopened = mountNewTab(environment)
    await flushPromises()

    expect(reopened.get('[aria-label="Dock 栏"] img').attributes('src')).toBe(
      `data:image/png;base64,${TEST_ICON_DATA}`,
    )
    reopened.unmount()
  })

  it.each([
    ['svg', 'dockIconSvgRejected'],
    ['animated', 'dockIconAnimatedRejected'],
    ['output-too-large', 'dockIconTooLarge'],
    ['source-too-large', 'dockIconSourceTooLarge'],
    ['unsupported', 'dockIconUnsupported'],
  ] as const)(
    'keeps the previous icon and explains rejected uploads: %s',
    async (code, messageKey) => {
      const originalIcon = {
        source: 'website',
        mediaType: 'image/png',
        data: TEST_ICON_DATA,
      } as const
      const hub = createLocalConfigHub({
        initialConfig: {
          ...BASE_CONFIG,
          browser: {
            dockEnabled: true,
          },
          dock: {
            items: [
              {
                id: 'dock-1',
                name: 'Docs',
                url: 'https://docs.example/',
                icon: originalIcon,
              },
            ],
          },
        },
      })
      const { environment } = createTestEnvironment(hub)
      Object.assign(environment, {
        prepareDockIconUpload: vi.fn(async () => {
          throw new DockIconProcessingError(code as DockIconProcessingErrorCode)
        }),
      })
      const wrapper = mountNewTab(environment)

      await flushPromises()
      await wrapper.get('button[aria-label="编辑 Dock 项：Docs"]').trigger('click')
      const dialog = wrapper.get('[role="dialog"]')
      const originalPreview = dialog.get('img').attributes('src')
      const fileInput = dialog.get('input[type="file"]')
      Object.defineProperty(fileInput.element, 'files', {
        configurable: true,
        value: [
          new File(['bad image'], 'icon.png', { type: 'image/png' }),
        ],
      })
      await fileInput.trigger('change')
      await flushPromises()

      expect(dialog.get('img').attributes('src')).toBe(originalPreview)
      expect(dialog.text()).toContain(testMessages[messageKey])
      expect(hub.storedConfig).toMatchObject({
        dock: {
          items: [
            {
              icon: originalIcon,
            },
          ],
        },
      })

      await dialog.get('form').trigger('submit')
      await flushPromises()

      expect(hub.storedConfig).toMatchObject({
        dock: {
          items: [
            {
              icon: originalIcon,
            },
          ],
        },
      })
      wrapper.unmount()
    },
  )

  it('fetches a page title only on explicit action and keeps the result editable', async () => {
    const hub = createLocalConfigHub({
      initialConfig: {
        ...BASE_CONFIG,
        browser: {
          dockEnabled: true,
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const requestDockOriginPermission = vi.fn(async () => true)
    const fetchDockPageTitle = vi.fn(async () => 'Fetched Page Title')
    Object.assign(environment, {
      requestDockOriginPermission,
      fetchDockPageTitle,
    })
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await wrapper.get('button[aria-label="添加 Dock 项"]').trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    await dialog.get('input[name="url"]').setValue('https://Example.com/docs')
    expect(requestDockOriginPermission).not.toHaveBeenCalled()
    expect(fetchDockPageTitle).not.toHaveBeenCalled()

    const fetchTitleButton = dialog
      .findAll('button')
      .find(button => button.text() === '获取页面标题')
    if (!fetchTitleButton) {
      throw new Error('Expected an explicit fetch-page-title control')
    }
    await fetchTitleButton.trigger('click')
    await flushPromises()

    expect(requestDockOriginPermission).toHaveBeenCalledWith('https://example.com/docs')
    expect(fetchDockPageTitle).toHaveBeenCalledWith('https://example.com/docs')
    const nameInput = dialog.get<HTMLInputElement>('input[name="name"]')
    expect(nameInput.element.value).toBe('Fetched Page Title')

    await dialog.get('input[name="url"]').setValue('https://example.com/docs')
    await nameInput.setValue('Edited Page Title')
    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [
          {
            name: 'Edited Page Title',
            url: 'https://example.com/docs',
          },
        ],
      },
    })
    wrapper.unmount()
  })

  it('fetches a website icon only on explicit action and persists it after reload', async () => {
    const hub = createLocalConfigHub({
      initialConfig: {
        ...BASE_CONFIG,
        browser: {
          dockEnabled: true,
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const requestDockOriginPermission = vi.fn(async () => true)
    const fetchDockSiteIcon = vi.fn(async () => WEBSITE_ICON)
    Object.assign(environment, {
      fetchDockSiteIcon,
      requestDockOriginPermission,
    })
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await wrapper.get('button[aria-label="添加 Dock 项"]').trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    await dialog.get('input[name="name"]').setValue('Website')
    await dialog.get('input[name="url"]').setValue('https://www.Example.com/start')
    expect(requestDockOriginPermission).not.toHaveBeenCalled()
    expect(fetchDockSiteIcon).not.toHaveBeenCalled()

    const fetchIconButton = dialog
      .findAll('button')
      .find(button => button.text() === '获取网站图标')
    if (!fetchIconButton) {
      throw new Error('Expected an explicit fetch-website-icon control')
    }
    await fetchIconButton.trigger('click')
    await flushPromises()

    expect(requestDockOriginPermission).toHaveBeenCalledWith('https://www.example.com/start')
    expect(fetchDockSiteIcon).toHaveBeenCalledWith('https://www.example.com/start')
    expect(dialog.get('img').attributes('src')).toBe(
      `data:image/png;base64,${TEST_ICON_DATA}`,
    )

    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [
          {
            name: 'Website',
            url: 'https://www.example.com/start',
            icon: WEBSITE_ICON,
          },
        ],
      },
    })
    expect(wrapper.get('[aria-label="Dock 栏"] img').attributes('src')).toBe(
      `data:image/png;base64,${TEST_ICON_DATA}`,
    )
    wrapper.unmount()

    const reopened = mountNewTab(environment)
    await flushPromises()

    expect(reopened.get('[aria-label="Dock 栏"] img').attributes('src')).toBe(
      `data:image/png;base64,${TEST_ICON_DATA}`,
    )
    expect(requestDockOriginPermission).toHaveBeenCalledTimes(1)
    expect(fetchDockSiteIcon).toHaveBeenCalledTimes(1)
    reopened.unmount()
  })

  it('discards a stale website icon response and fetches again for the new URL', async () => {
    const hub = createLocalConfigHub({
      initialConfig: {
        ...BASE_CONFIG,
        browser: {
          dockEnabled: true,
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const staleRequest = createDeferred<typeof WEBSITE_ICON>()
    const freshIcon = {
      source: 'website',
      mediaType: 'image/png',
      data: ALTERNATE_ICON_DATA,
    } as const
    const fetchDockSiteIcon = vi.fn((url: string) => {
      return url === 'https://stale.example/'
        ? staleRequest.promise
        : Promise.resolve(freshIcon)
    })
    Object.assign(environment, {
      fetchDockSiteIcon,
      requestDockOriginPermission: vi.fn(async () => true),
    })
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await wrapper.get('button[aria-label="添加 Dock 项"]').trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    await dialog.get('input[name="name"]').setValue('Docs')
    const urlInput = dialog.get('input[name="url"]')
    await urlInput.setValue('https://stale.example/')
    let fetchIconButton = dialog
      .findAll('button')
      .find(button => button.text() === '获取网站图标')
    if (!fetchIconButton) {
      throw new Error('Expected an explicit fetch-website-icon control')
    }
    await fetchIconButton.trigger('click')
    await flushPromises()

    await urlInput.setValue('https://fresh.example/start')
    staleRequest.resolve(WEBSITE_ICON)
    await flushPromises()

    expect(fetchDockSiteIcon).toHaveBeenCalledTimes(1)
    expect(fetchDockSiteIcon).toHaveBeenCalledWith('https://stale.example/')
    expect(dialog.find('img').exists()).toBe(false)

    fetchIconButton = dialog
      .findAll('button')
      .find(button => button.text() === '获取网站图标')
    if (!fetchIconButton) {
      throw new Error('Expected the icon fetch control to be usable after the stale request')
    }
    await fetchIconButton.trigger('click')
    await flushPromises()

    expect(fetchDockSiteIcon).toHaveBeenCalledTimes(2)
    expect(fetchDockSiteIcon).toHaveBeenLastCalledWith('https://fresh.example/start')
    expect(dialog.get('img').attributes('src')).toBe(
      `data:image/png;base64,${ALTERNATE_ICON_DATA}`,
    )

    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [
          {
            name: 'Docs',
            url: 'https://fresh.example/start',
            icon: {
              source: 'website',
              mediaType: 'image/png',
              data: ALTERNATE_ICON_DATA,
            },
          },
        ],
      },
    })
    wrapper.unmount()
  })

  it('keeps a blank name on denied title permission and falls back to the hostname when saving', async () => {
    const hub = createLocalConfigHub({
      initialConfig: {
        ...BASE_CONFIG,
        browser: {
          dockEnabled: true,
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const fetchDockPageTitle = vi.fn(async () => 'Should not be fetched')
    Object.assign(environment, {
      fetchDockPageTitle,
      requestDockOriginPermission: vi.fn(async () => false),
    })
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await wrapper.get('button[aria-label="添加 Dock 项"]').trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    await dialog.get('input[name="url"]').setValue('https://Docs.Example.COM/start')
    const fetchTitleButton = dialog
      .findAll('button')
      .find(button => button.text() === '获取页面标题')
    if (!fetchTitleButton) {
      throw new Error('Expected an explicit fetch-page-title control')
    }
    await fetchTitleButton.trigger('click')
    await flushPromises()

    expect(fetchDockPageTitle).not.toHaveBeenCalled()
    expect(dialog.get<HTMLInputElement>('input[name="name"]').element.value).toBe('')
    expect(dialog.text()).toContain(testMessages.dockPermissionDenied)

    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [
          {
            name: 'docs.example.com',
            url: 'https://docs.example.com/start',
          },
        ],
      },
    })
    wrapper.unmount()
  })

  it('keeps the current name when fetching the page title fails', async () => {
    const hub = createLocalConfigHub({
      initialConfig: {
        ...BASE_CONFIG,
        browser: {
          dockEnabled: true,
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    Object.assign(environment, {
      fetchDockPageTitle: vi.fn(async () => {
        throw new Error('Offline')
      }),
      requestDockOriginPermission: vi.fn(async () => true),
    })
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await wrapper.get('button[aria-label="添加 Dock 项"]').trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    await dialog.get('input[name="name"]').setValue('Current Name')
    await dialog.get('input[name="url"]').setValue('https://offline.example/')
    const fetchTitleButton = dialog
      .findAll('button')
      .find(button => button.text() === '获取页面标题')
    if (!fetchTitleButton) {
      throw new Error('Expected an explicit fetch-page-title control')
    }
    await fetchTitleButton.trigger('click')
    await flushPromises()

    expect(dialog.get<HTMLInputElement>('input[name="name"]').element.value).toBe('Current Name')
    expect(dialog.text()).toContain(testMessages.dockTitleFetchFailed)

    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [
          {
            name: 'Current Name',
          },
        ],
      },
    })
    wrapper.unmount()
  })

  it.each([
    ['denied', false, 'dockPermissionDenied'],
    ['failed', true, 'dockIconFetchFailed'],
  ] as const)(
    'keeps the previous icon when website icon fetching is %s',
    async (_scenario, granted, messageKey) => {
      const originalIcon = {
        source: 'upload',
        mediaType: 'image/png',
        data: TEST_ICON_DATA,
      } as const
      const hub = createLocalConfigHub({
        initialConfig: {
          ...BASE_CONFIG,
          browser: {
            dockEnabled: true,
          },
          dock: {
            items: [
              {
                id: 'dock-1',
                name: 'Docs',
                url: 'https://docs.example/',
                icon: originalIcon,
              },
            ],
          },
        },
      })
      const { environment } = createTestEnvironment(hub)
      const fetchDockSiteIcon = vi.fn(async () => {
        throw new Error('Network unavailable')
      })
      Object.assign(environment, {
        fetchDockSiteIcon,
        requestDockOriginPermission: vi.fn(async () => granted),
      })
      const wrapper = mountNewTab(environment)

      await flushPromises()
      await wrapper.get('button[aria-label="编辑 Dock 项：Docs"]').trigger('click')
      const dialog = wrapper.get('[role="dialog"]')
      const originalPreview = dialog.get('img').attributes('src')
      const fetchIconButton = dialog
        .findAll('button')
        .find(button => button.text() === '获取网站图标')
      if (!fetchIconButton) {
        throw new Error('Expected an explicit fetch-website-icon control')
      }
      await fetchIconButton.trigger('click')
      await flushPromises()

      expect(fetchDockSiteIcon).toHaveBeenCalledTimes(granted ? 1 : 0)
      expect(dialog.get('img').attributes('src')).toBe(originalPreview)
      expect(dialog.text()).toContain(testMessages[messageKey])

      await dialog.get('form').trigger('submit')
      await flushPromises()

      expect(hub.storedConfig).toMatchObject({
        dock: {
          items: [
            {
              icon: originalIcon,
            },
          ],
        },
      })
      wrapper.unmount()
    },
  )

  it('keeps the existing icon and saves local edits when the permission request rejects', async () => {
    const originalIcon = {
      source: 'upload',
      mediaType: 'image/png',
      data: TEST_ICON_DATA,
    } as const
    const hub = createLocalConfigHub({
      initialConfig: {
        ...BASE_CONFIG,
        browser: {
          dockEnabled: true,
        },
        dock: {
          items: [
            {
              id: 'dock-1',
              name: 'Docs',
              url: 'https://docs.example/',
              icon: originalIcon,
            },
          ],
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const fetchDockSiteIcon = vi.fn(async () => WEBSITE_ICON)
    Object.assign(environment, {
      fetchDockSiteIcon,
      requestDockOriginPermission: vi.fn(async () => {
        throw new Error('Permission prompt cancelled')
      }),
    })
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await wrapper.get('button[aria-label="编辑 Dock 项：Docs"]').trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    const originalPreview = dialog.get('img').attributes('src')
    const fetchIconButton = dialog
      .findAll('button')
      .find(button => button.text() === '获取网站图标')
    if (!fetchIconButton) {
      throw new Error('Expected an explicit fetch-website-icon control')
    }
    await fetchIconButton.trigger('click')
    await flushPromises()

    expect(fetchDockSiteIcon).not.toHaveBeenCalled()
    expect(dialog.text()).toContain(testMessages.dockPermissionDenied)
    expect(dialog.get('img').attributes('src')).toBe(originalPreview)

    await dialog.get('input[name="name"]').setValue('Docs Local')
    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(hub.storedConfig).toMatchObject({
      browser: {
        dockEnabled: true,
      },
      dock: {
        items: [
          {
            id: 'dock-1',
            name: 'Docs Local',
            url: 'https://docs.example/',
            icon: originalIcon,
          },
        ],
      },
    })
    expect(wrapper.get('[aria-label="Dock 栏"] img').attributes('src')).toBe(originalPreview)
    wrapper.unmount()
  })

  it('keeps title and icon fetches independent while both are in flight', async () => {
    const hub = createLocalConfigHub({
      initialConfig: {
        ...BASE_CONFIG,
        browser: {
          dockEnabled: true,
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const titleRequest = createDeferred<string>()
    const iconRequest = createDeferred<typeof WEBSITE_ICON>()
    Object.assign(environment, {
      fetchDockPageTitle: vi.fn(() => titleRequest.promise),
      fetchDockSiteIcon: vi.fn(() => iconRequest.promise),
      requestDockOriginPermission: vi.fn(async () => true),
    })
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await wrapper.get('button[aria-label="添加 Dock 项"]').trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    await dialog.get('input[name="url"]').setValue('https://docs.example/')
    const titleButton = dialog.findAll('button').find(button => button.text() === '获取页面标题')
    const iconButton = dialog.findAll('button').find(button => button.text() === '获取网站图标')
    if (!titleButton || !iconButton) {
      throw new Error('Expected independent title and icon fetch controls')
    }

    await titleButton.trigger('click')
    await iconButton.trigger('click')
    await flushPromises()

    const saveButton = dialog.findAll('button').find(button => button.text() === '保存')
    expect(saveButton?.attributes('disabled')).toBeUndefined()
    expect(dialog.get('input[name="name"]').attributes('disabled')).toBeUndefined()
    expect(dialog.get('input[name="url"]').attributes('disabled')).toBeUndefined()

    iconRequest.resolve(WEBSITE_ICON)
    await flushPromises()

    expect(dialog.get('img').attributes('src')).toBe(
      `data:image/png;base64,${TEST_ICON_DATA}`,
    )
    expect(dialog.get<HTMLInputElement>('input[name="name"]').element.value).toBe('')

    titleRequest.resolve('Resolved Page Title')
    await flushPromises()

    expect(dialog.get<HTMLInputElement>('input[name="name"]').element.value).toBe(
      'Resolved Page Title',
    )
    wrapper.unmount()
  })

  it('allows saving local fields while a title fetch is still in flight', async () => {
    const hub = createLocalConfigHub({
      initialConfig: {
        ...BASE_CONFIG,
        browser: {
          dockEnabled: true,
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const titleRequest = createDeferred<string>()
    Object.assign(environment, {
      fetchDockPageTitle: vi.fn(() => titleRequest.promise),
      requestDockOriginPermission: vi.fn(async () => true),
    })
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await wrapper.get('button[aria-label="添加 Dock 项"]').trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    await dialog.get('input[name="name"]').setValue('Local Name')
    await dialog.get('input[name="url"]').setValue('https://local.example/')
    const fetchTitleButton = dialog
      .findAll('button')
      .find(button => button.text() === '获取页面标题')
    if (!fetchTitleButton) {
      throw new Error('Expected an explicit fetch-page-title control')
    }
    await fetchTitleButton.trigger('click')
    await flushPromises()

    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [
          {
            name: 'Local Name',
            url: 'https://local.example/',
          },
        ],
      },
    })

    titleRequest.resolve('Too Late')
    await flushPromises()
    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [
          {
            name: 'Local Name',
          },
        ],
      },
    })
    wrapper.unmount()
  })

  it('keeps the local letter mark when website icon permission is denied', async () => {
    const hub = createLocalConfigHub({
      initialConfig: {
        ...BASE_CONFIG,
        browser: {
          dockEnabled: true,
        },
        dock: {
          items: [
            {
              id: 'dock-1',
              name: 'Docs',
              url: 'https://docs.example/',
            },
          ],
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const fetchDockSiteIcon = vi.fn(async () => WEBSITE_ICON)
    Object.assign(environment, {
      fetchDockSiteIcon,
      requestDockOriginPermission: vi.fn(async () => false),
    })
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await wrapper.get('button[aria-label="编辑 Dock 项：Docs"]').trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    expect(dialog.find('img').exists()).toBe(false)
    const fetchIconButton = dialog
      .findAll('button')
      .find(button => button.text() === '获取网站图标')
    if (!fetchIconButton) {
      throw new Error('Expected an explicit fetch-website-icon control')
    }
    await fetchIconButton.trigger('click')
    await flushPromises()

    expect(fetchDockSiteIcon).not.toHaveBeenCalled()
    expect(dialog.find('img').exists()).toBe(false)
    expect(dialog.text()).toContain(testMessages.dockPermissionDenied)

    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[aria-label="Dock 栏"] img').exists()).toBe(false)
    expect(wrapper.get('[aria-label="Dock 栏"] a').text()).toContain('Docs')
    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [
          {
            id: 'dock-1',
            name: 'Docs',
          },
        ],
      },
    })
    wrapper.unmount()
  })

  it.each([
    [
      'oversized',
      (() => {
        const bytes = new Uint8Array(DOCK_ICON_MAX_BYTES + 1)
        bytes.set([
          0x89,
          0x50,
          0x4E,
          0x47,
          0x0D,
          0x0A,
          0x1A,
          0x0A,
        ])
        return {
          source: 'upload',
          mediaType: 'image/png',
          data: Buffer.from(bytes).toString('base64'),
        }
      })(),
    ],
    [
      'SVG disguised as PNG',
      {
        source: 'upload',
        mediaType: 'image/png',
        data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" />').toString('base64'),
      },
    ],
  ] as const)(
    'keeps corrupt stored icon data intact and disables editing: %s',
    async (_caseName, invalidIcon) => {
      const corruptConfig = {
        ...BASE_CONFIG,
        browser: {
          dockEnabled: true,
        },
        dock: {
          items: [
            {
              id: 'dock-1',
              name: 'Corrupt Icon',
              url: 'https://corrupt.example/',
              icon: invalidIcon,
            },
          ],
        },
      }
      const hub = createLocalConfigHub({
        initialConfig: corruptConfig,
      })
      const { environment } = createTestEnvironment(hub)
      const wrapper = mountNewTab(environment)

      await flushPromises()

      expect(wrapper.get('[role="alert"]').text()).toContain(testMessages.configCorrupt)
      expect(wrapper.get('button[aria-label="打开设置"]').attributes('disabled')).toBeDefined()
      expect(hub.storedConfig).toEqual(corruptConfig)
      expect(hub.writeCount).toBe(0)
      wrapper.unmount()
    },
  )

  it.each([
    'https://*',
    'https://*.example.com',
    'https://%2A.example.com/path',
    'https://%2a.example.com/path',
    'https://*%2eexample.com/path',
  ])('rejects wildcard Dock authorities without requesting permissions: %s', async (url) => {
    const hub = createLocalConfigHub({
      initialConfig: {
        ...BASE_CONFIG,
        browser: {
          dockEnabled: true,
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const requestDockOriginPermission = vi.fn(async () => true)
    Object.assign(environment, { requestDockOriginPermission })
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await wrapper.get('button[aria-label="添加 Dock 项"]').trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    await dialog.get('input[name="url"]').setValue(url)
    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[role="dialog"]').exists()).toBe(true)
    expect(dialog.text()).toContain(testMessages.dockUrlInvalid)
    const fetchTitleButton = dialog
      .findAll('button')
      .find(button => button.text() === '获取页面标题')
    if (!fetchTitleButton) {
      throw new Error('Expected an explicit fetch-page-title control')
    }
    await fetchTitleButton.trigger('click')
    await flushPromises()

    expect(requestDockOriginPermission).not.toHaveBeenCalled()
    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [],
      },
    })
    wrapper.unmount()
  })
})
