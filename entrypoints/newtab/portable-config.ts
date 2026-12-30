import type { DockItem } from './dock'
import type { DockItemIcon } from './dock-icon'
import type {
  CustomSearchEngine,
  SearchEngineId,
} from './search-engines'

import { parseStoredDockItems } from './dock'
import { getOriginPermissionPattern, hasWildcardHostname } from './origin-permissions'
import {
  isSearchEngineId,
  parseCustomSearchEngines,
} from './search-engines'
import { hasOnlyKeys, isRecord } from './validation'
import { parseStrongWebDavEtag } from './webdav-etag'

export const PORTABLE_CONFIG_FORMAT = 'lil-tab-portable-config'
export const PORTABLE_CONFIG_SCHEMA_VERSION = 1 as const
export const WEBDAV_CONFIG_FILENAME = 'lil-tab.json'
export const WEBDAV_DIRECTORY_URL_MAX_LENGTH = 2048
export const WEBDAV_USERNAME_MAX_LENGTH = 256
export const WEBDAV_PASSWORD_MAX_LENGTH = 1024

export interface WebDavConnectionInput {
  directoryUrl: string
  username: string
  password: string
}

export interface LocalSyncConnection extends WebDavConnectionInput {
  enabled: boolean
}

export interface LocalSyncBaseline {
  autoCheckAttemptedAt?: string
  etag: string
  checkedAt: string
  dirty: boolean
}

export interface LocalSyncConfig {
  connection: LocalSyncConnection
  baseline: LocalSyncBaseline
}

export interface PortableConfig {
  format: typeof PORTABLE_CONFIG_FORMAT
  schemaVersion: typeof PORTABLE_CONFIG_SCHEMA_VERSION
  search: {
    defaultEngine: SearchEngineId
    customEngines: CustomSearchEngine[]
  }
  dock: {
    items: DockItem[]
  }
}

export interface PortableConfigSource {
  defaultEngine: SearchEngineId
  customEngines: readonly CustomSearchEngine[]
  dockItems: readonly DockItem[]
}

export type WebDavDirectoryUrlValidationResult
  = | { valid: true, value: string }
    | { valid: false, error: 'required' | 'invalid' }

export type WebDavConnectionValidationError
  = | 'directory-url-required'
    | 'directory-url-invalid'
    | 'username-required'
    | 'username-invalid'
    | 'password-required'
    | 'password-invalid'

export type WebDavConnectionValidationResult
  = | { valid: true, value: WebDavConnectionInput }
    | { valid: false, error: WebDavConnectionValidationError }

export type PortableConfigParseResult
  = | { status: 'valid', config: PortableConfig }
    | { status: 'invalid-document' | 'unsupported-format' | 'unsupported-version' }

export type PortableConfigJsonParseResult
  = | PortableConfigParseResult
    | { status: 'invalid-json' }

export type WebDavConnectionSaveResult = 'conflict' | 'failed' | 'saved'

export interface LocalSyncBaselineOptions {
  autoCheckAttemptedAt?: string
  checkedAt: string
  dirty: boolean
  etag: string
}

export function createLocalSyncBaseline(
  options: LocalSyncBaselineOptions,
): LocalSyncBaseline {
  return {
    etag: options.etag,
    checkedAt: options.checkedAt,
    dirty: options.dirty,
    ...(options.autoCheckAttemptedAt === undefined
      ? {}
      : { autoCheckAttemptedAt: options.autoCheckAttemptedAt }),
  }
}

export function validateWebDavDirectoryUrl(
  rawValue: string,
): WebDavDirectoryUrlValidationResult {
  const value = rawValue.trim()
  if (!value) {
    return { valid: false, error: 'required' }
  }
  if (
    value.length > WEBDAV_DIRECTORY_URL_MAX_LENGTH
    || value.includes('\\')
    || value.includes('?')
    || value.includes('#')
    || hasUserInfoDelimiter(value)
    || containsControlCharacter(value)
    || !/^https:\/\//i.test(value)
  ) {
    return { valid: false, error: 'invalid' }
  }

  let parsed: URL
  try {
    parsed = new URL(value)
  }
  catch {
    return { valid: false, error: 'invalid' }
  }

  if (
    parsed.protocol !== 'https:'
    || !parsed.hostname
    || parsed.username
    || parsed.password
    || parsed.search
    || parsed.hash
    || hasWildcardHostname(parsed.hostname)
  ) {
    return { valid: false, error: 'invalid' }
  }

  const pathname = parsed.pathname.endsWith('/')
    ? parsed.pathname
    : `${parsed.pathname}/`
  const normalized = new URL(parsed.href)
  normalized.pathname = pathname
  if (normalized.href.length > WEBDAV_DIRECTORY_URL_MAX_LENGTH) {
    return { valid: false, error: 'invalid' }
  }

  return { valid: true, value: normalized.href }
}

