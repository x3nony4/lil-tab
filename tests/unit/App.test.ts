import type { LocalConfig } from '@/entrypoints/newtab/config'
import type { LocalConfigUpdateResult } from '@/entrypoints/newtab/environment'
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  createDeferred,
  createLocalConfigHub,
  createTestEnvironment,
  mountNewTab,
  testMessages,
} from './helpers/new-tab'

const DEFAULT_CONFIG: LocalConfig = {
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

const INVALID_CUSTOM_ENGINE_TEMPLATES = [
  ['blank template', '   ', 'engineTemplateRequired'],
  ['missing placeholder', 'https://search.example/results?q=test', 'engineTemplatePlaceholder'],
  ['multiple placeholders', 'https://search.example/results?q={query}&fallback={query}', 'engineTemplatePlaceholder'],
  ['placeholder in hostname', 'https://{query}.example.com/search', 'engineTemplatePlaceholder'],
  ['HTTP', 'http://search.example/results?q={query}', 'engineTemplateHttps'],
  ['username', 'https://user@search.example/results?q={query}', 'engineTemplateCredentials'],
  ['username and password', 'https://user:secret@search.example/results?q={query}', 'engineTemplateCredentials'],
  ['javascript protocol', 'javascript:alert({query})', 'engineTemplateHttps'],
  ['file protocol', 'file:///search?q={query}', 'engineTemplateHttps'],
  ['data protocol', 'data:text/html,{query}', 'engineTemplateHttps'],
  ['malformed URL', 'https://[broken/search?q={query}', 'engineTemplateInvalid'],
  ['HTTPS without slashes', 'https:search.example/results?q={query}', 'engineTemplateInvalid'],
  ['empty authority', 'https:///search?q={query}', 'engineTemplateInvalid'],
  ['backslash in URL', 'https://search.example\\@evil.example/results?q={query}', 'engineTemplateInvalid'],
] as const

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('new tab page', () => {
  it('renders the localized title, date, and time', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 30, 8, 5))

    const hub = createLocalConfigHub()
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('微页 - LilTab')
    expect(wrapper.text()).toContain('Wednesday, December 30')
    expect(wrapper.get('time').text()).toBe('08:05')
  })

  it('updates the date and time across midnight without reloading', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 30, 23, 59, 30))

    const { environment } = createTestEnvironment(createLocalConfigHub())
    const wrapper = mountNewTab(environment)

    await flushPromises()
    expect(wrapper.text()).toContain('Wednesday, December 30')
    expect(wrapper.get('time').text()).toBe('23:59')

    await vi.advanceTimersByTimeAsync(30_000)

    expect(wrapper.text()).toContain('Thursday, December 31')
    expect(wrapper.get('time').text()).toBe('00:00')
    expect(wrapper.get('time').attributes('datetime')).toBe(new Date(2026, 11, 31, 0, 0).toISOString())
    wrapper.unmount()
  })

  it('uses and persists the system theme when no local preference exists', async () => {
    const hub = createLocalConfigHub()
    const { environment, state } = createTestEnvironment(hub, 'dark')
    const wrapper = mountNewTab(environment)

    await flushPromises()

    expect(wrapper.get('[data-theme]').attributes('data-theme')).toBe('dark')
    expect(state.appliedThemes.at(-1)).toBe('dark')
    expect(hub.storedConfig).toEqual({
      ...DEFAULT_CONFIG,
      appearance: {
        theme: 'dark',
      },
    })
    wrapper.unmount()
  })

  it('migrates v1 configuration while preserving appearance and search defaults', async () => {
    const hub = createLocalConfigHub({
      initialConfig: {
        schemaVersion: 1,
        appearance: {
          theme: 'dark',
        },
        search: {
          defaultEngine: 'google',
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()

    expect(hub.storedConfig).toEqual({
      schemaVersion: 2,
      appearance: {
        theme: 'dark',
      },
      search: {
        defaultEngine: 'google',
        customEngines: [],
      },
      browser: {
        dockEnabled: false,
      },
      dock: {
        items: [],
      },
    })
    expect(hub.writeCount).toBe(1)
    expect(wrapper.get('[data-theme]').attributes('data-theme')).toBe('dark')
    expect((wrapper.get('select[aria-label="搜索引擎"]').element as HTMLSelectElement).value).toBe('google')
    wrapper.unmount()
  })

  it('keeps v1 data intact when migration persistence fails and recovers after reopening', async () => {
    const legacyConfig = {
      schemaVersion: 1,
      appearance: {
        theme: 'dark',
      },
      search: {
        defaultEngine: 'google',
      },
    }
    const hub = createLocalConfigHub({
      failWrite: true,
      initialConfig: legacyConfig,
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()

    expect(hub.storedConfig).toEqual(legacyConfig)
    expect(hub.writeCount).toBe(0)
    expect(wrapper.get('[data-theme]').attributes('data-theme')).toBe('dark')
    expect((wrapper.get('select[aria-label="搜索引擎"]').element as HTMLSelectElement).value).toBe('google')
    expect(wrapper.get('[role="alert"]').text()).toContain(testMessages.configSaveFailed)
    expect(wrapper.get('button[aria-label="打开设置"]').attributes('disabled')).toBeDefined()
    wrapper.unmount()

    hub.setFailWrite(false)
    const reopened = mountNewTab(environment)
    await flushPromises()

    expect(hub.storedConfig).toEqual({
      schemaVersion: 2,
      appearance: {
        theme: 'dark',
      },
      search: {
        defaultEngine: 'google',
        customEngines: [],
      },
      browser: {
        dockEnabled: false,
      },
      dock: {
        items: [],
      },
    })
    expect(hub.writeCount).toBe(1)
    expect(reopened.find('[role="alert"]').exists()).toBe(false)
    expect(reopened.get('[data-theme]').attributes('data-theme')).toBe('dark')
    expect((reopened.get('select[aria-label="搜索引擎"]').element as HTMLSelectElement).value).toBe('google')
    reopened.unmount()
  })

  it('keeps configuration controls disabled until the initial update completes', async () => {
    const hub = createLocalConfigHub()
    const { environment } = createTestEnvironment(hub)
    const initialUpdate = createDeferred<LocalConfigUpdateResult>()
    environment.updateLocalConfig = () => initialUpdate.promise

    const wrapper = mountNewTab(environment)

    await flushPromises()

    const themeButton = wrapper.get('button[aria-label="切换到深色模式"]')
    const settingsButton = wrapper.get('button[aria-label="打开设置"]')
    expect(themeButton.attributes('disabled')).toBeDefined()
    expect(settingsButton.attributes('disabled')).toBeDefined()

    await themeButton.trigger('click')
    expect(wrapper.get('[data-theme]').attributes('data-theme')).toBe('light')

    initialUpdate.resolve({
      status: 'written',
      config: DEFAULT_CONFIG,
    })
    await flushPromises()

    expect(themeButton.attributes('disabled')).toBeUndefined()
    expect(settingsButton.attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('disables config editing when a missing config cannot be initialized', async () => {
    const hub = createLocalConfigHub({
      failWrite: true,
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain(testMessages.configSaveFailed)
    expect(wrapper.get('button[aria-label="切换到深色模式"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('button[aria-label="打开设置"]').attributes('disabled')).toBeDefined()
    expect(hub.storedConfig).toBeUndefined()
    wrapper.unmount()

    hub.setFailWrite(false)
    const reopened = mountNewTab(environment)

    await flushPromises()

    expect(reopened.find('[role="alert"]').exists()).toBe(false)
    expect(reopened.get('button[aria-label="切换到深色模式"]').attributes('disabled')).toBeUndefined()
    expect(reopened.get('button[aria-label="打开设置"]').attributes('disabled')).toBeUndefined()
    expect(hub.storedConfig).toEqual(DEFAULT_CONFIG)
    reopened.unmount()
  })

  it('changes theme only through manual switching and keeps it across launches', async () => {
    const hub = createLocalConfigHub()
    const { environment, state } = createTestEnvironment(hub, 'dark')
    const wrapper = mountNewTab(environment)

    await flushPromises()
    expect(wrapper.get('[data-theme]').attributes('data-theme')).toBe('dark')

    await wrapper.get('button[aria-label="切换到浅色模式"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-theme]').attributes('data-theme')).toBe('light')
    expect(hub.storedConfig).toMatchObject({
      schemaVersion: 2,
      appearance: {
        theme: 'light',
      },
    })
    wrapper.unmount()

    state.setSystemTheme('dark')
    const reopened = mountNewTab(environment)

    await flushPromises()

    expect(reopened.get('[data-theme]').attributes('data-theme')).toBe('light')
    reopened.unmount()
  })

  it('submits keywords to the default Bing search in the current tab', async () => {
    const { environment, state } = createTestEnvironment(createLocalConfigHub())
    const wrapper = mountNewTab(environment)

    await flushPromises()

    await wrapper.get('input[type="search"]').setValue('微页 本地优先')
    await wrapper.get('form').trigger('submit')

    expect(state.navigations).toEqual([
      'https://www.bing.com/search?q=%E5%BE%AE%E9%A1%B5%20%E6%9C%AC%E5%9C%B0%E4%BC%98%E5%85%88',
    ])
    wrapper.unmount()
  })

  it('temporarily switches the built-in engine without changing the default', async () => {
    const hub = createLocalConfigHub()
    const { environment, state } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()

    const engineSelect = wrapper.get('select[aria-label="搜索引擎"]')
    expect(engineSelect.findAll('option').map(option => ({
      label: option.text(),
      value: option.attributes('value'),
    }))).toEqual([
      { label: 'Bing', value: 'bing' },
      { label: 'Google', value: 'google' },
      { label: '百度', value: 'baidu' },
      { label: 'DuckDuckGo', value: 'duckduckgo' },
    ])

    await engineSelect.setValue('duckduckgo')
    await wrapper.get('input[type="search"]').setValue('privacy')
    await wrapper.get('form').trigger('submit')

    expect(state.navigations).toEqual(['https://duckduckgo.com/?q=privacy'])
    expect(hub.storedConfig).toMatchObject({
      schemaVersion: 2,
      search: {
        defaultEngine: 'bing',
      },
    })
    wrapper.unmount()
  })

  it('changes and persists the default search engine from settings', async () => {
    const hub = createLocalConfigHub()
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await wrapper.get('button[aria-label="打开设置"]').trigger('click')
    await wrapper.get('[role="dialog"] select[aria-label="默认搜索引擎"]').setValue('google')
    await flushPromises()

    expect(hub.storedConfig).toMatchObject({
      schemaVersion: 2,
      search: {
        defaultEngine: 'google',
      },
    })
    wrapper.unmount()

    const reopened = mountNewTab(environment)
    await flushPromises()

    expect(reopened.get<HTMLSelectElement>('select[aria-label="搜索引擎"]').element.value).toBe('google')
    reopened.unmount()
  })

  it('adds and searches with a custom engine without changing the default', async () => {
    const hub = createLocalConfigHub()
    const { environment, state } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await wrapper.get('button[aria-label="打开设置"]').trigger('click')

    const addEngineButton = wrapper
      .findAll('[role="dialog"] button')
      .find(button => button.text() === '添加搜索引擎')
    if (!addEngineButton) {
      throw new Error('Expected an add custom engine control in settings')
    }

    await addEngineButton.trigger('click')
    await wrapper.get('input[aria-label="名称"]').setValue('文档搜索')
    await wrapper.get('input[aria-label="搜索模板"]').setValue('https://search.example/results?q={query}')
    await wrapper.get('form[aria-label="自定义搜索引擎"]').trigger('submit')
    await flushPromises()

    expect(hub.storedConfig).toMatchObject({
      schemaVersion: 2,
      search: {
        defaultEngine: 'bing',
        customEngines: [
          {
            name: '文档搜索',
            searchTemplate: 'https://search.example/results?q={query}',
          },
        ],
      },
    })

    await wrapper.get('button[aria-label="关闭设置"]').trigger('click')
    const engineSelect = wrapper.get('select[aria-label="搜索引擎"]')
    const customOption = engineSelect
      .findAll('option')
      .find(option => option.text() === '文档搜索')
    if (!customOption) {
      throw new Error('Expected the custom engine in the temporary search switcher')
    }

    await engineSelect.setValue(customOption.attributes('value'))
    await wrapper.get('input[type="search"]').setValue('本地 配置')
    await wrapper.get('form').trigger('submit')

    expect(state.navigations).toEqual([
      'https://search.example/results?q=%E6%9C%AC%E5%9C%B0%20%E9%85%8D%E7%BD%AE',
    ])
    expect(hub.storedConfig).toMatchObject({
      search: {
        defaultEngine: 'bing',
      },
    })
    wrapper.unmount()
  })

  it('keeps stored config intact when adding a custom engine fails and recovers after reopening', async () => {
    const hub = createLocalConfigHub()
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await openSettings(wrapper)
    hub.setFailWrite(true)
    await addCustomEngine(wrapper, {
      name: '文档搜索',
      searchTemplate: 'https://search.example/results?q={query}',
    })

    expect(wrapper.get('[role="alert"]').text()).toContain(testMessages.configSaveFailed)
    const addButton = wrapper
      .findAll('[role="dialog"] button')
      .find(button => button.text() === '添加搜索引擎')
    expect(addButton?.attributes('disabled')).toBeDefined()
    expect(hub.storedConfig).toEqual(DEFAULT_CONFIG)
    expect(wrapper.get('select[aria-label="搜索引擎"]').text()).not.toContain('文档搜索')
    expect(wrapper.get('[role="dialog"] [aria-label="搜索引擎"]').text()).not.toContain('文档搜索')
    wrapper.unmount()

    hub.setFailWrite(false)
    const reopened = mountNewTab(environment)
    await flushPromises()

    expect(reopened.find('[role="alert"]').exists()).toBe(false)
    await openSettings(reopened)
    await addCustomEngine(reopened, {
      name: '文档搜索',
      searchTemplate: 'https://search.example/results?q={query}',
    })

    expect(hub.storedConfig).toMatchObject({
      search: {
        customEngines: [
          {
            name: '文档搜索',
            searchTemplate: 'https://search.example/results?q={query}',
          },
        ],
      },
    })
    reopened.unmount()
  })

  it('edits a custom engine and keeps the update across launches', async () => {
    const hub = createLocalConfigHub()
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await openSettings(wrapper)
    await addCustomEngine(wrapper, {
      name: '文档搜索',
      searchTemplate: 'https://search.example/results?q={query}',
    })

    const storedBeforeEdit = hub.storedConfig as {
      search: { customEngines: Array<{ id: string }> }
    }
    const customEngine = storedBeforeEdit.search.customEngines[0]
    if (!customEngine) {
      throw new Error('Expected the custom engine to be persisted')
    }

    await wrapper.get('button[aria-label="编辑 文档搜索"]').trigger('click')
    expect(wrapper.get<HTMLInputElement>('input[aria-label="名称"]').element.value).toBe('文档搜索')
    expect(wrapper.get<HTMLInputElement>('input[aria-label="搜索模板"]').element.value)
      .toBe('https://search.example/results?q={query}')

    await wrapper.get('input[aria-label="名称"]').setValue('代码搜索')
    await wrapper
      .get('input[aria-label="搜索模板"]')
      .setValue('https://search.example/code?q={query}&lang=zh')
    await wrapper.get('form[aria-label="自定义搜索引擎"]').trigger('submit')
    await flushPromises()

    expect(hub.storedConfig).toEqual({
      schemaVersion: 2,
      appearance: {
        theme: 'light',
      },
      search: {
        defaultEngine: 'bing',
        customEngines: [
          {
            id: customEngine.id,
            name: '代码搜索',
            searchTemplate: 'https://search.example/code?q={query}&lang=zh',
          },
        ],
      },
      browser: {
        dockEnabled: false,
      },
      dock: {
        items: [],
      },
    })
    wrapper.unmount()

    const reopened = mountNewTab(environment)
    await flushPromises()

    const options = reopened
      .get('select[aria-label="搜索引擎"]')
      .findAll('option')
      .map(option => ({
        label: option.text(),
        value: option.attributes('value'),
      }))
    expect(options).toContainEqual({
      label: '代码搜索',
      value: customEngine.id,
    })
    expect(options.some(option => option.label === '文档搜索')).toBe(false)
    reopened.unmount()
  })

  it('keeps stored config intact when updating a custom engine fails and recovers after reopening', async () => {
    const originalConfig = {
      schemaVersion: 2,
      appearance: {
        theme: 'light',
      },
      search: {
        defaultEngine: 'custom-docs',
        customEngines: [
          {
            id: 'custom-docs',
            name: '文档搜索',
            searchTemplate: 'https://search.example/results?q={query}',
          },
        ],
      },
      browser: {
        dockEnabled: false,
      },
      dock: {
        items: [],
      },
    } satisfies LocalConfig
    const hub = createLocalConfigHub({
      initialConfig: originalConfig,
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await openSettings(wrapper)
    hub.setFailWrite(true)
    await wrapper.get('button[aria-label="编辑 文档搜索"]').trigger('click')
    await wrapper.get('input[aria-label="名称"]').setValue('代码搜索')
    await wrapper.get('input[aria-label="搜索模板"]').setValue('https://search.example/code?q={query}')
    await wrapper.get('form[aria-label="自定义搜索引擎"]').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain(testMessages.configSaveFailed)
    expect(hub.storedConfig).toEqual(originalConfig)
    expect(wrapper.get('[role="dialog"] [aria-label="搜索引擎"]').text()).toContain('文档搜索')
    expect(wrapper.get('[role="dialog"] [aria-label="搜索引擎"]').text()).not.toContain('代码搜索')
    expect(wrapper.get('select[aria-label="搜索引擎"]').text()).not.toContain('代码搜索')
    expect(wrapper.get<HTMLSelectElement>('[role="dialog"] select[aria-label="默认搜索引擎"]').element.value)
      .toBe('custom-docs')
    const addButton = wrapper
      .findAll('[role="dialog"] button')
      .find(button => button.text() === '添加搜索引擎')
    expect(addButton?.attributes('disabled')).toBeDefined()
    wrapper.unmount()

    hub.setFailWrite(false)
    const reopened = mountNewTab(environment)
    await flushPromises()

    expect(reopened.find('[role="alert"]').exists()).toBe(false)
    await openSettings(reopened)
    await reopened.get('button[aria-label="编辑 文档搜索"]').trigger('click')
    await reopened.get('input[aria-label="名称"]').setValue('代码搜索')
    await reopened.get('form[aria-label="自定义搜索引擎"]').trigger('submit')
    await flushPromises()

    expect(hub.storedConfig).toEqual({
      ...originalConfig,
      search: {
        ...originalConfig.search,
        customEngines: [
          {
            ...originalConfig.search.customEngines[0],
            name: '代码搜索',
          },
        ],
      },
    })
    reopened.unmount()
  })

  it('loads the selected custom engine when switching the open editor target', async () => {
    const originalConfig = {
      schemaVersion: 2,
      appearance: {
        theme: 'light',
      },
      search: {
        defaultEngine: 'bing',
        customEngines: [
          {
            id: 'custom-docs',
            name: '文档搜索',
            searchTemplate: 'https://docs.example/results?q={query}',
          },
          {
            id: 'custom-code',
            name: '代码搜索',
            searchTemplate: 'https://code.example/results?q={query}',
          },
        ],
      },
      browser: {
        dockEnabled: false,
      },
      dock: {
        items: [],
      },
    } satisfies LocalConfig
    const hub = createLocalConfigHub({
      initialConfig: originalConfig,
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await openSettings(wrapper)
    await wrapper.get('button[aria-label="编辑 文档搜索"]').trigger('click')
    expect(wrapper.get<HTMLInputElement>('input[aria-label="名称"]').element.value).toBe('文档搜索')

    await wrapper.get('button[aria-label="编辑 代码搜索"]').trigger('click')
    await flushPromises()

    expect(wrapper.get<HTMLInputElement>('input[aria-label="名称"]').element.value).toBe('代码搜索')
    expect(wrapper.get<HTMLInputElement>('input[aria-label="搜索模板"]').element.value)
      .toBe('https://code.example/results?q={query}')
    await wrapper.get('input[aria-label="名称"]').setValue('开发搜索')
    await wrapper.get('form[aria-label="自定义搜索引擎"]').trigger('submit')
    await flushPromises()

    expect(hub.storedConfig).toEqual({
      ...originalConfig,
      search: {
        ...originalConfig.search,
        customEngines: [
          originalConfig.search.customEngines[0],
          {
            ...originalConfig.search.customEngines[1],
            name: '开发搜索',
          },
        ],
      },
    })
    wrapper.unmount()
  })

  it('keeps stored config and default intact when deleting a custom engine fails and recovers after reopening', async () => {
    const originalConfig = {
      schemaVersion: 2,
      appearance: {
        theme: 'light',
      },
      search: {
        defaultEngine: 'custom-docs',
        customEngines: [
          {
            id: 'custom-docs',
            name: '文档搜索',
            searchTemplate: 'https://search.example/results?q={query}',
          },
        ],
      },
      browser: {
        dockEnabled: false,
      },
      dock: {
        items: [],
      },
    } satisfies LocalConfig
    const hub = createLocalConfigHub({
      initialConfig: originalConfig,
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await openSettings(wrapper)
    hub.setFailWrite(true)
    await wrapper.get('button[aria-label="删除 文档搜索"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain(testMessages.configSaveFailed)
    expect(hub.storedConfig).toEqual(originalConfig)
    expect(wrapper.get('[role="dialog"] [aria-label="搜索引擎"]').text()).toContain('文档搜索')
    expect(wrapper.get<HTMLSelectElement>('[role="dialog"] select[aria-label="默认搜索引擎"]').element.value)
      .toBe('custom-docs')
    expect(wrapper.get<HTMLSelectElement>('select[aria-label="搜索引擎"]').element.value)
      .toBe('custom-docs')
    const addButton = wrapper
      .findAll('[role="dialog"] button')
      .find(button => button.text() === '添加搜索引擎')
    expect(addButton?.attributes('disabled')).toBeDefined()
    wrapper.unmount()

    hub.setFailWrite(false)
    const reopened = mountNewTab(environment)
    await flushPromises()

    expect(reopened.find('[role="alert"]').exists()).toBe(false)
    await openSettings(reopened)
    await reopened.get('button[aria-label="删除 文档搜索"]').trigger('click')
    await flushPromises()

    expect(hub.storedConfig).toEqual({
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
    })
    reopened.unmount()
  })

  it('keeps built-in engines immutable and falls back deterministically when deleting a custom default', async () => {
    const hub = createLocalConfigHub()
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await openSettings(wrapper)

    const builtInActionLabels = ['Bing', 'Google', '百度', 'DuckDuckGo'].flatMap((name) => {
      return [`编辑 ${name}`, `删除 ${name}`]
    })
    for (const label of builtInActionLabels) {
      expect(wrapper.find(`button[aria-label="${label}"]`).exists()).toBe(false)
    }

    await addCustomEngine(wrapper, {
      name: '文档搜索',
      searchTemplate: 'https://search.example/results?q={query}',
    })
    const stored = hub.storedConfig as {
      search: { customEngines: Array<{ id: string }> }
    }
    const customEngine = stored.search.customEngines[0]
    if (!customEngine) {
      throw new Error('Expected the custom engine to be persisted')
    }

    await wrapper
      .get('[role="dialog"] select[aria-label="默认搜索引擎"]')
      .setValue(customEngine.id)
    await flushPromises()
    expect(hub.storedConfig).toMatchObject({
      search: {
        defaultEngine: customEngine.id,
      },
    })

    await wrapper.get('button[aria-label="删除 文档搜索"]').trigger('click')
    await flushPromises()

    expect(hub.storedConfig).toEqual({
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
    })
    expect(wrapper.get<HTMLSelectElement>('[role="dialog"] select[aria-label="默认搜索引擎"]').element.value)
      .toBe('bing')
    const searchEngineSelect = wrapper.get<HTMLSelectElement>('select[aria-label="搜索引擎"]')
    expect(searchEngineSelect.findAll('option').map(option => option.attributes('value'))).toEqual([
      'bing',
      'google',
      'baidu',
      'duckduckgo',
    ])
    expect(searchEngineSelect.element.value).toBe('bing')
    wrapper.unmount()
  })

  it('rejects a blank custom engine name with a field-associated error', async () => {
    const hub = createLocalConfigHub()
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await openSettings(wrapper)
    const writesAfterLoad = hub.writeCount
    await openCustomEngineForm(wrapper)
    await wrapper.get('input[aria-label="名称"]').setValue('   ')
    await wrapper.get('input[aria-label="搜索模板"]').setValue('https://search.example/results?q={query}')
    await wrapper.get('form[aria-label="自定义搜索引擎"]').trigger('submit')
    await flushPromises()

    const nameInput = wrapper.get('input[aria-label="名称"]')
    expect(nameInput.attributes('aria-invalid')).toBe('true')
    const errorId = nameInput.attributes('aria-describedby')
    expect(errorId).toBe('custom-engine-name-error')
    expect(wrapper.get(`#${errorId}`).text()).toBe(testMessages.engineNameRequired)
    expect(hub.writeCount).toBe(writesAfterLoad)
    expect(hub.storedConfig).toMatchObject({
      search: {
        customEngines: [],
      },
    })
    wrapper.unmount()
  })

  it.each(INVALID_CUSTOM_ENGINE_TEMPLATES)(
    'rejects an invalid custom engine template: %s',
    async (_caseName, searchTemplate, messageKey) => {
      const hub = createLocalConfigHub()
      const { environment } = createTestEnvironment(hub)
      const wrapper = mountNewTab(environment)

      await flushPromises()
      await openSettings(wrapper)
      const writesAfterLoad = hub.writeCount
      await openCustomEngineForm(wrapper)
      await wrapper.get('input[aria-label="名称"]').setValue('Invalid template')
      await wrapper.get('input[aria-label="搜索模板"]').setValue(searchTemplate)
      await wrapper.get('form[aria-label="自定义搜索引擎"]').trigger('submit')
      await flushPromises()

      const searchTemplateInput = wrapper.get('input[aria-label="搜索模板"]')
      expect(searchTemplateInput.attributes('aria-invalid')).toBe('true')
      const errorId = searchTemplateInput.attributes('aria-describedby')
      expect(errorId).toBe('custom-engine-search-template-error')
      expect(wrapper.get(`#${errorId}`).text()).toBe(testMessages[messageKey])
      expect(wrapper.find('form[aria-label="自定义搜索引擎"]').exists()).toBe(true)
      expect(hub.writeCount).toBe(writesAfterLoad)
      expect(hub.storedConfig).toMatchObject({
        search: {
          customEngines: [],
        },
      })
      wrapper.unmount()
    },
  )

  it('switches between light and dark explicitly from the settings panel', async () => {
    const hub = createLocalConfigHub()
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await wrapper.get('button[aria-label="打开设置"]').trigger('click')

    const darkButton = wrapper
      .findAll('[role="dialog"] button')
      .find(button => button.text() === '深色')
    if (!darkButton) {
      throw new Error('Expected the dark theme option in settings')
    }

    await darkButton.trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-theme]').attributes('data-theme')).toBe('dark')
    expect(hub.storedConfig).toMatchObject({
      appearance: {
        theme: 'dark',
      },
    })
    wrapper.unmount()
  })

  it('disables settings edits while a config update is in flight', async () => {
    const hub = createLocalConfigHub()
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await wrapper.get('button[aria-label="打开设置"]').trigger('click')

    const pendingUpdate = createDeferred<LocalConfigUpdateResult>()
    environment.updateLocalConfig = () => pendingUpdate.promise
    const darkButton = wrapper
      .findAll('[role="dialog"] button')
      .find(button => button.text() === '深色')
    const settingsSelect = wrapper.get('[role="dialog"] select[aria-label="默认搜索引擎"]')
    if (!darkButton) {
      throw new Error('Expected the dark theme option in settings')
    }

    await darkButton.trigger('click')
    await flushPromises()

    expect(darkButton.attributes('disabled')).toBeDefined()
    expect(settingsSelect.attributes('disabled')).toBeDefined()

    pendingUpdate.resolve({
      status: 'written',
      config: {
        ...DEFAULT_CONFIG,
        appearance: {
          theme: 'dark',
        },
      },
    })
    await flushPromises()

    expect(darkButton.attributes('disabled')).toBeUndefined()
    expect(settingsSelect.attributes('disabled')).toBeUndefined()
    expect(wrapper.get('[data-theme]').attributes('data-theme')).toBe('dark')
    wrapper.unmount()
  })

  it('enables an empty Dock from settings and persists the browser preference', async () => {
    const hub = createLocalConfigHub()
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    expect(wrapper.find('[aria-label="Dock 栏"]').exists()).toBe(false)

    await wrapper.get('button[aria-label="打开设置"]').trigger('click')
    const dockSwitch = wrapper.get('[role="switch"]')
    expect(dockSwitch.attributes('aria-label')).toBe('启用 Dock 栏')
    expect((dockSwitch.element as HTMLInputElement).checked).toBe(false)

    await dockSwitch.setValue(true)
    await flushPromises()
    await wrapper.get('button[aria-label="关闭设置"]').trigger('click')
    await flushPromises()

    expect(hub.storedConfig).toMatchObject({
      browser: {
        dockEnabled: true,
      },
      dock: {
        items: [],
      },
    })
    expect(wrapper.get('[aria-label="Dock 栏"]').text()).toContain('还没有 Dock 项')
    expect(wrapper.find('button[aria-label="添加 Dock 项"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('toggles Dock visibility independently of items without changing the main layout', async () => {
    const storedItem = {
      id: 'dock-1',
      name: 'Example',
      url: 'https://example.com/',
    }
    const hub = createLocalConfigHub({
      initialConfig: {
        ...DEFAULT_CONFIG,
        browser: {
          dockEnabled: true,
        },
        dock: {
          items: [storedItem],
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    const main = wrapper.get('main').element
    const mainClass = wrapper.get('main').attributes('class')
    const search = wrapper.get('form').element
    expect(wrapper.get('[aria-label="Dock 栏"]').text()).toContain('Example')

    await wrapper.get('button[aria-label="打开设置"]').trigger('click')
    await wrapper.get('[role="switch"]').setValue(false)
    await flushPromises()
    await wrapper.get('button[aria-label="关闭设置"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[aria-label="Dock 栏"]').exists()).toBe(false)
    expect(wrapper.get('main').element).toBe(main)
    expect(wrapper.get('main').attributes('class')).toBe(mainClass)
    expect(wrapper.get('form').element).toBe(search)
    expect(hub.storedConfig).toMatchObject({
      browser: {
        dockEnabled: false,
      },
      dock: {
        items: [storedItem],
      },
    })

    await wrapper.get('button[aria-label="打开设置"]').trigger('click')
    await wrapper.get('[role="switch"]').setValue(true)
    await flushPromises()
    await wrapper.get('button[aria-label="关闭设置"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[aria-label="Dock 栏"]').text()).toContain('Example')
    expect(wrapper.get('main').attributes('class')).toBe(mainClass)
    wrapper.unmount()
  })

  it('validates and persists a Dock item with a local letter mark', async () => {
    const hub = createLocalConfigHub()
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await wrapper.get('button[aria-label="打开设置"]').trigger('click')
    await wrapper.get('[role="switch"]').setValue(true)
    await flushPromises()
    await wrapper.get('button[aria-label="关闭设置"]').trigger('click')
    await flushPromises()

    await wrapper.get('button[aria-label="添加 Dock 项"]').trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    const nameInput = dialog.get('input[name="name"]')
    const urlInput = dialog.get('input[name="url"]')

    await nameInput.setValue('x'.repeat(61))
    await urlInput.setValue('https://example.com')
    await dialog.get('form').trigger('submit')
    expect(dialog.text()).toContain('名称不能超过 60 个字符')
    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [],
      },
    })

    await nameInput.setValue('Docs')
    await urlInput.setValue('ftp://example.com')
    await dialog.get('form').trigger('submit')
    expect(dialog.text()).toContain('请输入以 http:// 或 https:// 开头的完整网址')

    await urlInput.setValue(`https://example.com/${'a'.repeat(2030)}`)
    await dialog.get('form').trigger('submit')
    expect(dialog.text()).toContain('网址不能超过 2048 个字符')

    await urlInput.setValue('https://Example.com:8443/docs')
    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [
          {
            name: 'Docs',
            url: 'https://example.com:8443/docs',
          },
        ],
      },
    })
    const stored = hub.storedConfig as {
      dock: {
        items: { id: string }[]
      }
    }
    expect(stored.dock.items[0]?.id).toBeTruthy()

    const anchor = wrapper.get('[aria-label="Dock 栏"] a')
    expect(anchor.attributes('href')).toBe('https://example.com:8443/docs')
    expect(anchor.attributes('target')).toBeUndefined()
    expect(anchor.text()).toContain('Docs')
    const icon = anchor.get('[aria-hidden="true"]')
    expect(icon.text()).toBe('D')
    expect(icon.attributes('style')).toContain('background-color')
    wrapper.unmount()

    const reopened = mountNewTab(environment)
    await flushPromises()

    expect(reopened.get('[aria-label="Dock 栏"] a').attributes('href')).toBe(
      'https://example.com:8443/docs',
    )
    reopened.unmount()
  })

  it('rejects malformed HTTP(S) URLs without an explicit authority while accepting valid http URLs', async () => {
    const hub = createLocalConfigHub({
      initialConfig: {
        ...DEFAULT_CONFIG,
        browser: {
          dockEnabled: true,
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await wrapper.get('button[aria-label="添加 Dock 项"]').trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    const urlInput = dialog.get('input[name="url"]')

    for (const malformedUrl of [
      'https:example.com',
      'https:///example.com',
      'http:example.com',
      'http:///example.com',
      'https://*.example.com/path',
      'https://%2a.example.com/path',
      'https://%2A.example.com/path',
    ]) {
      await urlInput.setValue(malformedUrl)
      await dialog.get('form').trigger('submit')
      expect(wrapper.get('[role="dialog"]').text()).toContain(
        '请输入以 http:// 或 https:// 开头的完整网址',
      )
      expect(hub.storedConfig).toMatchObject({
        dock: {
          items: [],
        },
      })
    }

    await dialog.get('input[name="name"]').setValue('HTTP Site')
    await urlInput.setValue('http://Example.COM:8080/path')
    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [
          {
            name: 'HTTP Site',
            url: 'http://example.com:8080/path',
          },
        ],
      },
    })
    wrapper.unmount()
  })

  it('uses a normalized hostname when a Dock item name is blank', async () => {
    const hub = createLocalConfigHub({
      initialConfig: {
        ...DEFAULT_CONFIG,
        browser: {
          dockEnabled: true,
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await wrapper.get('button[aria-label="添加 Dock 项"]').trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    await dialog.get('input[name="name"]').setValue('   ')
    await dialog.get('input[name="url"]').setValue('https://Docs.Example.COM:8443/path?q=1')
    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [
          {
            name: 'docs.example.com',
            url: 'https://docs.example.com:8443/path?q=1',
          },
        ],
      },
    })
    expect(wrapper.get('[aria-label="Dock 栏"] a').text()).toContain('docs.example.com')
    wrapper.unmount()
  })

  it('rejects a blank-name hostname that exceeds the final Dock name limit', async () => {
    const hub = createLocalConfigHub({
      initialConfig: {
        ...DEFAULT_CONFIG,
        browser: {
          dockEnabled: true,
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await wrapper.get('button[aria-label="添加 Dock 项"]').trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    await dialog.get('input[name="name"]').setValue('   ')
    await dialog.get('input[name="url"]').setValue(`https://${'a'.repeat(61)}.example/`)
    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[role="dialog"]').text()).toContain('名称不能超过 60 个字符')
    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [],
      },
    })
    wrapper.unmount()
  })

  it('rejects a URL whose canonical form exceeds the Dock URL limit', async () => {
    const hub = createLocalConfigHub({
      initialConfig: {
        ...DEFAULT_CONFIG,
        browser: {
          dockEnabled: true,
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await wrapper.get('button[aria-label="添加 Dock 项"]').trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    await dialog.get('input[name="name"]').setValue('Unicode')
    await dialog.get('input[name="url"]').setValue(`https://example.com/${'微'.repeat(231)}`)
    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[role="dialog"]').text()).toContain('网址不能超过 2048 个字符')
    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [],
      },
    })
    wrapper.unmount()
  })

  it('keeps a 60-character Dock name with astral symbols valid after reopening', async () => {
    const hub = createLocalConfigHub({
      initialConfig: {
        ...DEFAULT_CONFIG,
        browser: {
          dockEnabled: true,
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)
    const name = '😀'.repeat(60)

    await flushPromises()
    await wrapper.get('button[aria-label="添加 Dock 项"]').trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    await dialog.get('input[name="name"]').setValue(name)
    await dialog.get('input[name="url"]').setValue('https://emoji.example/')
    await dialog.get('form').trigger('submit')
    await flushPromises()
    wrapper.unmount()

    const reopened = mountNewTab(environment)
    await flushPromises()

    expect(reopened.find('[role="alert"]').exists()).toBe(false)
    expect(reopened.get('[aria-label="Dock 栏"]').text()).toContain(name)
    reopened.unmount()
  })

  it('closes the Dock editor and shows the config alert when saving fails', async () => {
    const hub = createLocalConfigHub({
      initialConfig: {
        ...DEFAULT_CONFIG,
        browser: {
          dockEnabled: true,
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    hub.setFailWrite(true)
    await wrapper.get('button[aria-label="添加 Dock 项"]').trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    await dialog.get('input[name="name"]').setValue('Failed')
    await dialog.get('input[name="url"]').setValue('https://failed.example/')
    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(wrapper.get('[role="alert"]').text()).toContain(testMessages.configSaveFailed)
    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [],
      },
    })
    expect(wrapper.get('[aria-label="Dock 栏"]').text()).toContain('还没有 Dock 项')
    wrapper.unmount()
  })

  it('keeps stored Dock data and rolls back the UI when an edit cannot be saved', async () => {
    const originalItem = {
      id: 'dock-1',
      name: 'Original',
      url: 'https://original.example/',
    }
    const hub = createLocalConfigHub({
      initialConfig: {
        ...DEFAULT_CONFIG,
        browser: {
          dockEnabled: true,
        },
        dock: {
          items: [originalItem],
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    hub.setFailWrite(true)
    await wrapper.get('button[aria-label="编辑 Dock 项：Original"]').trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    await dialog.get('input[name="name"]').setValue('Changed')
    await dialog.get('input[name="url"]').setValue('https://changed.example/')
    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [originalItem],
      },
    })
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(wrapper.get('[aria-label="Dock 栏"] a').attributes('aria-label')).toBe('Original')
    expect(wrapper.find('[aria-label="Dock 栏"] [aria-label="Changed"]').exists()).toBe(false)
    expect(wrapper.get('[role="alert"]').text()).toContain(testMessages.configSaveFailed)
    expect(wrapper.get('button[aria-label="编辑 Dock 项：Original"]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('edits and confirms before deleting a Dock item', async () => {
    const hub = createLocalConfigHub({
      initialConfig: {
        ...DEFAULT_CONFIG,
        browser: {
          dockEnabled: true,
        },
        dock: {
          items: [
            {
              id: 'dock-1',
              name: 'Example',
              url: 'https://example.com/',
            },
          ],
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    await wrapper.get('button[aria-label="编辑 Dock 项：Example"]').trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    const nameInput = dialog.get('input[name="name"]')
    const urlInput = dialog.get('input[name="url"]')
    expect((nameInput.element as HTMLInputElement).value).toBe('Example')
    expect((urlInput.element as HTMLInputElement).value).toBe('https://example.com/')

    await nameInput.setValue('Renamed')
    await urlInput.setValue('https://renamed.example/docs')
    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [
          {
            id: 'dock-1',
            name: 'Renamed',
            url: 'https://renamed.example/docs',
          },
        ],
      },
    })
    expect(wrapper.get('[aria-label="Dock 栏"] a').text()).toContain('Renamed')

    await wrapper.get('button[aria-label="删除 Dock 项：Renamed"]').trigger('click')
    let confirmation = wrapper.get('[role="alertdialog"]')
    expect(confirmation.text()).toContain('删除后无法恢复')
    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [
          {
            id: 'dock-1',
          },
        ],
      },
    })

    const cancel = confirmation.findAll('button').find(button => button.text() === '取消')
    if (!cancel) {
      throw new Error('Expected a cancel button in the delete confirmation')
    }
    await cancel.trigger('click')
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false)
    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [
          {
            id: 'dock-1',
          },
        ],
      },
    })

    await wrapper.get('button[aria-label="删除 Dock 项：Renamed"]').trigger('click')
    confirmation = wrapper.get('[role="alertdialog"]')
    const confirm = confirmation.findAll('button').find(button => button.text() === '确认删除')
    if (!confirm) {
      throw new Error('Expected a confirm button in the delete confirmation')
    }
    await confirm.trigger('click')
    await flushPromises()

    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false)
    expect(hub.storedConfig).toMatchObject({
      browser: {
        dockEnabled: true,
      },
      dock: {
        items: [],
      },
    })
    expect(wrapper.get('[aria-label="Dock 栏"]').text()).toContain('还没有 Dock 项')
    wrapper.unmount()
  })

  it('restores focus to the edited Dock item after cancel, Escape, and save', async () => {
    const hub = createLocalConfigHub({
      initialConfig: {
        ...DEFAULT_CONFIG,
        browser: {
          dockEnabled: true,
        },
        dock: {
          items: [
            {
              id: 'dock-1',
              name: 'Original',
              url: 'https://original.example/',
            },
          ],
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment, {
      attachTo: document.body,
    })

    await flushPromises()
    const editButton = wrapper.get('button[aria-label="编辑 Dock 项：Original"]')
    ;(editButton.element as HTMLElement).focus()
    await editButton.trigger('click')
    await flushPromises()

    let dialog = wrapper.get('[role="dialog"]')
    await dialog.get('button[aria-label="取消"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(document.activeElement).toBe(editButton.element)

    await editButton.trigger('click')
    await flushPromises()
    dialog = wrapper.get('[role="dialog"]')
    await dialog.trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(document.activeElement).toBe(editButton.element)

    await editButton.trigger('click')
    await flushPromises()
    dialog = wrapper.get('[role="dialog"]')
    await dialog.get('input[name="name"]').setValue('Updated')
    await dialog.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    const updatedEditButton = wrapper.get('button[aria-label="编辑 Dock 项：Updated"]')
    expect(document.activeElement).toBe(updatedEditButton.element)
    wrapper.unmount()
  })

  it('reorders Dock items with keyboard controls and drag-and-drop and persists the order', async () => {
    const hub = createLocalConfigHub({
      initialConfig: {
        ...DEFAULT_CONFIG,
        browser: {
          dockEnabled: true,
        },
        dock: {
          items: [
            { id: 'dock-1', name: 'Alpha', url: 'https://alpha.example/' },
            { id: 'dock-2', name: 'Beta', url: 'https://beta.example/' },
            { id: 'dock-3', name: 'Gamma', url: 'https://gamma.example/' },
          ],
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    const itemNames = () => {
      return wrapper
        .findAll('[aria-label="Dock 栏"] li a')
        .map(anchor => anchor.attributes('aria-label'))
    }
    expect(itemNames()).toEqual(['Alpha', 'Beta', 'Gamma'])
    expect(
      wrapper.get('button[aria-label="前移：Alpha"]').attributes('disabled'),
    ).toBeDefined()
    expect(
      wrapper.get('button[aria-label="后移：Gamma"]').attributes('disabled'),
    ).toBeDefined()

    await wrapper.get('button[aria-label="后移：Alpha"]').trigger('click')
    await flushPromises()
    expect(itemNames()).toEqual(['Beta', 'Alpha', 'Gamma'])

    await wrapper.get('button[aria-label="前移：Gamma"]').trigger('click')
    await flushPromises()
    expect(itemNames()).toEqual(['Beta', 'Gamma', 'Alpha'])

    const listItems = wrapper.findAll('[aria-label="Dock 栏"] li')
    const gammaItem = listItems.find(item => item.text().includes('Gamma'))
    const betaItem = listItems.find(item => item.text().includes('Beta'))
    if (!gammaItem || !betaItem) {
      throw new Error('Expected Dock items before dragging')
    }
    const dataTransfer = {
      effectAllowed: '',
      getData: vi.fn(() => 'dock-3'),
      setData: vi.fn(),
    }
    await gammaItem.get('[draggable="true"]').trigger('dragstart', { dataTransfer })
    await betaItem.trigger('dragover', { dataTransfer })
    await betaItem.trigger('drop', { dataTransfer })
    await flushPromises()

    expect(itemNames()).toEqual(['Gamma', 'Beta', 'Alpha'])
    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [
          { id: 'dock-3' },
          { id: 'dock-2' },
          { id: 'dock-1' },
        ],
      },
    })
    wrapper.unmount()

    const reopened = mountNewTab(environment)
    await flushPromises()
    expect(
      reopened
        .findAll('[aria-label="Dock 栏"] li a')
        .map(anchor => anchor.attributes('aria-label')),
    ).toEqual(['Gamma', 'Beta', 'Alpha'])
    reopened.unmount()
  })

  it('keeps focus on the moved Dock item at both boundaries and persists the new order', async () => {
    const hub = createLocalConfigHub({
      initialConfig: {
        ...DEFAULT_CONFIG,
        browser: {
          dockEnabled: true,
        },
        dock: {
          items: [
            { id: 'dock-1', name: 'Alpha', url: 'https://alpha.example/' },
            { id: 'dock-2', name: 'Beta', url: 'https://beta.example/' },
            { id: 'dock-3', name: 'Gamma', url: 'https://gamma.example/' },
          ],
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    let wrapper = mountNewTab(environment, {
      attachTo: document.body,
    })

    await flushPromises()
    const linkNames = () => {
      return wrapper
        .findAll('[aria-label="Dock 栏"] li a')
        .map(anchor => anchor.attributes('aria-label'))
    }
    ;(wrapper.get('button[aria-label="前移：Gamma"]').element as HTMLElement).focus()
    await wrapper.get('button[aria-label="前移：Gamma"]').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(
      wrapper.get('button[aria-label="前移：Gamma"]').element,
    )

    await wrapper.get('button[aria-label="前移：Gamma"]').trigger('click')
    await flushPromises()
    expect(linkNames()).toEqual(['Gamma', 'Alpha', 'Beta'])
    expect(document.activeElement).toBe(
      wrapper.get('button[aria-label="后移：Gamma"]').element,
    )
    wrapper.unmount()

    wrapper = mountNewTab(environment, {
      attachTo: document.body,
    })
    await flushPromises()
    expect(linkNames()).toEqual(['Gamma', 'Alpha', 'Beta'])

    ;(wrapper.get('button[aria-label="后移：Alpha"]').element as HTMLElement).focus()
    await wrapper.get('button[aria-label="后移：Alpha"]').trigger('click')
    await flushPromises()
    expect(linkNames()).toEqual(['Gamma', 'Beta', 'Alpha'])
    expect(document.activeElement).toBe(
      wrapper.get('button[aria-label="前移：Alpha"]').element,
    )
    expect(hub.storedConfig).toMatchObject({
      dock: {
        items: [
          { id: 'dock-3' },
          { id: 'dock-2' },
          { id: 'dock-1' },
        ],
      },
    })
    wrapper.unmount()

    const reopened = mountNewTab(environment)
    await flushPromises()
    expect(
      reopened
        .findAll('[aria-label="Dock 栏"] li a')
        .map(anchor => anchor.attributes('aria-label')),
    ).toEqual(['Gamma', 'Beta', 'Alpha'])
    reopened.unmount()
  })

  it('stops adding at 64 Dock items and shows a clear limit message', async () => {
    const hub = createLocalConfigHub({
      initialConfig: {
        ...DEFAULT_CONFIG,
        browser: {
          dockEnabled: true,
        },
        dock: {
          items: Array.from({ length: 63 }, (_, index) => ({
            id: `dock-${index + 1}`,
            name: `Site ${index + 1}`,
            url: `https://site-${index + 1}.example/`,
          })),
        },
      },
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment, {
      attachTo: document.body,
    })

    await flushPromises()
    const addButton = wrapper.get('button[aria-label="添加 Dock 项"]')
    expect(addButton.attributes('disabled')).toBeUndefined()

    await addButton.trigger('click')
    const dialog = wrapper.get('[role="dialog"]')
    await dialog.get('input[name="name"]').setValue('Last')
    await dialog.get('input[name="url"]').setValue('https://last.example/')
    await dialog.get('form').trigger('submit')
    await flushPromises()

    const stored = hub.storedConfig as {
      dock: {
        items: { id: string }[]
      }
    }
    expect(stored.dock.items).toHaveLength(64)
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(wrapper.get('[role="status"]').text()).toContain('已达到 64 个 Dock 项上限')
    expect(addButton.attributes('disabled')).toBeDefined()
    const lastItemLink = wrapper.get('[aria-label="Dock 栏"] a[aria-label="Last"]')
    expect(document.activeElement).toBe(lastItemLink.element)
    wrapper.unmount()
  })

  it('ignores empty input and treats URL text as ordinary keywords', async () => {
    const hub = createLocalConfigHub()
    const { environment, state } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()

    const writesAfterLoad = hub.writeCount
    const input = wrapper.get('input[type="search"]')
    const form = wrapper.get('form')

    await input.setValue('   ')
    await form.trigger('submit')
    expect(state.navigations).toEqual([])

    await input.setValue('https://example.com/path?q=1')
    expect(state.navigations).toEqual([])
    expect(hub.writeCount).toBe(writesAfterLoad)

    await form.trigger('submit')

    expect(state.navigations).toEqual([
      'https://www.bing.com/search?q=https%3A%2F%2Fexample.com%2Fpath%3Fq%3D1',
    ])
    expect(hub.writeCount).toBe(writesAfterLoad)
    wrapper.unmount()
  })

  it('uses each built-in engine result template for a temporary selection', async () => {
    const { environment, state } = createTestEnvironment(createLocalConfigHub())
    const wrapper = mountNewTab(environment)

    await flushPromises()

    const engineSelect = wrapper.get('select[aria-label="搜索引擎"]')
    const input = wrapper.get('input[type="search"]')
    const form = wrapper.get('form')
    const cases = [
      ['bing', 'https://www.bing.com/search?q=%E6%B5%8B%E8%AF%95'],
      ['google', 'https://www.google.com/search?q=%E6%B5%8B%E8%AF%95'],
      ['baidu', 'https://www.baidu.com/s?wd=%E6%B5%8B%E8%AF%95'],
      ['duckduckgo', 'https://duckduckgo.com/?q=%E6%B5%8B%E8%AF%95'],
    ] as const

    for (const [engineId, expectedUrl] of cases) {
      await engineSelect.setValue(engineId)
      await input.setValue('测试')
      await form.trigger('submit')
      expect(state.navigations.at(-1)).toBe(expectedUrl)
    }

    wrapper.unmount()
  })

  it('keeps corrupted local data intact and warns instead of overwriting it', async () => {
    const corruptedConfig = {
      schemaVersion: 2,
      appearance: {
        theme: 'sepia',
      },
      search: {
        defaultEngine: 'bing',
        customEngines: [],
      },
    }
    const hub = createLocalConfigHub({
      initialConfig: corruptedConfig,
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain(testMessages.configCorrupt)
    expect(wrapper.get('button[aria-label="切换到深色模式"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('button[aria-label="打开设置"]').attributes('disabled')).toBeDefined()
    expect(hub.storedConfig).toEqual(corruptedConfig)
    expect(hub.writeCount).toBe(0)

    await wrapper.get('button[aria-label="切换到深色模式"]').trigger('click')
    await flushPromises()

    expect(hub.storedConfig).toEqual(corruptedConfig)
    expect(hub.writeCount).toBe(0)
    wrapper.unmount()
  })

  it('treats duplicate Dock item ids as corrupt data without overwriting them', async () => {
    const corruptedConfig = {
      ...DEFAULT_CONFIG,
      browser: {
        dockEnabled: true,
      },
      dock: {
        items: [
          {
            id: 'dock-1',
            name: 'First',
            url: 'https://first.example/',
          },
          {
            id: 'dock-1',
            name: 'Second',
            url: 'https://second.example/',
          },
        ],
      },
    }
    const hub = createLocalConfigHub({
      initialConfig: corruptedConfig,
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain(testMessages.configCorrupt)
    expect(wrapper.get('button[aria-label="打开设置"]').attributes('disabled')).toBeDefined()
    expect(hub.storedConfig).toEqual(corruptedConfig)
    expect(hub.writeCount).toBe(0)
    wrapper.unmount()
  })

  it('keeps invalid custom engine data intact and disables editing', async () => {
    const invalidConfig = {
      schemaVersion: 2,
      appearance: {
        theme: 'light',
      },
      search: {
        defaultEngine: 'custom-docs',
        customEngines: [
          {
            id: 'custom-docs',
            name: '文档搜索',
            searchTemplate: 'http://search.example/results?q={query}',
          },
        ],
      },
      browser: {
        dockEnabled: false,
      },
      dock: {
        items: [],
      },
    }
    const hub = createLocalConfigHub({
      initialConfig: invalidConfig,
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain(testMessages.configCorrupt)
    expect(wrapper.get('button[aria-label="打开设置"]').attributes('disabled')).toBeDefined()
    expect(hub.storedConfig).toEqual(invalidConfig)
    expect(hub.writeCount).toBe(0)
    wrapper.unmount()
  })

  it('refuses to downgrade or overwrite an unsupported schema version', async () => {
    const unsupportedConfig = {
      schemaVersion: 3,
      appearance: {
        theme: 'dark',
      },
    }
    const hub = createLocalConfigHub({
      initialConfig: unsupportedConfig,
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain(
      '本地配置版本不受支持，本次会话不会覆盖已有数据。',
    )
    expect(wrapper.get('button[aria-label="切换到深色模式"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('button[aria-label="打开设置"]').attributes('disabled')).toBeDefined()
    expect(hub.storedConfig).toEqual(unsupportedConfig)
    expect(hub.writeCount).toBe(0)
    wrapper.unmount()
  })

  it('rolls back a failed save, disables editing, and recovers after reopening', async () => {
    const hub = createLocalConfigHub()
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()
    hub.setFailWrite(true)

    await wrapper.get('button[aria-label="切换到深色模式"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-theme]').attributes('data-theme')).toBe('light')
    expect(wrapper.get('[role="alert"]').text()).toContain(testMessages.configSaveFailed)
    expect(wrapper.get('button[aria-label="切换到深色模式"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('button[aria-label="打开设置"]').attributes('disabled')).toBeDefined()
    expect(hub.storedConfig).toEqual(DEFAULT_CONFIG)
    wrapper.unmount()

    hub.setFailWrite(false)
    const reopened = mountNewTab(environment)
    await flushPromises()

    expect(reopened.get('[data-theme]').attributes('data-theme')).toBe('light')
    await reopened.get('button[aria-label="切换到深色模式"]').trigger('click')
    await flushPromises()

    expect(reopened.get('[data-theme]').attributes('data-theme')).toBe('dark')
    expect(reopened.find('[role="alert"]').exists()).toBe(false)
    expect(hub.storedConfig).toMatchObject({
      appearance: {
        theme: 'dark',
      },
    })
    reopened.unmount()
  })

  it('merges changes from two open pages instead of writing stale snapshots', async () => {
    const hub = createLocalConfigHub()
    const firstEnvironment = createTestEnvironment(hub).environment
    const secondEnvironment = createTestEnvironment(hub).environment
    const firstPage = mountNewTab(firstEnvironment)
    const secondPage = mountNewTab(secondEnvironment)

    await flushPromises()

    await firstPage.get('button[aria-label="切换到深色模式"]').trigger('click')
    await flushPromises()

    await secondPage.get('button[aria-label="打开设置"]').trigger('click')
    await secondPage.get('[role="dialog"] select[aria-label="默认搜索引擎"]').setValue('google')
    await flushPromises()

    expect(hub.storedConfig).toEqual({
      schemaVersion: 2,
      appearance: {
        theme: 'dark',
      },
      search: {
        defaultEngine: 'google',
        customEngines: [],
      },
      browser: {
        dockEnabled: false,
      },
      dock: {
        items: [],
      },
    })
    expect(firstPage.get('[data-theme]').attributes('data-theme')).toBe('dark')
    expect(secondPage.get('[data-theme]').attributes('data-theme')).toBe('dark')
    expect(firstPage.get<HTMLSelectElement>('select[aria-label="搜索引擎"]').element.value).toBe('google')
    expect(secondPage.get<HTMLSelectElement>('select[aria-label="搜索引擎"]').element.value).toBe('google')
    secondPage.unmount()
    firstPage.unmount()
  })

  it('syncs custom engines across open pages without losing concurrent changes', async () => {
    const hub = createLocalConfigHub()
    const firstEnvironment = createTestEnvironment(hub).environment
    const secondEnvironment = createTestEnvironment(hub).environment
    const firstPage = mountNewTab(firstEnvironment)
    const secondPage = mountNewTab(secondEnvironment)

    await flushPromises()
    await openSettings(firstPage)
    await addCustomEngine(firstPage, {
      name: '文档搜索',
      searchTemplate: 'https://search.example/results?q={query}',
    })

    const stored = hub.storedConfig as {
      search: { customEngines: Array<{ id: string }> }
    }
    const customEngine = stored.search.customEngines[0]
    if (!customEngine) {
      throw new Error('Expected the custom engine to be persisted')
    }

    await secondPage.get('button[aria-label="切换到深色模式"]').trigger('click')
    await flushPromises()
    await openSettings(secondPage)
    await secondPage
      .get('[role="dialog"] select[aria-label="默认搜索引擎"]')
      .setValue(customEngine.id)
    await flushPromises()

    expect(hub.storedConfig).toEqual({
      schemaVersion: 2,
      appearance: {
        theme: 'dark',
      },
      search: {
        defaultEngine: customEngine.id,
        customEngines: [
          {
            id: customEngine.id,
            name: '文档搜索',
            searchTemplate: 'https://search.example/results?q={query}',
          },
        ],
      },
      browser: {
        dockEnabled: false,
      },
      dock: {
        items: [],
      },
    })
    expect(firstPage.get('[data-theme]').attributes('data-theme')).toBe('dark')
    expect(secondPage.get('[data-theme]').attributes('data-theme')).toBe('dark')
    expect(firstPage.get<HTMLSelectElement>('select[aria-label="搜索引擎"]').element.value)
      .toBe(customEngine.id)
    expect(secondPage.get<HTMLSelectElement>('select[aria-label="搜索引擎"]').element.value)
      .toBe(customEngine.id)
    secondPage.unmount()
    firstPage.unmount()
  })

  it('merges simultaneous Dock additions from two open pages with unique ids', async () => {
    const hub = createLocalConfigHub({
      initialConfig: {
        ...DEFAULT_CONFIG,
        browser: {
          dockEnabled: true,
        },
      },
    })
    const firstEnvironment = createTestEnvironment(hub).environment
    const secondEnvironment = createTestEnvironment(hub).environment
    const firstPage = mountNewTab(firstEnvironment)
    const secondPage = mountNewTab(secondEnvironment)

    await flushPromises()
    await firstPage.get('button[aria-label="添加 Dock 项"]').trigger('click')
    await secondPage.get('button[aria-label="添加 Dock 项"]').trigger('click')
    await firstPage.get('[role="dialog"] input[name="name"]').setValue('First')
    await firstPage.get('[role="dialog"] input[name="url"]').setValue('https://first.example/')
    await secondPage.get('[role="dialog"] input[name="name"]').setValue('Second')
    await secondPage.get('[role="dialog"] input[name="url"]').setValue('https://second.example/')

    await Promise.all([
      firstPage.get('[role="dialog"] form').trigger('submit'),
      secondPage.get('[role="dialog"] form').trigger('submit'),
    ])
    await flushPromises()

    const stored = hub.storedConfig as {
      dock: {
        items: { id: string, name: string }[]
      }
    }
    expect(stored.dock.items).toHaveLength(2)
    expect(new Set(stored.dock.items.map(item => item.id)).size).toBe(2)
    expect(stored.dock.items.map(item => item.name).sort()).toEqual(['First', 'Second'])
    expect(firstPage.get('[aria-label="Dock 栏"]').text()).toContain('First')
    expect(firstPage.get('[aria-label="Dock 栏"]').text()).toContain('Second')
    expect(secondPage.get('[aria-label="Dock 栏"]').text()).toContain('First')
    expect(secondPage.get('[aria-label="Dock 栏"]').text()).toContain('Second')
    firstPage.unmount()
    secondPage.unmount()
  })

  it('keeps the page usable when local config cannot be read', async () => {
    const hub = createLocalConfigHub({
      failRead: true,
    })
    const { environment } = createTestEnvironment(hub)
    const wrapper = mountNewTab(environment)

    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('微页 - LilTab')
    expect(wrapper.get('[role="alert"]').text()).toContain(
      '本地配置暂时无法读取，本次会话不会覆盖已有数据。',
    )
    expect(wrapper.get('button[aria-label="切换到深色模式"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('button[aria-label="打开设置"]').attributes('disabled')).toBeDefined()
    expect(hub.storedConfig).toBeUndefined()
    expect(hub.writeCount).toBe(0)
    wrapper.unmount()
  })

  it('never autofocuses the search box or steals focus while timers run', async () => {
    vi.useFakeTimers()
    const { environment } = createTestEnvironment(createLocalConfigHub())
    const wrapper = mountNewTab(environment, {
      attachTo: document.body,
    })

    await flushPromises()

    const searchInput = wrapper.get('input[type="search"]').element
    const settingsButton = wrapper.get('button[aria-label="打开设置"]').element as HTMLElement
    expect(searchInput.hasAttribute('autofocus')).toBe(false)
    expect(document.activeElement).not.toBe(searchInput)

    settingsButton.focus()
    await vi.advanceTimersByTimeAsync(2000)

    expect(document.activeElement).toBe(settingsButton)
    wrapper.unmount()
  })

  it('names the settings dialog and manages keyboard focus', async () => {
    const { environment } = createTestEnvironment(createLocalConfigHub())
    const wrapper = mountNewTab(environment, {
      attachTo: document.body,
    })

    await flushPromises()

    const settingsButton = wrapper.get('button[aria-label="打开设置"]')
    ;(settingsButton.element as HTMLElement).focus()
    await settingsButton.trigger('click')
    await flushPromises()

    const dialog = wrapper.get('[role="dialog"]')
    const titleId = dialog.attributes('aria-labelledby')
    const closeButton = wrapper.get('button[aria-label="关闭设置"]')
    expect(titleId).toBeTruthy()
    expect(wrapper.get(`#${titleId}`).text()).toBe('设置')
    expect(dialog.attributes('aria-modal')).toBe('true')
    expect(document.activeElement).toBe(closeButton.element)

    const focusable = dialog.findAll('button, select, input').map(element => element.element)
    const last = focusable.at(-1) as HTMLElement
    last.focus()
    await dialog.trigger('keydown', { key: 'Tab' })
    expect(document.activeElement).toBe(closeButton.element)

    ;(closeButton.element as HTMLElement).focus()
    await dialog.trigger('keydown', { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)

    await dialog.trigger('keydown', { key: 'Escape' })
    await flushPromises()

    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(document.activeElement).toBe(settingsButton.element)
    wrapper.unmount()
  })

  it('keeps keyboard focus inside settings while using the custom engine editor', async () => {
    const { environment } = createTestEnvironment(createLocalConfigHub())
    const wrapper = mountNewTab(environment, {
      attachTo: document.body,
    })

    await flushPromises()
    await wrapper.get('button[aria-label="打开设置"]').trigger('click')

    const addEngineButton = wrapper
      .findAll('[role="dialog"] button')
      .find(button => button.text() === '添加搜索引擎')
    if (!addEngineButton) {
      throw new Error('Expected an add custom engine control in settings')
    }

    await addEngineButton.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('input[aria-label="名称"]').element)

    const cancelButton = wrapper
      .findAll('[role="dialog"] button')
      .find(button => button.text() === '取消')
    if (!cancelButton) {
      throw new Error('Expected a cancel control in the custom engine editor')
    }

    await cancelButton.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(addEngineButton.element)

    await addEngineButton.trigger('click')
    await wrapper.get('input[aria-label="名称"]').setValue('文档搜索')
    await wrapper.get('input[aria-label="搜索模板"]').setValue('https://search.example/results?q={query}')
    await wrapper.get('form[aria-label="自定义搜索引擎"]').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[role="dialog"]').element.contains(document.activeElement)).toBe(true)

    await wrapper.get('button[aria-label="编辑 文档搜索"]').trigger('click')
    await wrapper.get('button[aria-label="删除 文档搜索"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('form[aria-label="自定义搜索引擎"]').exists()).toBe(false)
    expect(wrapper.get('[role="dialog"]').element.contains(document.activeElement)).toBe(true)
    wrapper.unmount()
  })
})

type MountedNewTab = ReturnType<typeof mountNewTab>

async function openSettings(wrapper: MountedNewTab) {
  await wrapper.get('button[aria-label="打开设置"]').trigger('click')
}

async function openCustomEngineForm(wrapper: MountedNewTab) {
  const addEngineButton = wrapper
    .findAll('[role="dialog"] button')
    .find(button => button.text() === '添加搜索引擎')
  if (!addEngineButton) {
    throw new Error('Expected an add custom engine control in settings')
  }

  await addEngineButton.trigger('click')
}

async function addCustomEngine(
  wrapper: MountedNewTab,
  draft: { name: string, searchTemplate: string },
) {
  await openCustomEngineForm(wrapper)
  await wrapper.get('input[aria-label="名称"]').setValue(draft.name)
  await wrapper.get('input[aria-label="搜索模板"]').setValue(draft.searchTemplate)
  await wrapper.get('form[aria-label="自定义搜索引擎"]').trigger('submit')
  await flushPromises()
}
