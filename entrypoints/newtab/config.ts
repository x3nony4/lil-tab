import type { SearchEngineId } from './search-engines'

import {
  DEFAULT_SEARCH_ENGINE_ID,
  isSearchEngineId,
} from './search-engines'

export const LOCAL_CONFIG_SCHEMA_VERSION = 1 as const

export type Theme = 'dark' | 'light'

export interface LocalConfig {
  schemaVersion: typeof LOCAL_CONFIG_SCHEMA_VERSION
  appearance: {
    theme: Theme
  }
  search: {
    defaultEngine: SearchEngineId
  }
}

export type LocalConfigParseResult
  = | { status: 'invalid' | 'missing' | 'unsupported' }
    | { status: 'valid', config: LocalConfig }

export function createDefaultLocalConfig(theme: Theme): LocalConfig {
  return {
    schemaVersion: LOCAL_CONFIG_SCHEMA_VERSION,
    appearance: {
      theme,
    },
    search: {
      defaultEngine: DEFAULT_SEARCH_ENGINE_ID,
    },
  }
}

export function parseLocalConfig(raw: unknown): LocalConfigParseResult {
  if (raw === undefined) {
    return { status: 'missing' }
  }

  if (!isRecord(raw)) {
    return { status: 'invalid' }
  }

  if (!('schemaVersion' in raw)) {
    return { status: 'invalid' }
  }

  if (raw.schemaVersion !== LOCAL_CONFIG_SCHEMA_VERSION) {
    return {
      status: typeof raw.schemaVersion === 'number' && Number.isInteger(raw.schemaVersion)
        ? 'unsupported'
        : 'invalid',
    }
  }

  const appearance = raw.appearance
  const search = raw.search
  if (
    !hasOnlyKeys(raw, ['schemaVersion', 'appearance', 'search'])
    || !isRecord(appearance)
    || !isTheme(appearance.theme)
    || !hasOnlyKeys(appearance, ['theme'])
    || !isRecord(search)
    || !isSearchEngineId(search.defaultEngine)
    || !hasOnlyKeys(search, ['defaultEngine'])
  ) {
    return { status: 'invalid' }
  }

  return {
    status: 'valid',
    config: {
      schemaVersion: LOCAL_CONFIG_SCHEMA_VERSION,
      appearance: {
        theme: appearance.theme,
      },
      search: {
        defaultEngine: search.defaultEngine,
      },
    },
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark'
}

function hasOnlyKeys(record: Record<string, unknown>, allowedKeys: readonly string[]): boolean {
  return Object.keys(record).every(key => allowedKeys.includes(key))
}
