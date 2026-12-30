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

const DEFAULT_CONFIG = {
  schemaVersion: 1,
  appearance: {
    theme: 'light',
  },
  search: {
    defaultEngine: 'bing',
  },
} as const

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
      schemaVersion: 1,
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
      schemaVersion: 1,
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
      schemaVersion: 1,
      search: {
        defaultEngine: 'google',
      },
    })
    wrapper.unmount()

    const reopened = mountNewTab(environment)
    await flushPromises()

    expect((reopened.get('select[aria-label="搜索引擎"]').element as HTMLSelectElement).value).toBe('google')
    reopened.unmount()
  })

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
      schemaVersion: 1,
      appearance: {
        theme: 'sepia',
      },
      search: {
        defaultEngine: 'bing',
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

  it('refuses to downgrade or overwrite an unsupported schema version', async () => {
    const unsupportedConfig = {
      schemaVersion: 2,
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
      schemaVersion: 1,
      appearance: {
        theme: 'dark',
      },
      search: {
        defaultEngine: 'google',
      },
    })
    expect(firstPage.get('[data-theme]').attributes('data-theme')).toBe('dark')
    expect(secondPage.get('[data-theme]').attributes('data-theme')).toBe('dark')
    expect((firstPage.get('select[aria-label="搜索引擎"]').element as HTMLSelectElement).value).toBe('google')
    expect((secondPage.get('select[aria-label="搜索引擎"]').element as HTMLSelectElement).value).toBe('google')
    secondPage.unmount()
    firstPage.unmount()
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

    const focusable = dialog.findAll('button, select').map(element => element.element)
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
})
