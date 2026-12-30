import type {
  CustomSearchEngine,
  CustomSearchEngineId,
  SearchEngineId,
} from './search-engines'

import {
  DEFAULT_SEARCH_ENGINE_ID,
  isBuiltInSearchEngineId,
  isCustomSearchEngineId,
  isSearchEngineId,
  validateCustomSearchEngineDraft,
} from './search-engines'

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
}

export type LocalConfigParseResult
  = | { status: 'invalid' | 'missing' | 'unsupported' }
    | { status: 'valid', config: LocalConfig, needsWrite: boolean }

interface ConfigEnvelope {
  theme: Theme
  search: Record<string, unknown>
}

export function createDefaultLocalConfig(theme: Theme): LocalConfig {
  return createLocalConfig(theme, DEFAULT_SEARCH_ENGINE_ID, [])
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

  const envelope = parseConfigEnvelope(raw)
  if (
    !envelope
    || !hasOnlyKeys(envelope.search, ['defaultEngine', 'customEngines'])
    || !Array.isArray(envelope.search.customEngines)
  ) {
    return { status: 'invalid' }
  }

  const customEngines = parseCustomSearchEngines(envelope.search.customEngines)
  if (!customEngines || !isSearchEngineId(envelope.search.defaultEngine, customEngines)) {
    return { status: 'invalid' }
  }

  return {
    status: 'valid',
    needsWrite: false,
    config: createLocalConfig(
      envelope.theme,
      envelope.search.defaultEngine,
      customEngines,
    ),
  }
}

function parseLegacyLocalConfig(raw: Record<string, unknown>): LocalConfigParseResult {
  const envelope = parseConfigEnvelope(raw)
  if (
    !envelope
    || !hasOnlyKeys(envelope.search, ['defaultEngine'])
    || !isBuiltInSearchEngineId(envelope.search.defaultEngine)
  ) {
    return { status: 'invalid' }
  }

  return {
    status: 'valid',
    needsWrite: true,
    config: createLocalConfig(envelope.theme, envelope.search.defaultEngine, []),
  }
}

function parseConfigEnvelope(raw: Record<string, unknown>): ConfigEnvelope | undefined {
  const appearance = raw.appearance
  const search = raw.search
  if (
    !hasOnlyKeys(raw, ['schemaVersion', 'appearance', 'search'])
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

function parseCustomSearchEngines(raw: unknown[]): CustomSearchEngine[] | undefined {
  const customEngines: CustomSearchEngine[] = []
  const seenIds = new Set<CustomSearchEngineId>()

  for (const value of raw) {
    if (
      !isRecord(value)
      || !hasOnlyKeys(value, ['id', 'name', 'searchTemplate'])
      || !isCustomSearchEngineId(value.id)
      || seenIds.has(value.id)
      || typeof value.name !== 'string'
      || typeof value.searchTemplate !== 'string'
      || value.name !== value.name.trim()
      || value.searchTemplate !== value.searchTemplate.trim()
      || validateCustomSearchEngineDraft({
        name: value.name,
        searchTemplate: value.searchTemplate,
      }).length > 0
    ) {
      return undefined
    }

    seenIds.add(value.id)
    customEngines.push({
      id: value.id,
      name: value.name,
      searchTemplate: value.searchTemplate,
    })
  }

  return customEngines
}

function createLocalConfig(
  theme: Theme,
  defaultEngine: SearchEngineId,
  customEngines: CustomSearchEngine[],
): LocalConfig {
  return {
    schemaVersion: LOCAL_CONFIG_SCHEMA_VERSION,
    appearance: {
      theme,
    },
    search: {
      defaultEngine,
      customEngines,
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
