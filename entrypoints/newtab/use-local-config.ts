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
import type {
  LocalSyncBaseline,
  LocalSyncConfig,
  LocalSyncConnection,
  PortableConfig,
  WebDavConnectionSaveResult,
} from './portable-config'
import type {
  CustomSearchEngine,
  CustomSearchEngineDraft,
  CustomSearchEngineId,
  SearchEngineId,
} from './search-engines'

import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { createDefaultLocalConfig, parseLocalConfig } from './config'
import { validateDockItemInput } from './dock'
import {
  appendDockItem,
  moveDockItem,
  removeDockItem,
  replaceDockItem,
} from './dock-mutations'
import {
  arePortableConfigsEqual,
  createLocalSyncBaseline,
  createPortableConfig,
} from './portable-config'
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

export type DockItemMutationResult
  = | { status: 'blocked' }
    | { status: 'invalid', error: DockItemValidationError }
    | { status: 'limit' }
    | { status: 'saved', itemId?: string }
    | { status: 'unavailable' }

export type WebDavConfigUpdateOutcome
  = 'blocked' | 'unavailable' | 'unchanged' | 'written'

interface PersistConfigUpdateOptions {
  portableChange?: boolean
  preferredSelection?: SearchEngineId
  previousSelection?: SearchEngineId
}

type ConfigFailureReason = 'invalid' | 'unsupported'

