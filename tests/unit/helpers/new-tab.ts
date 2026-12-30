import type { LocalConfigSnapshotResult } from '@/entrypoints/newtab/config'
import type {
  LocalConfigUpdater,
  LocalConfigUpdateResult,
  NewTabEnvironment,
  Theme,
} from '@/entrypoints/newtab/environment'
import type { NewTabMessageKey } from '@/entrypoints/newtab/messages'
import { mount } from '@vue/test-utils'

import App from '@/entrypoints/newtab/App.vue'
import { parseLocalConfig } from '@/entrypoints/newtab/config'
import localeMessages from '@/public/_locales/zh_CN/messages.json'

let environmentSequence = 0

export const testMessages = Object.fromEntries(
  Object.entries(localeMessages).map(([key, value]) => [key, value.message]),
) as Record<NewTabMessageKey, string>

export interface LocalConfigHubOptions {
  failRead?: boolean
  failWrite?: boolean
  initialConfig?: unknown
}

export interface LocalConfigHub {
  readonly storedConfig: unknown
  readonly writeCount: number
  readLocalConfigSnapshot: () => Promise<LocalConfigSnapshotResult>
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
    async readLocalConfigSnapshot(): Promise<LocalConfigSnapshotResult> {
      if (failRead) {
        return { status: 'unavailable' }
      }
      const parsed = parseLocalConfig(storedConfig)
      return parsed.status === 'valid'
        ? {
            status: 'available',
            config: parsed.config,
          }
        : { status: parsed.status }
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
  overrides: Partial<NewTabEnvironment> = {},
) {
  const environmentId = ++environmentSequence
  let itemSequence = 0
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
    createId: () => `dock-${environmentId}-${++itemSequence}`,
    hasWebDavOriginPermission: async () => true,
    requestDockOriginPermission: async () => true,
    requestWebDavOriginPermission: async () => false,
    readLocalConfigSnapshot: () => hub.readLocalConfigSnapshot(),
    readWebDavConfig: async () => {
      throw new Error('Unexpected WebDAV read')
    },
    writeWebDavConfig: async () => {
      throw new Error('Unexpected WebDAV write')
    },
    fetchDockPageTitle: async () => 'Fetched page title',
    fetchDockSiteIcon: async () => {
      throw new Error('Unexpected Dock site icon fetch')
    },
    prepareDockIconUpload: async () => {
      throw new Error('Unexpected Dock icon upload')
    },
    updateLocalConfig: update => hub.updateLocalConfig(update),
    watchLocalConfig: listener => hub.watchLocalConfig(listener),
    withWebDavSyncLock: operation => operation(),
    applyTheme: (theme) => {
      appliedThemes.push(theme)
    },
    navigateTo: (url) => {
      navigations.push(url)
    },
    ...overrides,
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
