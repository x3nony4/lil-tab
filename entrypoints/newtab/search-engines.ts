export const BUILT_IN_SEARCH_ENGINES = [
  {
    id: 'bing',
    name: 'Bing',
    queryUrl: 'https://www.bing.com/search?q={query}',
  },
  {
    id: 'google',
    name: 'Google',
    queryUrl: 'https://www.google.com/search?q={query}',
  },
  {
    id: 'baidu',
    name: '百度',
    queryUrl: 'https://www.baidu.com/s?wd={query}',
  },
  {
    id: 'duckduckgo',
    name: 'DuckDuckGo',
    queryUrl: 'https://duckduckgo.com/?q={query}',
  },
] as const

export type SearchEngine = typeof BUILT_IN_SEARCH_ENGINES[number]
export type SearchEngineId = SearchEngine['id']

export const DEFAULT_SEARCH_ENGINE_ID: SearchEngineId = 'bing'

export function isSearchEngineId(value: unknown): value is SearchEngineId {
  return typeof value === 'string'
    && BUILT_IN_SEARCH_ENGINES.some(engine => engine.id === value)
}

export function getSearchEngine(id: SearchEngineId): SearchEngine {
  return BUILT_IN_SEARCH_ENGINES.find(engine => engine.id === id)
    ?? BUILT_IN_SEARCH_ENGINES[0]
}

export function buildSearchUrl(engine: SearchEngine, keywords: string): string {
  return engine.queryUrl.replace('{query}', encodeURIComponent(keywords))
}