export function useLocalConfig(environment: NewTabEnvironment, systemTheme: Theme) {
  const theme = ref<Theme>(systemTheme)
  const customEngines = ref<CustomSearchEngine[]>([])
  const defaultEngine = ref<SearchEngineId>(DEFAULT_SEARCH_ENGINE_ID)
  const selectedEngine = ref<SearchEngineId>(DEFAULT_SEARCH_ENGINE_ID)
  const dockEnabled = ref(false)
  const dockItems = ref<DockItem[]>([])
  const sync = ref<LocalSyncConfig>()
  const configStatus = ref<ConfigStatus>('loading')

  let lastConfig: LocalConfig | undefined
  let stopWatching: (() => void) | undefined
  let externalChangeRevision = 0
  const portableConfigSavedListeners = new Set<() => void>()

  const configIssue = computed<ConfigIssue | undefined>(() => {
    return configStatus.value === 'loading'
      || configStatus.value === 'ready'
      || configStatus.value === 'saving'
      ? undefined
      : configStatus.value
  })
  const canEditConfig = computed(() => configStatus.value === 'ready')
  const hasLocalPortableConfig = computed(() => {
    return dockItems.value.length > 0
      || customEngines.value.length > 0
      || defaultEngine.value !== DEFAULT_SEARCH_ENGINE_ID
  })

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
        if (parsed.migrated) {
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

      if (isConfigFailure(parsed.status)) {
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
      configStatus.value = getBlockedConfigStatus(result.reason)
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
    }, {
      portableChange: true,
      preferredSelection: nextEngine,
      previousSelection,
    })
  }

  function changeDockEnabled(enabled: boolean) {
    persistConfigUpdate(config => ({
      ...config,
      browser: {
        ...config.browser,
        dockEnabled: enabled,
      },
    }))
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
    }, {
      portableChange: true,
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
    }, {
      portableChange: true,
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
    }, {
      portableChange: true,
    })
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
    let portableSaved = false
    const result = await requestUpdate((current) => {
      const outcome = updateDockItems(current, updateItems)
      limitReached = outcome.limitReached
      portableSaved = outcome.result.status === 'written'
      return outcome.result
    })
    finishUpdate(result, undefined, undefined, revision)
    if (result.status === 'written' && portableSaved) {
      notifyPortableConfigSaved()
    }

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
    const base = resolveMutableConfig(current)
    if (isConfigFailure(base)) {
      return {
        limitReached: false,
        result: {
          status: 'blocked',
          reason: base,
        },
      }
    }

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
        config: markPortableConfigDirty({
          ...base,
          dock: {
            ...base.dock,
            items,
          },
        }),
      },
    }
  }

  function persistConfigUpdate(
    update: (config: LocalConfig) => LocalConfig | undefined,
    options: PersistConfigUpdateOptions = {},
  ): boolean {
    if (!canEditConfig.value) {
      return false
    }

    const {
      portableChange = false,
      preferredSelection,
      previousSelection,
    } = options
    const revision = beginConfigMutation()
    let portableChanged = false
    void requestUpdate(current => mergeUpdate(current, (config) => {
      const next = update(config)
      if (
        !next
        || !portableChange
        || arePortableConfigsEqual(
          toPortableConfig(config),
          toPortableConfig(next),
        )
      ) {
        return next
      }
      portableChanged = true
      return markPortableConfigDirty(next)
    })).then((result) => {
      finishUpdate(result, preferredSelection, previousSelection, revision)
      if (result.status === 'written' && portableChanged) {
        notifyPortableConfigSaved()
      }
    })
    return true
  }

  function capturePortableConfig(): PortableConfig {
    return createPortableConfig({
      defaultEngine: defaultEngine.value,
      customEngines: customEngines.value,
      dockItems: dockItems.value,
    })
  }

  async function saveWebDavConnection(
    connection: LocalSyncConnection,
    baseline: LocalSyncBaseline,
    portable?: PortableConfig,
    expectedPortable?: PortableConfig,
    uploadedPortable?: PortableConfig,
  ): Promise<WebDavConnectionSaveResult> {
    let conflict = false
    const saved = await persistConfigUpdateAndWait((config) => {
      if (
        config.sync
        || (
          expectedPortable
          && !arePortableConfigsEqual(
            toPortableConfig(config),
            expectedPortable,
          )
        )
      ) {
        conflict = true
        return undefined
      }

      return {
        ...config,
        ...(portable
          ? {
              search: {
                defaultEngine: portable.search.defaultEngine,
                customEngines: portable.search.customEngines,
              },
              dock: {
                items: portable.dock.items,
              },
            }
          : {}),
        sync: {
          connection: {
            directoryUrl: connection.directoryUrl,
            username: connection.username,
            password: connection.password,
            enabled: connection.enabled,
          },
          baseline: createLocalSyncBaseline({
            etag: baseline.etag,
            checkedAt: baseline.checkedAt,
            dirty: uploadedPortable
              ? !arePortableConfigsEqual(
                  toPortableConfig(config),
                  uploadedPortable,
                )
              : false,
          }),
        },
      }
    })
    return conflict
      ? 'conflict'
      : saved
        ? 'saved'
        : 'failed'
  }

  async function setWebDavEnabled(enabled: boolean): Promise<boolean> {
    if (!sync.value) {
      return false
    }

    return persistConfigUpdateAndWait((config) => {
      if (!config.sync) {
        return undefined
      }

      return {
        ...config,
        sync: {
          ...config.sync,
          connection: {
            ...config.sync.connection,
            enabled,
          },
        },
      }
    })
  }

  async function disconnectWebDav(): Promise<boolean> {
    if (!sync.value) {
      return false
    }

    return persistConfigUpdateAndWait((config) => {
      if (!config.sync) {
        return undefined
      }

      const nextConfig = { ...config }
      delete nextConfig.sync
      return nextConfig
    })
  }

  async function persistConfigUpdateAndWait(
    update: (config: LocalConfig) => LocalConfig | undefined,
  ): Promise<boolean> {
    const result = await runConfigUpdateAndWait(update)
    return result.status === 'written'
  }

  async function runConfigUpdateAndWait(
    update: (config: LocalConfig) => LocalConfig | undefined,
  ): Promise<LocalConfigUpdateResult> {
    if (!canEditConfig.value) {
      return {
        status: 'unavailable',
        operation: 'write',
      }
    }

    const revision = beginConfigMutation()
    const result = await requestUpdate(current => mergeUpdate(current, update))
    finishUpdate(result, undefined, undefined, revision)
    return result
  }

  async function updateWebDavConfig(
    update: (config: LocalConfig) => LocalConfig | undefined,
  ): Promise<WebDavConfigUpdateOutcome> {
    const result = await runConfigUpdateAndWait(update)
    return result.status
  }

  function readLatestConfig() {
    return environment.readLocalConfigSnapshot()
  }

  function subscribePortableConfigSaved(listener: () => void): () => void {
    portableConfigSavedListeners.add(listener)
    return () => {
      portableConfigSavedListeners.delete(listener)
    }
  }

  function notifyPortableConfigSaved() {
    for (const listener of portableConfigSavedListeners) {
      listener()
    }
  }

  function beginConfigMutation(): number {
    configStatus.value = 'saving'
    return externalChangeRevision
  }

  function mergeUpdate(
    current: unknown,
    update: (config: LocalConfig) => LocalConfig | undefined,
  ): LocalConfigUpdateResult {
    const base = resolveMutableConfig(current)
    if (isConfigFailure(base)) {
      return {
        status: 'blocked',
        reason: base,
      }
    }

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

  function resolveMutableConfig(
    current: unknown,
  ): LocalConfig | ConfigFailureReason {
    const parsed = parseLocalConfig(current)

    if (isConfigFailure(parsed.status)) {
      return parsed.status
    }

    return parsed.status === 'valid'
      ? parsed.config
      : lastConfig ?? createDefaultLocalConfig(theme.value)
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
      configStatus.value = getBlockedConfigStatus(result.reason)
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

    if (isConfigFailure(parsed.status) && configStatus.value !== 'saving') {
      configStatus.value = getBlockedConfigStatus(parsed.status)
    }
  }

  function adoptConfig(config: LocalConfig, preferredSelection?: SearchEngineId) {
    const previousDefault = defaultEngine.value
    lastConfig = config
    theme.value = config.appearance.theme
    customEngines.value = config.search.customEngines
    defaultEngine.value = config.search.defaultEngine
    dockEnabled.value = config.browser.dockEnabled
    dockItems.value = config.dock.items
    sync.value = config.sync

    if (
      preferredSelection
      && isSearchEngineId(preferredSelection, config.search.customEngines)
    ) {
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
    addDockItem,
    canEditConfig,
    changeDefaultEngine,
    changeDockEnabled,
    configIssue,
    capturePortableConfig,
    customEngines,
    defaultEngine,
    deleteCustomSearchEngine,
    deleteDockItem,
    disconnectWebDav,
    dockEnabled,
    dockItems,
    hasLocalPortableConfig,
    readLatestConfig,
    reorderDockItem,
    saveWebDavConnection,
    selectedEngine,
    setWebDavEnabled,
    subscribePortableConfigSaved,
    sync,
    theme,
    toggleTheme,
    updateCustomSearchEngine,
    updateDockItem,
    updateTheme,
    updateWebDavConfig,
  }
}

function markPortableConfigDirty(config: LocalConfig): LocalConfig {
  if (!config.sync || config.sync.baseline.dirty === true) {
    return config
  }
  return {
    ...config,
    sync: {
      ...config.sync,
      baseline: createLocalSyncBaseline({
        etag: config.sync.baseline.etag,
        checkedAt: config.sync.baseline.checkedAt,
        dirty: true,
        ...(config.sync.baseline.autoCheckAttemptedAt
          ? { autoCheckAttemptedAt: config.sync.baseline.autoCheckAttemptedAt }
          : {}),
      }),
    },
  }
}

function toPortableConfig(config: LocalConfig): PortableConfig {
  return createPortableConfig({
    defaultEngine: config.search.defaultEngine,
    customEngines: config.search.customEngines,
    dockItems: config.dock.items,
  })
}

function isConfigFailure(value: unknown): value is ConfigFailureReason {
  return value === 'invalid' || value === 'unsupported'
}

function getBlockedConfigStatus(reason: ConfigFailureReason): ConfigStatus {
  return reason === 'invalid'
    ? 'configCorrupt'
    : 'configUnsupported'
}
