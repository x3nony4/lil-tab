import type { LocalConfig } from './config'
import type {
  LocalConfigUpdater,
  LocalConfigUpdateResult,
  NewTabEnvironment,
  Theme,
} from './environment'
import type {
  CustomSearchEngine,
  CustomSearchEngineDraft,
  CustomSearchEngineId,
  SearchEngineId,
} from './search-engines'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

import { createDefaultLocalConfig, parseLocalConfig } from './config'
import {
  createCustomSearchEngine,
  DEFAULT_SEARCH_ENGINE_ID,
  isCustomSearchEngineId,
  isSearchEngineId,
  normalizeCustomSearchEngineDraft,
  validateCustomSearchEngineDraft,
} from './search-engines'

export type ConfigIssue = 'configCorrupt' | 'configReadFailed' | 'configSaveFailed' | 'configUnsupported'
export type ConfigStatus
  = | 'configCorrupt'
    | 'configReadFailed'
    | 'configSaveFailed'
    | 'configUnsupported'
    | 'loading'
    | 'ready'
    | 'saving'

export function useLocalConfig(environment: NewTabEnvironment, systemTheme: Theme) {
  const theme = ref<Theme>(systemTheme)
  const customEngines = ref<CustomSearchEngine[]>([])
  const defaultEngine = ref<SearchEngineId>(DEFAULT_SEARCH_ENGINE_ID)
  const selectedEngine = ref<SearchEngineId>(DEFAULT_SEARCH_ENGINE_ID)
  const configStatus = ref<ConfigStatus>('loading')

  let lastConfig: LocalConfig | undefined
  let stopWatching: (() => void) | undefined

  const configIssue = computed<ConfigIssue | undefined>(() => {
    return configStatus.value === 'loading'
      || configStatus.value === 'ready'
      || configStatus.value === 'saving'
      ? undefined
      : configStatus.value
  })
  const canEditConfig = computed(() => configStatus.value === 'ready')

  onMounted(() => {
    stopWatching = environment.watchLocalConfig(handleExternalChange)
    void initialize()
  })

  onBeforeUnmount(() => {
    stopWatching?.()
  })

  async function initialize() {
    const initialTheme = theme.value
    let fallbackConfig: LocalConfig | undefined

    const result = await requestUpdate((current) => {
      const parsed = parseLocalConfig(current)

      if (parsed.status === 'valid') {
        if (parsed.needsWrite) {
          fallbackConfig = parsed.config
          return {
            status: 'written',
            config: parsed.config,
          }
        }

        return {
          status: 'unchanged',
          config: parsed.config,
        }
      }

      if (parsed.status === 'invalid' || parsed.status === 'unsupported') {
        return {
          status: 'blocked',
          reason: parsed.status,
        }
      }

      fallbackConfig = createDefaultLocalConfig(initialTheme)
      return {
        status: 'written',
        config: fallbackConfig,
      }
    }, 'read')

    if (result.status === 'written' || result.status === 'unchanged') {
      adoptConfig(result.config)
      configStatus.value = 'ready'
      return
    }

    if (result.status === 'blocked') {
      configStatus.value = result.reason === 'invalid'
        ? 'configCorrupt'
        : 'configUnsupported'
      return
    }

    if (result.operation === 'write' && fallbackConfig) {
      adoptConfig(fallbackConfig)
      configStatus.value = 'configSaveFailed'
      return
    }

    configStatus.value = 'configReadFailed'
  }

  function updateTheme(nextTheme: Theme) {
    persistConfigUpdate(config => ({
      ...config,
      appearance: {
        ...config.appearance,
        theme: nextTheme,
      },
    }))
  }

  function toggleTheme() {
    updateTheme(theme.value === 'light'
      ? 'dark'
      : 'light')
  }

  function changeDefaultEngine(nextEngine: SearchEngineId) {
    const previousSelection = selectedEngine.value
    persistConfigUpdate((config) => {
      if (!isSearchEngineId(nextEngine, config.search.customEngines)) {
        return undefined
      }

      return {
        ...config,
        search: {
          ...config.search,
          defaultEngine: nextEngine,
        },
      }
    }, nextEngine, previousSelection)
  }

  function addCustomSearchEngine(draft: CustomSearchEngineDraft) {
    if (validateCustomSearchEngineDraft(draft).length > 0) {
      return false
    }

    const normalizedDraft = normalizeCustomSearchEngineDraft(draft)
    return persistConfigUpdate((config) => {
      return {
        ...config,
        search: {
          ...config.search,
          customEngines: [
            ...config.search.customEngines,
            createCustomSearchEngine(normalizedDraft, config.search.customEngines),
          ],
        },
      }
    })
  }

  function updateCustomSearchEngine(id: CustomSearchEngineId, draft: CustomSearchEngineDraft) {
    if (
      !isCustomSearchEngineId(id)
      || validateCustomSearchEngineDraft(draft).length > 0
    ) {
      return false
    }

    const normalizedDraft = normalizeCustomSearchEngineDraft(draft)
    return persistConfigUpdate((config) => {
      if (!config.search.customEngines.some(engine => engine.id === id)) {
        return undefined
      }

      return {
        ...config,
        search: {
          ...config.search,
          customEngines: config.search.customEngines.map(engine => engine.id === id
            ? {
                ...engine,
                ...normalizedDraft,
              }
            : engine),
        },
      }
    })
  }

  function deleteCustomSearchEngine(id: CustomSearchEngineId) {
    if (!isCustomSearchEngineId(id)) {
      return false
    }

    return persistConfigUpdate((config) => {
      if (!config.search.customEngines.some(engine => engine.id === id)) {
        return undefined
      }

      const remainingEngines = config.search.customEngines.filter(engine => engine.id !== id)
      return {
        ...config,
        search: {
          ...config.search,
          defaultEngine: config.search.defaultEngine === id
            ? DEFAULT_SEARCH_ENGINE_ID
            : config.search.defaultEngine,
          customEngines: remainingEngines,
        },
      }
    })
  }

  function persistConfigUpdate(
    update: (config: LocalConfig) => LocalConfig | undefined,
    preferredSelection?: SearchEngineId,
    previousSelection?: SearchEngineId,
  ): boolean {
    if (!canEditConfig.value) {
      return false
    }

    configStatus.value = 'saving'
    void requestUpdate(current => mergeUpdate(current, update))
      .then(result => finishUpdate(result, preferredSelection, previousSelection))
    return true
  }

  function mergeUpdate(
    current: unknown,
    update: (config: LocalConfig) => LocalConfig | undefined,
  ): LocalConfigUpdateResult {
    const parsed = parseLocalConfig(current)

    if (parsed.status === 'invalid' || parsed.status === 'unsupported') {
      return {
        status: 'blocked',
        reason: parsed.status,
      }
    }

    const base = parsed.status === 'valid'
      ? parsed.config
      : lastConfig ?? createDefaultLocalConfig(theme.value)
    const nextConfig = update(base)

    if (!nextConfig) {
      return {
        status: 'unchanged',
        config: base,
      }
    }

    return {
      status: 'written',
      config: nextConfig,
    }
  }

  function finishUpdate(
    result: LocalConfigUpdateResult,
    preferredSelection?: SearchEngineId,
    previousSelection?: SearchEngineId,
  ) {
    if (result.status === 'written' || result.status === 'unchanged') {
      adoptConfig(result.config, preferredSelection)
      configStatus.value = 'ready'
      return
    }

    if (lastConfig) {
      adoptConfig(lastConfig)
    }
    if (previousSelection) {
      selectedEngine.value = previousSelection
    }

    if (result.status === 'blocked') {
      configStatus.value = result.reason === 'invalid'
        ? 'configCorrupt'
        : 'configUnsupported'
      return
    }

    configStatus.value = result.operation === 'read'
      ? 'configReadFailed'
      : 'configSaveFailed'
  }

  function handleExternalChange(current: unknown) {
    if (configStatus.value === 'loading') {
      return
    }

    const parsed = parseLocalConfig(current)

    if (parsed.status === 'valid') {
      adoptConfig(parsed.config)
      if (configStatus.value !== 'saving') {
        configStatus.value = 'ready'
      }
      return
    }

    if (parsed.status === 'invalid' || parsed.status === 'unsupported') {
      if (configStatus.value !== 'saving') {
        configStatus.value = parsed.status === 'invalid'
          ? 'configCorrupt'
          : 'configUnsupported'
      }
    }
  }

  function adoptConfig(config: LocalConfig, preferredSelection?: SearchEngineId) {
    const previousDefault = defaultEngine.value
    lastConfig = config
    theme.value = config.appearance.theme
    customEngines.value = config.search.customEngines
    defaultEngine.value = config.search.defaultEngine

    if (preferredSelection && isSearchEngineId(preferredSelection, config.search.customEngines)) {
      selectedEngine.value = preferredSelection
    }
    else if (
      selectedEngine.value === previousDefault
      || !isSearchEngineId(selectedEngine.value, config.search.customEngines)
    ) {
      selectedEngine.value = config.search.defaultEngine
    }
  }

  async function requestUpdate(
    update: LocalConfigUpdater,
    fallbackFailure: 'read' | 'write' = 'write',
  ): Promise<LocalConfigUpdateResult> {
    try {
      return await environment.updateLocalConfig(update)
    }
    catch {
      return {
        status: 'unavailable',
        operation: fallbackFailure,
      }
    }
  }

  return {
    addCustomSearchEngine,
    canEditConfig,
    changeDefaultEngine,
    configIssue,
    customEngines,
    defaultEngine,
    deleteCustomSearchEngine,
    selectedEngine,
    theme,
    toggleTheme,
    updateCustomSearchEngine,
    updateTheme,
  }
}
