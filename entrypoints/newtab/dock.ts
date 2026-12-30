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
}

export interface DockItemInput {
  name: string
  url: string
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
  = | 'name-too-long'
    | 'url-invalid'
    | 'url-required'
    | 'url-too-long'

export type DockItemValidationResult
  = | { valid: true, value: DockItemInput }
    | { valid: false, error: DockItemValidationError }

export function validateDockItemInput(input: DockItemInput): DockItemValidationResult {
  const name = input.name.trim()
  if (Array.from(name).length > DOCK_ITEM_NAME_MAX_LENGTH) {
    return { valid: false, error: 'name-too-long' }
  }

  const rawUrl = input.url.trim()
  if (!rawUrl) {
    return { valid: false, error: 'url-required' }
  }
  if (rawUrl.length > DOCK_ITEM_URL_MAX_LENGTH) {
    return { valid: false, error: 'url-too-long' }
  }

  const parsedUrl = parseHttpUrl(rawUrl)
  if (!parsedUrl) {
    return { valid: false, error: 'url-invalid' }
  }
  const normalizedUrl = parsedUrl.href
  if (normalizedUrl.length > DOCK_ITEM_URL_MAX_LENGTH) {
    return { valid: false, error: 'url-too-long' }
  }

  const normalizedName = name || parsedUrl.hostname
  if (Array.from(normalizedName).length > DOCK_ITEM_NAME_MAX_LENGTH) {
    return { valid: false, error: 'name-too-long' }
  }

  return {
    valid: true,
    value: {
      name: normalizedName,
      url: normalizedUrl,
    },
  }
}

export function isStoredDockItem(value: unknown): value is DockItem {
  if (!isRecord(value) || !hasOnlyKeys(value, ['id', 'name', 'url'])) {
    return false
  }

  return isValidDockItemId(value.id)
    && typeof value.name === 'string'
    && value.name.length > 0
    && Array.from(value.name).length <= DOCK_ITEM_NAME_MAX_LENGTH
    && typeof value.url === 'string'
    && value.url.length <= DOCK_ITEM_URL_MAX_LENGTH
    && parseHttpUrl(value.url)?.href === value.url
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