export function getWebDavConfigFileUrl(directoryUrl: string): string | undefined {
  const result = validateWebDavDirectoryUrl(directoryUrl)
  return result.valid
    ? new URL(WEBDAV_CONFIG_FILENAME, result.value).href
    : undefined
}

export function getWebDavOriginPermissionPattern(directoryUrl: string): string | undefined {
  const result = validateWebDavDirectoryUrl(directoryUrl)
  return result.valid
    ? getOriginPermissionPattern(new URL(result.value))
    : undefined
}

export function validateWebDavConnectionInput(
  input: WebDavConnectionInput,
): WebDavConnectionValidationResult {
  const directory = validateWebDavDirectoryUrl(input.directoryUrl)
  if (!directory.valid) {
    return {
      valid: false,
      error: directory.error === 'required'
        ? 'directory-url-required'
        : 'directory-url-invalid',
    }
  }

  if (!input.username.trim()) {
    return { valid: false, error: 'username-required' }
  }
  if (
    input.username.length > WEBDAV_USERNAME_MAX_LENGTH
    || input.username.includes(':')
    || containsControlCharacter(input.username)
  ) {
    return { valid: false, error: 'username-invalid' }
  }

  if (!input.password) {
    return { valid: false, error: 'password-required' }
  }
  if (
    input.password.length > WEBDAV_PASSWORD_MAX_LENGTH
    || containsControlCharacter(input.password)
  ) {
    return { valid: false, error: 'password-invalid' }
  }

  return {
    valid: true,
    value: {
      directoryUrl: directory.value,
      username: input.username,
      password: input.password,
    },
  }
}

export function parseLocalSyncConfig(value: unknown): LocalSyncConfig | undefined {
  if (
    !isRecord(value)
    || !hasOnlyKeys(value, ['connection', 'baseline'])
    || !isRecord(value.connection)
    || !hasOnlyKeys(value.connection, [
      'directoryUrl',
      'username',
      'password',
      'enabled',
    ])
    || !isRecord(value.baseline)
    || !hasOnlyKeys(value.baseline, [
      'etag',
      'checkedAt',
      'dirty',
      'autoCheckAttemptedAt',
    ])
  ) {
    return undefined
  }

  const connection = value.connection
  const baseline = value.baseline
  const autoCheckAttemptedAt = baseline.autoCheckAttemptedAt
  const dirty = baseline.dirty
  if (
    typeof connection.directoryUrl !== 'string'
    || typeof connection.username !== 'string'
    || typeof connection.password !== 'string'
    || typeof connection.enabled !== 'boolean'
    || typeof baseline.etag !== 'string'
    || typeof baseline.checkedAt !== 'string'
    || (
      Object.hasOwn(baseline, 'autoCheckAttemptedAt')
      && typeof autoCheckAttemptedAt !== 'string'
    )
    || (
      Object.hasOwn(baseline, 'dirty')
      && typeof dirty !== 'boolean'
    )
  ) {
    return undefined
  }

  const validated = validateWebDavConnectionInput({
    directoryUrl: connection.directoryUrl,
    username: connection.username,
    password: connection.password,
  })
  if (
    !validated.valid
    || validated.value.directoryUrl !== connection.directoryUrl
    || !parseStrongWebDavEtag(baseline.etag).valid
    || !isCanonicalTimestamp(baseline.checkedAt)
    || (
      typeof autoCheckAttemptedAt === 'string'
      && !isCanonicalTimestamp(autoCheckAttemptedAt)
    )
  ) {
    return undefined
  }

  return {
    connection: {
      ...validated.value,
      enabled: connection.enabled,
    },
    baseline: createLocalSyncBaseline({
      etag: baseline.etag,
      checkedAt: baseline.checkedAt,
      dirty: dirty === true,
      ...(typeof autoCheckAttemptedAt === 'string'
        ? { autoCheckAttemptedAt }
        : {}),
    }),
  }
}

export function createPortableConfig(source: PortableConfigSource): PortableConfig {
  return {
    format: PORTABLE_CONFIG_FORMAT,
    schemaVersion: PORTABLE_CONFIG_SCHEMA_VERSION,
    search: {
      defaultEngine: source.defaultEngine,
      customEngines: source.customEngines.map(engine => ({
        id: engine.id,
        name: engine.name,
        searchTemplate: engine.searchTemplate,
      })),
    },
    dock: {
      items: source.dockItems.map(cloneDockItem),
    },
  }
}

export function serializePortableConfig(config: PortableConfig): string {
  return JSON.stringify(config, null, 2)
}

