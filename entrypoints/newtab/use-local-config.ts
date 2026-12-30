import type { LocalConfig } from './config'
import type {
  LocalConfigUpdater,
  LocalConfigUpdateResult,
  NewTabEnvironment,
  Theme,
} from './environment'
import type { SearchEngineId } from './search-engines'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

import { createDefaultLocalConfig, parseLocalConfig } from './config'
import { DEFAULT_SEARCH_ENGINE_ID } from './search-engines'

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
    if (!canEditConfig.value) {
      return
    }

    configStatus.value = 'saving'
    void requestUpdate(current => mergeUpdate(current, config => ({
      ...config,
      appearance: {
        ...config.appearance,
        theme: nextTheme,
      },
    }))).then(result => finishUpdate(result))
  }

  function toggleTheme() {
    updateTheme(theme.value === 'light'
      ? 'dark'
      : 'light')
  }

  function changeDefaultEngine(nextEngine: SearchEngineId) {
    if (!canEditConfig.value) {
      return
    }

    const previousSelection = selectedEngine.value
    configStatus.value = 'saving'
    void requestUpdate(current => mergeUpdate(current, config => ({
      ...config,
      search: {
        ...config.search,
        defaultEngine: nextEngine,
      },
    }))).then(result => finishUpdate(result, nextEngine, previousSelection))
  }

  function mergeUpdate(
    current: unknown,
    update: (config: LocalConfig) => LocalConfig,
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

    return {
      status: 'written',
      config: update(base),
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
    defaultEngine.value = config.search.defaultEngine

    if (preferredSelection) {
      selectedEngine.value = preferredSelection
    }
    else if (selectedEngine.value === previousDefault) {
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
    canEditConfig,
    changeDefaultEngine,
    configIssue,
    defaultEngine,
    selectedEngine,
    theme,
    toggleTheme,
    updateTheme,
  }
}
