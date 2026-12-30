import type { LocalConfig } from './config'
import type {
  DockItem,
  DockItemInput,
  DockItemValidationError,
} from './dock'
import type { DockItemsUpdate } from './dock-mutations'
import type {
  LocalConfigUpdater,
  LocalConfigUpdateResult,
  NewTabEnvironment,
  Theme,
} from './environment'
import type { SearchEngineId } from './search-engines'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

import { createDefaultLocalConfig, parseLocalConfig } from './config'
import { validateDockItemInput } from './dock'
import {
  appendDockItem,
  moveDockItem,
  removeDockItem,
  replaceDockItem,
} from './dock-mutations'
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

export type DockItemMutationResult
  = | { status: 'blocked' }
    | { status: 'invalid', error: DockItemValidationError }
    | { status: 'limit' }
    | { status: 'saved', itemId?: string }
    | { status: 'unavailable' }

export function useLocalConfig(environment: NewTabEnvironment, systemTheme: Theme) {
  const theme = ref<Theme>(systemTheme)
  const defaultEngine = ref<SearchEngineId>(DEFAULT_SEARCH_ENGINE_ID)
  const selectedEngine = ref<SearchEngineId>(DEFAULT_SEARCH_ENGINE_ID)
  const dockEnabled = ref(false)
  const dockItems = ref<DockItem[]>([])
  const configStatus = ref<ConfigStatus>('loading')

  let lastConfig: LocalConfig | undefined
  let stopWatching: (() => void) | undefined
  let externalChangeRevision = 0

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

      if (parsed.status === 'valid' && !parsed.migrated) {
        return {
          status: 'unchanged',
          config: parsed.config,
        }
      }

      if (parsed.status === 'valid') {
        fallbackConfig = parsed.config
        return {
          status: 'written',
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

    const revision = beginConfigMutation()
    void requestUpdate(current => mergeUpdate(current, config => ({
      ...config,
      appearance: {
        ...config.appearance,
        theme: nextTheme,
      },
    }))).then(result => finishUpdate(result, undefined, undefined, revision))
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
    const revision = beginConfigMutation()
    void requestUpdate(current => mergeUpdate(current, config => ({
      ...config,
      search: {
        ...config.search,
        defaultEngine: nextEngine,
      },
    }))).then(result => finishUpdate(result, nextEngine, previousSelection, revision))
  }

  function changeDockEnabled(enabled: boolean) {
    if (!canEditConfig.value) {
      return
    }

    const revision = beginConfigMutation()
    void requestUpdate(current => mergeUpdate(current, config => ({
      ...config,
      browser: {
        ...config.browser,
        dockEnabled: enabled,
      },
    }))).then(result => finishUpdate(result, undefined, undefined, revision))
  }

  async function addDockItem(input: DockItemInput): Promise<DockItemMutationResult> {
    let addedItemId: string | undefined
    const result = await mutateDockItemInput(input, (items, value) => {
      const updated = appendDockItem(items, value, environment.createId)
      if (Array.isArray(updated)) {
        addedItemId = updated.at(-1)?.id
      }
      return updated
    })
    return result.status === 'saved' && addedItemId
      ? { ...result, itemId: addedItemId }
      : result
  }

  async function updateDockItem(
    itemId: string,
    input: DockItemInput,
  ): Promise<DockItemMutationResult> {
    return mutateDockItemInput(input, (items, value) => {
      return replaceDockItem(items, itemId, value)
    })
  }

  async function deleteDockItem(itemId: string): Promise<DockItemMutationResult> {
    if (!canEditConfig.value) {
      return { status: 'unavailable' }
    }

    return runDockMutation(items => removeDockItem(items, itemId))
  }

  async function reorderDockItem(
    itemId: string,
    targetIndex: number,
  ): Promise<DockItemMutationResult> {
    if (!canEditConfig.value) {
      return { status: 'unavailable' }
    }

    return runDockMutation(items => moveDockItem(items, itemId, targetIndex))
  }

  async function mutateDockItemInput(
    input: DockItemInput,
    updateItems: (
      items: readonly DockItem[],
      value: DockItemInput,
    ) => DockItemsUpdate,
  ): Promise<DockItemMutationResult> {
    if (!canEditConfig.value) {
      return { status: 'unavailable' }
    }

    const validation = validateDockItemInput(input)
    if (!validation.valid) {
      return {
        status: 'invalid',
        error: validation.error,
      }
    }

    return runDockMutation(items => updateItems(items, validation.value))
  }

  async function runDockMutation(
    updateItems: (items: readonly DockItem[]) => DockItemsUpdate,
  ): Promise<DockItemMutationResult> {
    const revision = beginConfigMutation()
    let limitReached = false
    const result = await requestUpdate((current) => {
      const outcome = updateDockItems(current, updateItems)
      limitReached = outcome.limitReached
      return outcome.result
    })
    finishUpdate(result, undefined, undefined, revision)

    if (limitReached) {
      return { status: 'limit' }
    }
    if (result.status === 'written' || result.status === 'unchanged') {
      return { status: 'saved' }
    }
    if (result.status === 'blocked') {
      return { status: 'blocked' }
    }
    return { status: 'unavailable' }
  }

  function updateDockItems(
    current: unknown,
    updateItems: (items: readonly DockItem[]) => DockItemsUpdate,
  ): {
    limitReached: boolean
    result: LocalConfigUpdateResult
  } {
    const parsed = parseLocalConfig(current)
    if (parsed.status === 'invalid' || parsed.status === 'unsupported') {
      return {
        limitReached: false,
        result: {
          status: 'blocked',
          reason: parsed.status,
        },
      }
    }

    const base = parsed.status === 'valid'
      ? parsed.config
      : lastConfig ?? createDefaultLocalConfig(theme.value)
    const items = updateItems(base.dock.items)
    if (items === 'limit') {
      return {
        limitReached: true,
        result: {
          status: 'unchanged',
          config: base,
        },
      }
    }
    if (!items) {
      return {
        limitReached: false,
        result: {
          status: 'unchanged',
          config: base,
        },
      }
    }

    return {
      limitReached: false,
      result: {
        status: 'written',
        config: {
          ...base,
          dock: {
            ...base.dock,
            items,
          },
        },
      },
    }
  }

  function beginConfigMutation(): number {
    configStatus.value = 'saving'
    return externalChangeRevision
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
    startedRevision = externalChangeRevision,
  ) {
    if (result.status === 'written' || result.status === 'unchanged') {
      if (startedRevision === externalChangeRevision) {
        adoptConfig(result.config, preferredSelection)
      }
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
      externalChangeRevision += 1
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
    dockEnabled.value = config.browser.dockEnabled
    dockItems.value = config.dock.items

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
    addDockItem,
    canEditConfig,
    changeDefaultEngine,
    changeDockEnabled,
    configIssue,
    defaultEngine,
    deleteDockItem,
    dockEnabled,
    dockItems,
    reorderDockItem,
    selectedEngine,
    theme,
    toggleTheme,
    updateDockItem,
    updateTheme,
  }
}