export function arePortableConfigsEqual(
  left: PortableConfig,
  right: PortableConfig,
): boolean {
  if (
    left.format !== right.format
    || left.schemaVersion !== right.schemaVersion
    || left.search.defaultEngine !== right.search.defaultEngine
    || left.search.customEngines.length !== right.search.customEngines.length
    || left.dock.items.length !== right.dock.items.length
  ) {
    return false
  }

  for (let index = 0; index < left.search.customEngines.length; index += 1) {
    const leftEngine = left.search.customEngines[index]
    const rightEngine = right.search.customEngines[index]
    if (
      !leftEngine
      || !rightEngine
      || leftEngine.id !== rightEngine.id
      || leftEngine.name !== rightEngine.name
      || leftEngine.searchTemplate !== rightEngine.searchTemplate
    ) {
      return false
    }
  }

  for (let index = 0; index < left.dock.items.length; index += 1) {
    const leftItem = left.dock.items[index]
    const rightItem = right.dock.items[index]
    if (
      !leftItem
      || !rightItem
      || leftItem.id !== rightItem.id
      || leftItem.name !== rightItem.name
      || leftItem.url !== rightItem.url
      || Boolean(leftItem.icon) !== Boolean(rightItem.icon)
    ) {
      return false
    }
    if (
      leftItem.icon
      && rightItem.icon
      && (
        leftItem.icon.source !== rightItem.icon.source
        || leftItem.icon.mediaType !== rightItem.icon.mediaType
        || leftItem.icon.data !== rightItem.icon.data
      )
    ) {
      return false
    }
  }

  return true
}

export function parsePortableConfigJson(raw: string): PortableConfigJsonParseResult {
  let value: unknown
  try {
    value = JSON.parse(raw)
  }
  catch {
    return { status: 'invalid-json' }
  }

  return parsePortableConfig(value)
}

export function parsePortableConfig(value: unknown): PortableConfigParseResult {
  if (!isRecord(value)) {
    return { status: 'invalid-document' }
  }
  if (typeof value.format === 'string' && value.format !== PORTABLE_CONFIG_FORMAT) {
    return { status: 'unsupported-format' }
  }
  if (value.format !== PORTABLE_CONFIG_FORMAT) {
    return { status: 'invalid-document' }
  }
  if (
    typeof value.schemaVersion === 'number'
    && Number.isInteger(value.schemaVersion)
    && value.schemaVersion !== PORTABLE_CONFIG_SCHEMA_VERSION
  ) {
    return { status: 'unsupported-version' }
  }
  if (
    value.schemaVersion !== PORTABLE_CONFIG_SCHEMA_VERSION
    || !hasOnlyKeys(value, [
      'format',
      'schemaVersion',
      'search',
      'dock',
    ])
    || !isRecord(value.search)
    || !hasOnlyKeys(value.search, ['defaultEngine', 'customEngines'])
    || !Array.isArray(value.search.customEngines)
    || !isRecord(value.dock)
    || !hasOnlyKeys(value.dock, ['items'])
  ) {
    return { status: 'invalid-document' }
  }

  const customEngines = parseCustomSearchEngines(value.search.customEngines)
  const dockItems = parseStoredDockItems(value.dock.items)
  if (
    !customEngines
    || !isSearchEngineId(value.search.defaultEngine, customEngines)
    || !dockItems
  ) {
    return { status: 'invalid-document' }
  }

  return {
    status: 'valid',
    config: {
      format: PORTABLE_CONFIG_FORMAT,
      schemaVersion: PORTABLE_CONFIG_SCHEMA_VERSION,
      search: {
        defaultEngine: value.search.defaultEngine,
        customEngines,
      },
      dock: {
        items: dockItems,
      },
    },
  }
}

function cloneDockItem(item: DockItem): DockItem {
  return {
    id: item.id,
    name: item.name,
    url: item.url,
    ...(item.icon
      ? {
          icon: cloneDockItemIcon(item.icon),
        }
      : {}),
  }
}

function cloneDockItemIcon(icon: DockItemIcon): DockItemIcon {
  return {
    source: icon.source,
    mediaType: icon.mediaType,
    data: icon.data,
  }
}

function isCanonicalTimestamp(value: string): boolean {
  const timestamp = new Date(value)
  return !Number.isNaN(timestamp.getTime())
    && timestamp.toISOString() === value
}

function containsControlCharacter(value: string): boolean {
  return Array.from(value).some((character) => {
    const codePoint = character.codePointAt(0) ?? 0
    return codePoint <= 0x1F || codePoint === 0x7F
  })
}

function hasUserInfoDelimiter(value: string): boolean {
  const withoutScheme = value.slice('https://'.length)
  const pathStart = withoutScheme.indexOf('/')
  const authority = pathStart === -1
    ? withoutScheme
    : withoutScheme.slice(0, pathStart)
  return authority.includes('@')
}
