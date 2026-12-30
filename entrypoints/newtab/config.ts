import type { DockItem } from './dock'
import type { LocalSyncConfig } from './portable-config'
import type {
  CustomSearchEngine,
  SearchEngineId,
} from './search-engines'

import { parseStoredDockItems } from './dock'
import { parseLocalSyncConfig } from './portable-config'
import {
  DEFAULT_SEARCH_ENGINE_ID,
  isBuiltInSearchEngineId,
  isSearchEngineId,
  parseCustomSearchEngines,
} from './search-engines'
import { hasOnlyKeys, isRecord } from './validation'

export const LOCAL_CONFIG_SCHEMA_VERSION = 2 as const
const LEGACY_LOCAL_CONFIG_SCHEMA_VERSION = 1 as const

export type Theme = 'dark' | 'light'

export interface LocalConfig {
  schemaVersion: typeof LOCAL_CONFIG_SCHEMA_VERSION
  appearance: {
    theme: Theme
  }
  search: {
    defaultEngine: SearchEngineId
    customEngines: CustomSearchEngine[]
  }
  browser: {
    dockEnabled: boolean
  }
  dock: {
    items: DockItem[]
  }
  sync?: LocalSyncConfig
}

export type LocalConfigParseResult
  = | { status: 'invalid' | 'missing' | 'unsupported' }
    | { status: 'valid', config: LocalConfig, migrated: boolean }

export type LocalConfigSnapshotResult
  = | { status: 'available', config: LocalConfig }
    | { status: 'invalid' | 'missing' | 'unavailable' | 'unsupported' }

interface ConfigEnvelope {
  theme: Theme
  search: Record<string, unknown>
}

export function createDefaultLocalConfig(theme: Theme): LocalConfig {
  return createLocalConfig(
    theme,
    DEFAULT_SEARCH_ENGINE_ID,
    [],
    false,
    [],
  )
}

export function parseLocalConfig(raw: unknown): LocalConfigParseResult {
  if (raw === undefined) {
    return { status: 'missing' }
  }

  if (!isRecord(raw) || !('schemaVersion' in raw)) {
    return { status: 'invalid' }
  }

  if (raw.schemaVersion === LEGACY_LOCAL_CONFIG_SCHEMA_VERSION) {
    return parseLegacyLocalConfig(raw)
  }

  if (raw.schemaVersion !== LOCAL_CONFIG_SCHEMA_VERSION) {
    return {
      status: typeof raw.schemaVersion === 'number' && Number.isInteger(raw.schemaVersion)
        ? 'unsupported'
        : 'invalid',
    }
  }

  const envelope = parseConfigEnvelope(raw, [
    'schemaVersion',
    'appearance',
    'search',
    'browser',
    'dock',
    'sync',
  ])
  if (
    !envelope
    || !hasOnlyKeys(envelope.search, ['defaultEngine', 'customEngines'])
    || !Array.isArray(envelope.search.customEngines)
  ) {
    return { status: 'invalid' }
  }

  const customEngines = parseCustomSearchEngines(envelope.search.customEngines)
  if (
    !customEngines
    || !isSearchEngineId(envelope.search.defaultEngine, customEngines)
  ) {
    return { status: 'invalid' }
  }

  const browser = raw.browser
  const dock = raw.dock
  if (
    !isRecord(browser)
    || !hasOnlyKeys(browser, ['dockEnabled'])
    || typeof browser.dockEnabled !== 'boolean'
    || !isRecord(dock)
    || !hasOnlyKeys(dock, ['items'])
  ) {
    return { status: 'invalid' }
  }
  const dockItems = parseStoredDockItems(dock.items)
  if (!dockItems) {
    return { status: 'invalid' }
  }

  let sync: LocalSyncConfig | undefined
  if (Object.hasOwn(raw, 'sync')) {
    sync = parseLocalSyncConfig(raw.sync)
    if (!sync) {
      return { status: 'invalid' }
    }
  }

  return {
    status: 'valid',
    migrated: false,
    config: createLocalConfig(
      envelope.theme,
      envelope.search.defaultEngine,
      customEngines,
      browser.dockEnabled,
      dockItems,
      sync,
    ),
  }
}

function parseLegacyLocalConfig(raw: Record<string, unknown>): LocalConfigParseResult {
  const envelope = parseConfigEnvelope(raw, [
    'schemaVersion',
    'appearance',
    'search',
  ])
  if (
    !envelope
    || !hasOnlyKeys(envelope.search, ['defaultEngine'])
    || !isBuiltInSearchEngineId(envelope.search.defaultEngine)
  ) {
    return { status: 'invalid' }
  }

  return {
    status: 'valid',
    migrated: true,
    config: createLocalConfig(
      envelope.theme,
      envelope.search.defaultEngine,
      [],
      false,
      [],
    ),
  }
}

function parseConfigEnvelope(
  raw: Record<string, unknown>,
  allowedKeys: readonly string[],
): ConfigEnvelope | undefined {
  const appearance = raw.appearance
  const search = raw.search
  if (
    !hasOnlyKeys(raw, allowedKeys)
    || !isRecord(appearance)
    || !hasOnlyKeys(appearance, ['theme'])
    || !isTheme(appearance.theme)
    || !isRecord(search)
  ) {
    return undefined
  }

  return {
    theme: appearance.theme,
    search,
  }
}

function createLocalConfig(
  theme: Theme,
  defaultEngine: SearchEngineId,
  customEngines: CustomSearchEngine[],
  dockEnabled: boolean,
  dockItems: DockItem[],
  sync?: LocalSyncConfig,
): LocalConfig {
  const config: LocalConfig = {
    schemaVersion: LOCAL_CONFIG_SCHEMA_VERSION,
    appearance: {
      theme,
    },
    search: {
      defaultEngine,
      customEngines,
    },
    browser: {
      dockEnabled,
    },
    dock: {
      items: dockItems,
    },
  }
  if (sync) {
    config.sync = sync
  }
  return config
}

function isTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark'
}
