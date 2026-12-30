import type { DockItem } from './dock'
import type { SearchEngineId } from './search-engines'

import { DOCK_ITEM_LIMIT, isStoredDockItem } from './dock'
import {
  DEFAULT_SEARCH_ENGINE_ID,
  isSearchEngineId,
} from './search-engines'
import { hasOnlyKeys, isRecord } from './validation'

export const LOCAL_CONFIG_SCHEMA_VERSION = 2 as const

export type Theme = 'dark' | 'light'

export interface LocalConfig {
  schemaVersion: typeof LOCAL_CONFIG_SCHEMA_VERSION
  appearance: {
    theme: Theme
  }
  search: {
    defaultEngine: SearchEngineId
  }
  browser: {
    dockEnabled: boolean
  }
  dock: {
    items: DockItem[]
  }
}

export type LocalConfigParseResult
  = | { status: 'invalid' | 'missing' | 'unsupported' }
    | { status: 'valid', config: LocalConfig, migrated: boolean }

export function createDefaultLocalConfig(theme: Theme): LocalConfig {
  return {
    schemaVersion: LOCAL_CONFIG_SCHEMA_VERSION,
    appearance: {
      theme,
    },
    search: {
      defaultEngine: DEFAULT_SEARCH_ENGINE_ID,
    },
    browser: {
      dockEnabled: false,
    },
    dock: {
      items: [],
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

  if (raw.schemaVersion === 1) {
    const legacy = parseLegacyConfig(raw)
    if (!legacy) {
      return { status: 'invalid' }
    }

    return {
      status: 'valid',
      config: {
        ...legacy,
        schemaVersion: LOCAL_CONFIG_SCHEMA_VERSION,
        browser: {
          dockEnabled: false,
        },
        dock: {
          items: [],
        },
      },
      migrated: true,
    }
  }

  if (raw.schemaVersion !== LOCAL_CONFIG_SCHEMA_VERSION) {
    return {
      status: typeof raw.schemaVersion === 'number' && Number.isInteger(raw.schemaVersion)
        ? 'unsupported'
        : 'invalid',
    }
  }

  const browser = raw.browser
  const dock = raw.dock
  const base = parseAppearanceAndSearch(raw)
  if (
    !hasOnlyKeys(raw, [
      'schemaVersion',
      'appearance',
      'search',
      'browser',
      'dock',
    ])
    || !base
    || !isRecord(browser)
    || typeof browser.dockEnabled !== 'boolean'
    || !hasOnlyKeys(browser, ['dockEnabled'])
    || !isRecord(dock)
    || !Array.isArray(dock.items)
    || dock.items.length > DOCK_ITEM_LIMIT
    || !dock.items.every(isStoredDockItem)
    || new Set(dock.items.map(item => item.id)).size !== dock.items.length
    || !hasOnlyKeys(dock, ['items'])
  ) {
    return { status: 'invalid' }
  }

  return {
    status: 'valid',
    config: {
      schemaVersion: LOCAL_CONFIG_SCHEMA_VERSION,
      ...base,
      browser: {
        dockEnabled: browser.dockEnabled,
      },
      dock: {
        items: dock.items,
      },
    },
    migrated: false,
  }
}

function parseLegacyConfig(raw: Record<string, unknown>): Pick<LocalConfig, 'appearance' | 'search'> | undefined {
  if (!hasOnlyKeys(raw, ['schemaVersion', 'appearance', 'search'])) {
    return undefined
  }

  return parseAppearanceAndSearch(raw)
}

function parseAppearanceAndSearch(
  raw: Record<string, unknown>,
): Pick<LocalConfig, 'appearance' | 'search'> | undefined {
  const appearance = raw.appearance
  const search = raw.search
  if (
    !isRecord(appearance)
    || !isTheme(appearance.theme)
    || !hasOnlyKeys(appearance, ['theme'])
    || !isRecord(search)
    || !isSearchEngineId(search.defaultEngine)
    || !hasOnlyKeys(search, ['defaultEngine'])
  ) {
    return undefined
  }

  return {
    appearance: {
      theme: appearance.theme,
    },
    search: {
      defaultEngine: search.defaultEngine,
    },
  }
}

function isTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark'
}
