import type {
  LocalConfigUpdater,
  LocalConfigUpdateResult,
  NewTabEnvironment,
  Theme,
} from '@/entrypoints/newtab/environment'
import type { NewTabMessageKey } from '@/entrypoints/newtab/messages'
import { mount } from '@vue/test-utils'

import App from '@/entrypoints/newtab/App.vue'

export const testMessages: Record<NewTabMessageKey, string> = {
  addCustomEngineTitle: '添加自定义搜索引擎',
  addSearchEngine: '添加搜索引擎',
  appearanceLabel: '外观',
  builtInSearchEngine: '内置',
  cancel: '取消',
  closeSettings: '关闭设置',
  configCorrupt: '本地配置已损坏，本次会话不会覆盖已有数据。',
  configReadFailed: '本地配置暂时无法读取，本次会话不会覆盖已有数据。',
  configSaveFailed: '本地配置保存失败，请稍后重试。',
  configUnsupported: '本地配置版本不受支持，本次会话不会覆盖已有数据。',
  customSearchEngine: '自定义',
  customSearchEngineForm: '自定义搜索引擎',
  defaultSearchEngineBadge: '默认',
  defaultEngineLabel: '默认搜索引擎',
  deleteSearchEngine: '删除',
  editCustomEngineTitle: '编辑自定义搜索引擎',
  editSearchEngine: '编辑',
  engineNameLabel: '名称',
  engineNameRequired: '请输入搜索引擎名称。',
  engineTemplateCredentials: '搜索模板不能包含用户名或密码。',
  engineTemplateHttps: '搜索模板必须使用 HTTPS。',
  engineTemplateInvalid: '请输入有效的 HTTPS 搜索模板。',
  engineTemplatePlaceholder: '搜索模板必须且只能包含一个 {query} 占位符。',
  engineTemplateRequired: '请输入 HTTPS 搜索模板。',
  extensionDescription: '一个本地优先的浏览器新标签页扩展。',
  extensionName: '微页 - LilTab',
  openSettings: '打开设置',
  pageTitle: '微页 - LilTab',
  saveSearchEngine: '保存',
  searchEngineLabel: '搜索引擎',
  searchEngineTemporaryDescription: '临时切换不会更改默认搜索引擎',
  searchEnginesLabel: '搜索引擎',
  searchLabel: '搜索',
  searchPlaceholder: '搜索网页',
  searchTemplateLabel: '搜索模板',
  searchTemplatePlaceholder: 'https://example.com/search?q={query}',
  settingsTitle: '设置',
  themeDark: '深色',
  themeLight: '浅色',
  themeToDark: '切换到深色模式',
  themeToLight: '切换到浅色模式',
}

export interface LocalConfigHubOptions {
  failRead?: boolean
  failWrite?: boolean
  initialConfig?: unknown
}

export interface LocalConfigHub {
  readonly storedConfig: unknown
  readonly writeCount: number
  setFailRead: (value: boolean) => void
  setFailWrite: (value: boolean) => void
  updateLocalConfig: (update: LocalConfigUpdater) => Promise<LocalConfigUpdateResult>
  watchLocalConfig: (listener: (current: unknown) => void) => () => void
}

export function createDeferred<T>() {
  let reject!: (reason?: unknown) => void
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    reject = promiseReject
    resolve = promiseResolve
  })

  return { promise, reject, resolve }
}

export function createLocalConfigHub(options: LocalConfigHubOptions = {}): LocalConfigHub {
  let failRead = options.failRead ?? false
  let failWrite = options.failWrite ?? false
  let storedConfig = options.initialConfig
  let writeCount = 0
  let updateQueue = Promise.resolve()
  const listeners = new Set<(current: unknown) => void>()

  return {
    get storedConfig() {
      return storedConfig
    },
    get writeCount() {
      return writeCount
    },
    setFailRead(value) {
      failRead = value
    },
    setFailWrite(value) {
      failWrite = value
    },
    updateLocalConfig(update) {
      const operation = updateQueue.then<LocalConfigUpdateResult>(() => {
        if (failRead) {
          return {
            status: 'unavailable',
            operation: 'read',
          }
        }

        const result = update(cloneValue(storedConfig))
        if (result.status !== 'written') {
          return result
        }

        if (failWrite) {
          return {
            status: 'unavailable',
            operation: 'write',
          }
        }

        storedConfig = cloneValue(result.config)
        writeCount += 1
        for (const listener of listeners) {
          listener(cloneValue(storedConfig))
        }

        return result
      })

      updateQueue = operation.then(
        () => undefined,
        () => undefined,
      )
      return operation
    },
    watchLocalConfig(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

export function createTestEnvironment(
  hub: LocalConfigHub,
  systemTheme: Theme = 'light',
) {
  let currentSystemTheme = systemTheme
  const appliedThemes: Theme[] = []
  const navigations: string[] = []
  const environment: NewTabEnvironment = {
    now: () => new Date(),
    setInterval: (callback: () => void, delay: number) => {
      const timer = window.setInterval(callback, delay)
      return () => window.clearInterval(timer)
    },
    getLocale: () => 'en-US',
    getMessage: key => testMessages[key],
    getSystemTheme: () => currentSystemTheme,
    updateLocalConfig: update => hub.updateLocalConfig(update),
    watchLocalConfig: listener => hub.watchLocalConfig(listener),
    applyTheme: (theme) => {
      appliedThemes.push(theme)
    },
    navigateTo: (url) => {
      navigations.push(url)
    },
  }

  return {
    environment,
    state: {
      appliedThemes,
      navigations,
      setSystemTheme(theme: Theme) {
        currentSystemTheme = theme
      },
    },
  }
}

export function mountNewTab(
  environment: NewTabEnvironment,
  options: { attachTo?: HTMLElement } = {},
) {
  return mount(App, {
    ...(options.attachTo
      ? { attachTo: options.attachTo }
      : {}),
    props: {
      environment,
    },
  })
}

function cloneValue<T>(value: T): T {
  return value === undefined
    ? value
    : structuredClone(value)
}
