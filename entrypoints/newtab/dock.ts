import type { DockItemIcon } from './dock-icon'

import { isStoredDockItemIcon } from './dock-icon'
import { hasWildcardHostname } from './origin-permissions'
import { hasOnlyKeys, isRecord } from './validation'

export const DOCK_ITEM_NAME_MAX_LENGTH = 60
export const DOCK_ITEM_URL_MAX_LENGTH = 2048
export const DOCK_ITEM_LIMIT = 64

const DOCK_ITEM_ID_PATTERN = /^\w[\w-]{0,63}$/
const DEFAULT_DOCK_COLORS = [
  '#b45309',
  '#047857',
  '#0e7490',
  '#1d4ed8',
  '#6d28d9',
  '#be123c',
  '#c2410c',
  '#4d7c0f',
] as const

export interface DockItem {
  id: string
  name: string
  url: string
  icon?: DockItemIcon
}

export interface DockItemInput {
  name: string
  url: string
  icon?: DockItemIcon
}

export interface DockMessages {
  label: string
  empty: string
  add: string
  edit: string
  delete: string
  moveEarlier: string
  moveLater: string
  drag: string
  limitReached: string
}

export type DockItemValidationError
  = | 'icon-invalid'
    | 'name-too-long'
    | 'url-invalid'
    | 'url-required'
    | 'url-too-long'

export type DockItemUrlValidationError
  = | 'url-invalid'
    | 'url-required'
    | 'url-too-long'

export type DockItemUrlValidationResult
  = | { valid: true, value: string }
    | { valid: false, error: DockItemUrlValidationError }

export type DockItemValidationResult
  = | { valid: true, value: DockItemInput }
    | { valid: false, error: DockItemValidationError }

export function validateDockItemInput(input: DockItemInput): DockItemValidationResult {
  const name = input.name.trim()
  if (Array.from(name).length > DOCK_ITEM_NAME_MAX_LENGTH) {
    return { valid: false, error: 'name-too-long' }
  }

  const urlResult = validateDockItemUrl(input.url)
  if (!urlResult.valid) {
    return urlResult
  }
  const normalizedUrl = urlResult.value
  const parsedUrl = new URL(normalizedUrl)
  const normalizedName = name || parsedUrl.hostname
  if (Array.from(normalizedName).length > DOCK_ITEM_NAME_MAX_LENGTH) {
    return { valid: false, error: 'name-too-long' }
  }
  if (input.icon !== undefined && !isStoredDockItemIcon(input.icon)) {
    return { valid: false, error: 'icon-invalid' }
  }

  return {
    valid: true,
    value: {
      name: normalizedName,
      url: normalizedUrl,
      ...(input.icon
        ? {
            icon: {
              source: input.icon.source,
              mediaType: input.icon.mediaType,
              data: input.icon.data,
            },
          }
        : {}),
    },
  }
}

export function validateDockItemUrl(rawUrl: string): DockItemUrlValidationResult {
  const trimmedUrl = rawUrl.trim()
  if (!trimmedUrl) {
    return { valid: false, error: 'url-required' }
  }
  if (trimmedUrl.length > DOCK_ITEM_URL_MAX_LENGTH) {
    return { valid: false, error: 'url-too-long' }
  }

  const parsedUrl = parseHttpUrl(trimmedUrl)
  if (!parsedUrl) {
    return { valid: false, error: 'url-invalid' }
  }
  const normalizedUrl = parsedUrl.href
  if (normalizedUrl.length > DOCK_ITEM_URL_MAX_LENGTH) {
    return { valid: false, error: 'url-too-long' }
  }

  return { valid: true, value: normalizedUrl }
}

export function isStoredDockItem(value: unknown): value is DockItem {
  if (!isRecord(value)) {
    return false
  }
  const hasIcon = Object.hasOwn(value, 'icon')
  if (!hasOnlyKeys(value, hasIcon
    ? ['id', 'name', 'url', 'icon']
    : ['id', 'name', 'url'])) {
    return false
  }

  return isValidDockItemId(value.id)
    && typeof value.name === 'string'
    && value.name.length > 0
    && Array.from(value.name).length <= DOCK_ITEM_NAME_MAX_LENGTH
    && typeof value.url === 'string'
    && value.url.length <= DOCK_ITEM_URL_MAX_LENGTH
    && parseHttpUrl(value.url)?.href === value.url
    && (!hasIcon || isStoredDockItemIcon(value.icon))
}

export function parseStoredDockItems(raw: unknown): DockItem[] | undefined {
  if (
    !Array.isArray(raw)
    || raw.length > DOCK_ITEM_LIMIT
    || !raw.every(isStoredDockItem)
    || new Set(raw.map(item => item.id)).size !== raw.length
  ) {
    return undefined
  }

  return raw.map(item => ({
    id: item.id,
    name: item.name,
    url: item.url,
    ...(item.icon
      ? {
          icon: {
            source: item.icon.source,
            mediaType: item.icon.mediaType,
            data: item.icon.data,
          },
        }
      : {}),
  }))
}

export function getDockItemInitial(name: string, locale: string): string {
  const normalizedName = name.trim()
  if (!normalizedName) {
    return '?'
  }

  const segmenter = new Intl.Segmenter(locale, { granularity: 'grapheme' })
  const first = segmenter.segment(normalizedName)[Symbol.iterator]().next().value?.segment ?? '?'
  return first.toLocaleUpperCase(locale)
}

export function getDockItemColor(id: string): string {
  let hash = 0
  for (const character of id) {
    hash = (hash * 31 + (character.codePointAt(0) ?? 0)) >>> 0
  }
  return DEFAULT_DOCK_COLORS[hash % DEFAULT_DOCK_COLORS.length] ?? DEFAULT_DOCK_COLORS[0]
}

function parseHttpUrl(value: string): URL | undefined {
  const match = /^https?:\/\/(.*)$/i.exec(value)
  const authority = match?.[1]
  if (
    !authority
    || authority.startsWith('/')
    || authority.startsWith('\\')
  ) {
    return undefined
  }

  try {
    const url = new URL(value)
    if (
      !url.hostname
      || hasWildcardHostname(url.hostname)
      || (url.protocol !== 'http:' && url.protocol !== 'https:')
    ) {
      return undefined
    }
    return url
  }
  catch {
    return undefined
  }
}

function isValidDockItemId(value: unknown): value is string {
  return typeof value === 'string' && DOCK_ITEM_ID_PATTERN.test(value)
}
