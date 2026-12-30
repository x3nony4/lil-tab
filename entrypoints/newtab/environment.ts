import type {
  LocalConfig,
  LocalConfigSnapshotResult,
  Theme,
} from './config'
import type { DockItemIcon } from './dock-icon'
import type { NewTabMessageKey } from './messages'

import type {
  WebDavConnectionInput,
} from './portable-config'
import type {
  WebDavReadOptions,
  WebDavReadResult,
  WebDavWriteRequest,
  WebDavWriteResult,
} from './webdav-client'

import { browser } from 'wxt/browser'
import { parseLocalConfig } from './config'
import {
  DOCK_ICON_SOURCE_MAX_BYTES,
  DockIconProcessingError,
  prepareDockItemIcon,
} from './dock-icon'
import {
  fetchDockPageTitle as fetchPageTitle,
  fetchDockSiteIcon as fetchSiteIcon,
  getDockOriginPermissionPattern,
} from './dock-network'
import { getWebDavOriginPermissionPattern } from './portable-config'
import { createWebDavClient } from './webdav-client'

export type { Theme } from './config'
export type { NewTabMessageKey } from './messages'

export type LocalConfigUpdateResult
  = | { status: 'blocked', reason: 'invalid' | 'unsupported' }
    | { status: 'unavailable', operation: 'read' | 'write' }
    | { status: 'unchanged', config: LocalConfig }
    | { status: 'written', config: LocalConfig }

export type LocalConfigUpdater = (current: unknown) => LocalConfigUpdateResult

export interface NewTabEnvironment {
  now: () => Date
  setInterval: (callback: () => void, delay: number) => () => void
  getLocale: () => string
  getMessage: (key: NewTabMessageKey) => string
  getSystemTheme: () => Theme
  createId: () => string
  hasWebDavOriginPermission: (directoryUrl: string) => Promise<boolean>
  requestDockOriginPermission: (url: string) => Promise<boolean>
  requestWebDavOriginPermission: (directoryUrl: string) => Promise<boolean>
  readLocalConfigSnapshot: () => Promise<LocalConfigSnapshotResult>
  readWebDavConfig: (
    connection: WebDavConnectionInput,
    options?: WebDavReadOptions,
  ) => Promise<WebDavReadResult>
  writeWebDavConfig: (request: WebDavWriteRequest) => Promise<WebDavWriteResult>
  fetchDockPageTitle: (url: string) => Promise<string>
  fetchDockSiteIcon: (url: string) => Promise<DockItemIcon>
  prepareDockIconUpload: (file: File) => Promise<DockItemIcon>
  updateLocalConfig: (update: LocalConfigUpdater) => Promise<LocalConfigUpdateResult>
  watchLocalConfig: (listener: (current: unknown) => void) => () => void
  withWebDavSyncLock: <Result>(operation: () => Promise<Result>) => Promise<Result>
  applyTheme: (theme: Theme) => void
  navigateTo: (url: string) => void
}

const LOCAL_CONFIG_KEY = 'lil-tab:local-config'
const LOCAL_CONFIG_LOCK = 'lil-tab:local-config'
const WEBDAV_SYNC_LOCK = 'lil-tab:webdav-sync'

export function createBrowserEnvironment(): NewTabEnvironment {
  const webDavClient = createWebDavClient()
  let syncLockTail = Promise.resolve()

  function runFallbackSyncLock<Result>(
    operation: () => Promise<Result>,
  ): Promise<Result> {
    const result = syncLockTail.then(operation)
    syncLockTail = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  async function requestOriginPermission(pattern: string | undefined): Promise<boolean> {
    if (!pattern) {
      return false
    }
    try {
      return await browser.permissions.request({
        origins: [pattern],
      })
    }
    catch {
      return false
    }
  }
  async function containsOriginPermission(pattern: string | undefined): Promise<boolean> {
    if (!pattern) {
      return false
    }
    try {
      return await browser.permissions.contains({
        origins: [pattern],
      })
    }
    catch {
      return false
    }
  }

  return {
    now: () => new Date(),
    setInterval: (callback, delay) => {
      const timer = window.setInterval(callback, delay)
      return () => window.clearInterval(timer)
    },
    getLocale: () => browser.i18n.getUILanguage(),
    getMessage: key => browser.i18n.getMessage(key),
    getSystemTheme: () => window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light',
    createId: () => crypto.randomUUID(),
    hasWebDavOriginPermission: directoryUrl => containsOriginPermission(
      getWebDavOriginPermissionPattern(directoryUrl),
    ),
    requestDockOriginPermission: url => requestOriginPermission(
      getDockOriginPermissionPattern(url),
    ),
    requestWebDavOriginPermission: directoryUrl => requestOriginPermission(
      getWebDavOriginPermissionPattern(directoryUrl),
    ),
    readLocalConfigSnapshot: async (): Promise<LocalConfigSnapshotResult> => {
      try {
        const stored = await browser.storage.local.get(LOCAL_CONFIG_KEY)
        const parsed = parseLocalConfig(stored[LOCAL_CONFIG_KEY])
        if (parsed.status === 'valid') {
          return {
            status: 'available',
            config: parsed.config,
          }
        }
        return { status: parsed.status }
      }
      catch {
        return { status: 'unavailable' }
      }
    },
    readWebDavConfig: (connection, options) => webDavClient.readConfig(connection, options),
    writeWebDavConfig: request => webDavClient.writeConfig(request),
    fetchDockPageTitle: url => fetchPageTitle(url),
    fetchDockSiteIcon: url => fetchSiteIcon(url),
    prepareDockIconUpload: async (file) => {
      if (file.size > DOCK_ICON_SOURCE_MAX_BYTES) {
        throw new DockIconProcessingError('source-too-large')
      }
      const bytes = new Uint8Array(await file.arrayBuffer())
      return prepareDockItemIcon(bytes, 'upload')
    },
    updateLocalConfig: async (update) => {
      const operation = async (): Promise<LocalConfigUpdateResult> => {
        let stored: Record<string, unknown>

        try {
          stored = await browser.storage.local.get(LOCAL_CONFIG_KEY)
        }
        catch {
          return {
            status: 'unavailable',
            operation: 'read',
          }
        }

        const result = update(stored[LOCAL_CONFIG_KEY])
        if (result.status !== 'written') {
          return result
        }

        try {
          await browser.storage.local.set({ [LOCAL_CONFIG_KEY]: result.config })
        }
        catch {
          return {
            status: 'unavailable',
            operation: 'write',
          }
        }

        return result
      }

      if (navigator.locks) {
        return navigator.locks.request(LOCAL_CONFIG_LOCK, operation)
      }

      return operation()
    },
    watchLocalConfig: (listener) => {
      const handleChange: Parameters<typeof browser.storage.onChanged.addListener>[0] = (changes, areaName) => {
        if (areaName !== 'local') {
          return
        }

        const change = changes[LOCAL_CONFIG_KEY]
        if (change) {
          listener(change.newValue)
        }
      }

      browser.storage.onChanged.addListener(handleChange)
      return () => browser.storage.onChanged.removeListener(handleChange)
    },
    withWebDavSyncLock: async (operation) => {
      if (navigator.locks) {
        return navigator.locks.request(
          WEBDAV_SYNC_LOCK,
          { mode: 'exclusive' },
          () => operation(),
        )
      }
      return runFallbackSyncLock(operation)
    },
    applyTheme: (theme) => {
      document.documentElement.dataset.theme = theme
      document.documentElement.style.colorScheme = theme
    },
    navigateTo: (url) => {
      window.location.assign(url)
    },
  }
}
