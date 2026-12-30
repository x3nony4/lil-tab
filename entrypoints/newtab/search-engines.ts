import type { NewTabMessageKey } from './messages'

import { hasOnlyKeys, isRecord } from './validation'

export const BUILT_IN_SEARCH_ENGINES = [
  {
    id: 'bing',
    name: 'Bing',
    searchTemplate: 'https://www.bing.com/search?q={query}',
    builtIn: true,
  },
  {
    id: 'google',
    name: 'Google',
    searchTemplate: 'https://www.google.com/search?q={query}',
    builtIn: true,
  },
  {
    id: 'baidu',
    name: '百度',
    searchTemplate: 'https://www.baidu.com/s?wd={query}',
    builtIn: true,
  },
  {
    id: 'duckduckgo',
    name: 'DuckDuckGo',
    searchTemplate: 'https://duckduckgo.com/?q={query}',
    builtIn: true,
  },
] as const

export type BuiltInSearchEngine = typeof BUILT_IN_SEARCH_ENGINES[number]
export type BuiltInSearchEngineId = BuiltInSearchEngine['id']
export type CustomSearchEngineId = `custom-${string}`
export type SearchEngineId = BuiltInSearchEngineId | CustomSearchEngineId

export interface CustomSearchEngine {
  id: CustomSearchEngineId
  name: string
  searchTemplate: string
}

export interface CustomSearchEngineDraft {
  name: string
  searchTemplate: string
}

export interface CustomSearchEngineView {
  id: CustomSearchEngineId
  name: string
  searchTemplate: string
  builtIn: false
}

export type SearchEngine = BuiltInSearchEngine | CustomSearchEngineView

export type CustomSearchEngineField = 'name' | 'searchTemplate'

export interface CustomSearchEngineValidationIssue {
  field: CustomSearchEngineField
  messageKey: NewTabMessageKey
}

export const DEFAULT_SEARCH_ENGINE_ID: BuiltInSearchEngineId = 'bing'

const QUERY_PLACEHOLDER = '{query}'
const QUERY_PLACEHOLDER_TEST = 'lil-tab-query-placeholder'
const CUSTOM_SEARCH_ENGINE_ID_PATTERN = /^custom-[a-z0-9][a-z0-9-]{0,73}$/

export function isBuiltInSearchEngineId(value: unknown): value is BuiltInSearchEngineId {
  return typeof value === 'string'
    && BUILT_IN_SEARCH_ENGINES.some(engine => engine.id === value)
}

export function isCustomSearchEngineId(value: unknown): value is CustomSearchEngineId {
  return typeof value === 'string'
    && CUSTOM_SEARCH_ENGINE_ID_PATTERN.test(value)
}

export function isSearchEngineId(
  value: unknown,
  customEngines: readonly CustomSearchEngine[] = [],
): value is SearchEngineId {
  return isBuiltInSearchEngineId(value)
    || customEngines.some(engine => engine.id === value)
}

export function getSearchEngines(
  customEngines: readonly CustomSearchEngine[],
): SearchEngine[] {
  return [
    ...BUILT_IN_SEARCH_ENGINES,
    ...customEngines.map((engine): CustomSearchEngineView => ({
      ...engine,
      builtIn: false,
    })),
  ]
}

export function getSearchEngine(
  id: SearchEngineId,
  customEngines: readonly CustomSearchEngine[] = [],
): SearchEngine {
  return getSearchEngines(customEngines).find(engine => engine.id === id)
    ?? BUILT_IN_SEARCH_ENGINES[0]
}

export function validateCustomSearchEngineDraft(
  draft: CustomSearchEngineDraft,
): CustomSearchEngineValidationIssue[] {
  const issues: CustomSearchEngineValidationIssue[] = []
  const name = draft.name.trim()
  const searchTemplate = draft.searchTemplate.trim()

  if (!name) {
    issues.push({
      field: 'name',
      messageKey: 'engineNameRequired',
    })
  }

  if (!searchTemplate || containsControlCharacter(searchTemplate)) {
    issues.push({
      field: 'searchTemplate',
      messageKey: searchTemplate ? 'engineTemplateInvalid' : 'engineTemplateRequired',
    })
    return issues
  }

  const placeholderCount = searchTemplate.split(QUERY_PLACEHOLDER).length - 1
  if (placeholderCount !== 1) {
    issues.push({
      field: 'searchTemplate',
      messageKey: 'engineTemplatePlaceholder',
    })
    return issues
  }

  let parsed: URL
  try {
    parsed = new URL(searchTemplate.replace(QUERY_PLACEHOLDER, QUERY_PLACEHOLDER_TEST))
  }
  catch {
    issues.push({
      field: 'searchTemplate',
      messageKey: 'engineTemplateInvalid',
    })
    return issues
  }

  if (parsed.protocol !== 'https:') {
    issues.push({
      field: 'searchTemplate',
      messageKey: 'engineTemplateHttps',
    })
    return issues
  }

  if (parsed.username || parsed.password) {
    issues.push({
      field: 'searchTemplate',
      messageKey: 'engineTemplateCredentials',
    })
    return issues
  }

  if (!/^https:\/\//i.test(searchTemplate) || searchTemplate.includes('\\')) {
    issues.push({
      field: 'searchTemplate',
      messageKey: 'engineTemplateInvalid',
    })
    return issues
  }

  const authority = getAuthority(searchTemplate)
  if (!authority) {
    issues.push({
      field: 'searchTemplate',
      messageKey: 'engineTemplateInvalid',
    })
    return issues
  }

  if (authority.includes(QUERY_PLACEHOLDER)) {
    issues.push({
      field: 'searchTemplate',
      messageKey: 'engineTemplatePlaceholder',
    })
  }

  return issues
}

export function normalizeCustomSearchEngineDraft(
  draft: CustomSearchEngineDraft,
): CustomSearchEngineDraft {
  return {
    name: draft.name.trim(),
    searchTemplate: draft.searchTemplate.trim(),
  }
}

export function createCustomSearchEngine(
  draft: CustomSearchEngineDraft,
  existingEngines: readonly CustomSearchEngine[] = [],
): CustomSearchEngine {
  let id: CustomSearchEngineId

  do {
    id = `custom-${crypto.randomUUID()}`
  } while (existingEngines.some(engine => engine.id === id))

  return {
    id,
    ...normalizeCustomSearchEngineDraft(draft),
  }
}

export function parseCustomSearchEngines(raw: unknown[]): CustomSearchEngine[] | undefined {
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

export function buildSearchUrl(engine: SearchEngine, keywords: string): string {
  return engine.searchTemplate.replace(QUERY_PLACEHOLDER, encodeURIComponent(keywords))
}

function getAuthority(template: string): string | undefined {
  const authorityStart = template.indexOf('://') + 3
  if (authorityStart < 3) {
    return undefined
  }

  const remainder = template.slice(authorityStart)
  const delimiterIndex = remainder.search(/[/?#]/)
  const authority = delimiterIndex === -1
    ? remainder
    : remainder.slice(0, delimiterIndex)
  return authority || undefined
}

function containsControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0) ?? 0
    return codePoint <= 0x1F || codePoint === 0x7F
  })
}
