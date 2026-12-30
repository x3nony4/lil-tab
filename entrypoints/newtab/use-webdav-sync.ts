import type { ComputedRef, Ref } from 'vue'
import type {
  LocalConfig,
  LocalConfigSnapshotResult,
} from './config'
import type { NewTabEnvironment } from './environment'
import type { NewTabMessageKey } from './messages'
import type {
  LocalSyncBaseline,
  LocalSyncConfig,
  PortableConfig,
  WebDavConnectionInput,
  WebDavConnectionSaveResult,
} from './portable-config'
import type { WebDavConfigUpdateOutcome } from './use-local-config'
import type {
  WebDavFailureReason,
  WebDavReadResult,
  WebDavWriteResult,
} from './webdav-client'
import type {
  WebDavConflictBinding,
  WebDavConflictSnapshot,
  WebDavSyncRunOutcome,
} from './webdav-sync-coordinator'

import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { validateWebDavConnectionInput } from './portable-config'
import {
  areWebDavSyncBindingsEqual,
  createWebDavSyncBinding,
  createWebDavSyncCoordinator,
  isWebDavSyncBindingCurrent,
} from './webdav-sync-coordinator'

export type WebDavSyncPhase
  = | 'awaiting-choice'
    | 'awaiting-create'
    | 'awaiting-remote'
    | 'connecting'
    | 'fetching'
    | 'idle'
    | 'saving'
    | 'uploading'

export type WebDavSyncStatus
  = | 'authentication-failed'
    | 'conflict'
    | 'disabled'
    | 'failed'
    | 'idle'
    | 'invalid-remote'
    | 'offline'
    | 'pending'
    | 'permission-failed'
    | 'remote-missing'
    | 'storage-failed'
    | 'success'
    | 'syncing'
    | 'unconfigured'

export type WebDavSyncFailureReason
  = | WebDavFailureReason
    | 'directory-url-invalid'
    | 'directory-url-required'
    | 'password-invalid'
    | 'password-required'
    | 'permission-denied'
    | 'local-changed'
    | 'remote-changed'
    | 'storage-failed'
    | 'sync-permission-denied'
    | 'username-invalid'
    | 'username-required'

export interface WebDavRemoteSummary {
  customEngineCount: number
  dockItemCount: number
}

export interface WebDavLocalConfigController {
  canEditConfig: ComputedRef<boolean>
  capturePortableConfig: () => PortableConfig
  disconnectWebDav: () => Promise<boolean>
  hasLocalPortableConfig: ComputedRef<boolean>
  readLatestConfig: () => Promise<LocalConfigSnapshotResult>
  saveWebDavConnection: (
    connection: LocalSyncConfig['connection'],
    baseline: LocalSyncBaseline,
    portable?: PortableConfig,
    expectedPortable?: PortableConfig,
    uploadedPortable?: PortableConfig,
  ) => Promise<WebDavConnectionSaveResult>
  setWebDavEnabled: (enabled: boolean) => Promise<boolean>
  subscribePortableConfigSaved: (listener: () => void) => () => void
  sync: Ref<LocalSyncConfig | undefined>
  updateWebDavConfig: (
    update: (config: LocalConfig) => LocalConfig | undefined,
  ) => Promise<WebDavConfigUpdateOutcome>
}

export interface WebDavSyncController {
  busy: ComputedRef<boolean>
  cancelPending: () => void
  connected: ComputedRef<boolean>
  connect: (input: WebDavConnectionInput) => Promise<void>
  conflict: ComputedRef<WebDavConflictSnapshot | undefined>
  disconnect: () => Promise<void>
  enabled: ComputedRef<boolean>
  failureMessageKey: ComputedRef<NewTabMessageKey | undefined>
  manualSync: () => Promise<void>
  phase: Ref<WebDavSyncPhase>
  pendingRemoteSummary: ComputedRef<WebDavRemoteSummary | undefined>
  recreateRemote: (binding: WebDavConflictBinding) => Promise<void>
  remoteMissing: ComputedRef<boolean>
  remoteMissingBinding: ComputedRef<WebDavConflictBinding | undefined>
  resolveConflictLocal: () => Promise<void>
  resolveConflictRemote: () => Promise<void>
  setEnabled: (enabled: boolean) => Promise<void>
  statusMessageKey: ComputedRef<NewTabMessageKey | undefined>
  syncStatus: ComputedRef<WebDavSyncStatus>
  uploadLocal: () => Promise<void>
  useRemote: () => Promise<void>
}

const FAILURE_MESSAGE_KEYS: Record<WebDavSyncFailureReason, NewTabMessageKey> = {
  'authentication': 'webDavAuthenticationFailed',
  'conflict': 'webDavConflict',
  'directory-url-invalid': 'webDavDirectoryUrlInvalid',
  'directory-url-required': 'webDavDirectoryUrlRequired',
  'forbidden': 'webDavForbidden',
  'invalid-document': 'webDavInvalidDocument',
  'invalid-etag': 'webDavInvalidEtag',
  'invalid-json': 'webDavInvalidJson',
  'local-changed': 'webDavLocalChanged',
  'network': 'webDavNetworkFailed',
  'password-invalid': 'webDavPasswordInvalid',
  'password-required': 'webDavPasswordRequired',
  'permission-denied': 'webDavPermissionDenied',
  'precondition-failed': 'webDavPreconditionFailed',
  'remote-changed': 'webDavRemoteChanged',
  'remote-missing': 'webDavRemoteMissingAfterWrite',
  'server': 'webDavServerFailed',
  'storage-failed': 'webDavStorageFailed',
  'sync-permission-denied': 'webDavSyncPermissionDenied',
  'timeout': 'webDavTimeout',
  'unsupported-etag': 'webDavUnsupportedEtag',
  'unsupported-format': 'webDavUnsupportedFormat',
  'unsupported-version': 'webDavUnsupportedVersion',
  'username-invalid': 'webDavUsernameInvalid',
  'username-required': 'webDavUsernameRequired',
}

const STATUS_MESSAGE_KEYS: Partial<Record<WebDavSyncPhase, NewTabMessageKey>> = {
  connecting: 'webDavConnecting',
  fetching: 'webDavFetching',
  saving: 'webDavSaving',
  uploading: 'webDavUploading',
}

const SYNC_STATUS_MESSAGE_KEYS: Partial<Record<WebDavSyncStatus, NewTabMessageKey>> = {
  disabled: 'webDavStatusDisabled',
  pending: 'webDavStatusPending',
  syncing: 'webDavChecking',
  success: 'webDavStatusSuccess',
  unconfigured: 'webDavStatusUnconfigured',
}

export function useWebDavSync(
  environment: NewTabEnvironment,
  config: WebDavLocalConfigController,
): WebDavSyncController {
  const phase = ref<WebDavSyncPhase>('idle')
  const failureReason = ref<WebDavSyncFailureReason>()
  const pendingConnection = ref<WebDavConnectionInput>()
  const pendingEtag = ref<string>()
  const pendingRemote = ref<PortableConfig>()
  const conflictState = shallowRef<WebDavConflictSnapshot>()
  const remoteMissingBindingState = shallowRef<WebDavConflictBinding>()
  const lastOperationSucceeded = ref(false)
  const coordinator = createWebDavSyncCoordinator({
    environment,
    store: {
      readLatest: config.readLatestConfig,
      update: config.updateWebDavConfig,
    },
  })

  let automaticCheckStarted = false
  let operationSequence = 0
  let uiGeneration = 0

  const busy = computed(() => {
    return phase.value === 'connecting'
      || phase.value === 'uploading'
      || phase.value === 'fetching'
      || phase.value === 'saving'
  })
  const pendingChoice = computed(() => {
    return phase.value === 'awaiting-create'
      || phase.value === 'awaiting-remote'
      || phase.value === 'awaiting-choice'
  })
  const enabled = computed(() => config.sync.value?.connection.enabled ?? false)
  const failureMessageKey = computed(() => {
    return failureReason.value
      ? FAILURE_MESSAGE_KEYS[failureReason.value]
      : undefined
  })
  const pendingRemoteSummary = computed<WebDavRemoteSummary | undefined>(() => {
    const remote = pendingRemote.value
    return remote
      ? {
          customEngineCount: remote.search.customEngines.length,
          dockItemCount: remote.dock.items.length,
        }
      : undefined
  })
  const syncedConnection = computed(() => config.sync.value?.connection)
  const connected = computed(() => Boolean(syncedConnection.value))
  const conflict = computed(() => currentConflictState())
  const remoteMissingBinding = computed(() => currentRemoteMissingBinding())
  const remoteMissing = computed(() => Boolean(remoteMissingBinding.value))
  const syncStatus = computed<WebDavSyncStatus>(() => {
    if (busy.value) {
      return 'syncing'
    }
    const sync = config.sync.value
    if (!sync) {
      return failureReason.value
        ? statusFromFailure(failureReason.value)
        : 'unconfigured'
    }
    if (!sync.connection.enabled) {
      return 'disabled'
    }
    if (currentConflictState()) {
      return 'conflict'
    }
    if (currentRemoteMissingState()) {
      return 'remote-missing'
    }
    if (failureReason.value) {
      return statusFromFailure(failureReason.value)
    }
    if (sync.baseline.dirty) {
      return 'pending'
    }
    return lastOperationSucceeded.value
      ? 'success'
      : 'idle'
  })
  const statusMessageKey = computed(() => {
    return failureReason.value
      ? undefined
      : phase.value === 'fetching' && config.sync.value
        ? 'webDavChecking'
        : STATUS_MESSAGE_KEYS[phase.value]
          ?? SYNC_STATUS_MESSAGE_KEYS[syncStatus.value]
  })

  const stopSyncBindingWatch = watch(
    () => config.sync.value,
    (sync, previousSync) => {
      const currentBinding = sync
        ? createWebDavSyncBinding(sync)
        : undefined
      const previousBinding = previousSync
        ? createWebDavSyncBinding(previousSync)
        : undefined
      const enabledChanged = sync?.connection.enabled
        !== previousSync?.connection.enabled
      if (
        !enabledChanged
        && areWebDavSyncBindingsEqual(currentBinding, previousBinding)
      ) {
        return
      }
      invalidateGenerationBoundUiState()
    },
    { immediate: true },
  )

  const stopAutomaticCheck = watch(
    config.canEditConfig,
    (ready) => {
      if (!ready || automaticCheckStarted) {
        return
      }
      automaticCheckStarted = true
      void runCoordinatorOperation(() => coordinator.checkOnOpen())
    },
    { immediate: true },
  )

  const stopPortableSubscription = config.subscribePortableConfigSaved(() => {
    if (!config.sync.value?.connection.enabled) {
      return
    }
    void runCoordinatorOperation(() => coordinator.syncNow())
  })

  onBeforeUnmount(() => {
    stopAutomaticCheck()
    stopSyncBindingWatch()
    stopPortableSubscription()
  })

  async function connect(input: WebDavConnectionInput) {
    if (
      busy.value
      || pendingChoice.value
      || syncedConnection.value
      || !config.canEditConfig.value
    ) {
      return
    }

    const generation = uiGeneration
    clearConnectionUiState()
    failureReason.value = undefined
    lastOperationSucceeded.value = false
    const validation = validateWebDavConnectionInput(input)
    if (!validation.valid) {
      failureReason.value = validation.error
      return
    }

    const connection = validation.value
    clearPending()
    phase.value = 'connecting'

    let granted = false
    try {
      granted = await environment.requestWebDavOriginPermission(connection.directoryUrl)
    }
    catch {
      granted = false
    }
    if (generation !== uiGeneration) {
      return
    }
    if (!granted) {
      fail('permission-denied')
      return
    }

    let remote: WebDavReadResult
    try {
      remote = await environment.readWebDavConfig(connection)
    }
    catch {
      fail('network')
      return
    }
    if (generation !== uiGeneration) {
      return
    }

    if (remote.status === 'failure') {
      fail(remote.reason)
      return
    }
    if (remote.status === 'not-modified') {
      fail('server')
      return
    }

    pendingConnection.value = connection
    if (remote.status === 'missing') {
      phase.value = 'awaiting-create'
      return
    }

    pendingEtag.value = remote.etag
    pendingRemote.value = remote.document
    phase.value = config.hasLocalPortableConfig.value
      ? 'awaiting-choice'
      : 'awaiting-remote'
  }

  async function uploadLocal() {
    const connection = pendingConnection.value
    const currentPhase = phase.value
    if (
      !connection
      || (currentPhase !== 'awaiting-create' && currentPhase !== 'awaiting-choice')
      || !config.canEditConfig.value
    ) {
      return
    }

    failureReason.value = undefined
    const generation = uiGeneration
    const portable = config.capturePortableConfig()
    const precondition = currentPhase === 'awaiting-create' || !pendingEtag.value
      ? { kind: 'create' as const }
      : {
          kind: 'replace' as const,
          etag: pendingEtag.value,
        }
    phase.value = 'uploading'

    let written: WebDavWriteResult
    try {
      written = await environment.writeWebDavConfig({
        ...connection,
        document: portable,
        precondition,
      })
    }
    catch {
      fail('network')
      return
    }
    if (generation !== uiGeneration) {
      return
    }

    if (written.status === 'failure') {
      fail(written.reason)
      return
    }

    phase.value = 'saving'
    const saved = await saveConnection(connection, {
      etag: written.etag,
      checkedAt: environment.now().toISOString(),
      dirty: false,
    }, undefined, undefined, portable)
    if (saved !== 'saved') {
      fail(saved === 'conflict'
        ? 'conflict'
        : 'storage-failed')
      return
    }

    clearPending()
    clearConnectionUiState()
    phase.value = 'idle'
    lastOperationSucceeded.value = true
  }

  async function useRemote() {
    const connection = pendingConnection.value
    const currentPhase = phase.value
    if (
      !connection
      || (currentPhase !== 'awaiting-remote' && currentPhase !== 'awaiting-choice')
      || !config.canEditConfig.value
    ) {
      return
    }

    failureReason.value = undefined
    if (
      currentPhase === 'awaiting-remote'
      && config.hasLocalPortableConfig.value
    ) {
      phase.value = 'awaiting-choice'
      return
    }
    const expectedPortable = config.capturePortableConfig()
    const generation = uiGeneration
    phase.value = 'fetching'

    let remote: WebDavReadResult
    try {
      remote = await environment.readWebDavConfig(connection)
    }
    catch {
      fail('network')
      return
    }
    if (generation !== uiGeneration) {
      return
    }

    if (remote.status === 'missing') {
      fail('remote-changed')
      return
    }
    if (remote.status === 'failure') {
      fail(remote.reason)
      return
    }
    if (remote.status === 'not-modified') {
      fail('server')
      return
    }

    phase.value = 'saving'
    const saved = await saveConnection(
      connection,
      {
        etag: remote.etag,
        checkedAt: environment.now().toISOString(),
        dirty: false,
      },
      remote.document,
      expectedPortable,
    )
    if (saved === 'conflict') {
      phase.value = 'awaiting-choice'
      failureReason.value = 'local-changed'
      return
    }
    if (saved !== 'saved') {
      fail('storage-failed')
      return
    }

    clearPending()
    clearConnectionUiState()
    phase.value = 'idle'
    lastOperationSucceeded.value = true
  }

  function cancelPending() {
    if (!pendingChoice.value) {
      return
    }

    clearPending()
    failureReason.value = undefined
    phase.value = 'idle'
  }

  async function setEnabled(nextEnabled: boolean) {
    if (
      !syncedConnection.value
      || busy.value
      || !config.canEditConfig.value
    ) {
      return
    }

    failureReason.value = undefined
    phase.value = 'saving'
    const saved = await config.setWebDavEnabled(nextEnabled)
    phase.value = 'idle'
    if (!saved) {
      failureReason.value = 'storage-failed'
      lastOperationSucceeded.value = false
    }
  }

  async function disconnect() {
    if (
      !syncedConnection.value
      || busy.value
      || !config.canEditConfig.value
    ) {
      return
    }

    failureReason.value = undefined
    phase.value = 'saving'
    const saved = await config.disconnectWebDav()
    phase.value = 'idle'
    if (!saved) {
      failureReason.value = 'storage-failed'
      lastOperationSucceeded.value = false
      return
    }

    clearPending()
    clearConnectionUiState()
    lastOperationSucceeded.value = false
  }

  async function manualSync() {
    if (
      !syncedConnection.value
      || !enabled.value
      || busy.value
      || !config.canEditConfig.value
    ) {
      return
    }

    await runCoordinatorOperation(() => coordinator.syncNow())
  }

  async function resolveConflictLocal() {
    const currentConflict = conflict.value
    if (
      !currentConflict
      || !enabled.value
      || busy.value
      || !config.canEditConfig.value
    ) {
      return
    }

    await runCoordinatorOperation(() => {
      return coordinator.resolveConflictWithLocal(currentConflict)
    })
  }

  async function resolveConflictRemote() {
    const currentConflict = conflict.value
    if (
      !currentConflict
      || !enabled.value
      || busy.value
      || !config.canEditConfig.value
    ) {
      return
    }

    await runCoordinatorOperation(() => {
      return coordinator.resolveConflictWithRemote(currentConflict)
    })
  }

  async function recreateRemote(binding: WebDavConflictBinding) {
    const displayedBinding = currentRemoteMissingBinding()
    if (
      !displayedBinding
      || !areWebDavSyncBindingsEqual(binding, displayedBinding)
      || !enabled.value
      || busy.value
      || !config.canEditConfig.value
    ) {
      return
    }

    await runCoordinatorOperation(() => coordinator.recreateRemote(binding))
  }

  async function saveConnection(
    connection: WebDavConnectionInput,
    baseline: LocalSyncBaseline,
    portable?: PortableConfig,
    expectedPortable?: PortableConfig,
    uploadedPortable?: PortableConfig,
  ): Promise<WebDavConnectionSaveResult> {
    return config.saveWebDavConnection(
      {
        ...connection,
        enabled: true,
      },
      baseline,
      portable,
      expectedPortable,
      uploadedPortable,
    )
  }

  function fail(reason: WebDavSyncFailureReason) {
    clearPending()
    phase.value = 'idle'
    failureReason.value = reason
    lastOperationSucceeded.value = false
  }

  function clearPending() {
    pendingConnection.value = undefined
    pendingEtag.value = undefined
    pendingRemote.value = undefined
  }

  function clearBoundUiState() {
    conflictState.value = undefined
    remoteMissingBindingState.value = undefined
  }

  function clearConnectionUiState() {
    clearBoundUiState()
    failureReason.value = undefined
    clearPending()
  }

  function invalidateGenerationBoundUiState() {
    uiGeneration += 1
    clearConnectionUiState()
    phase.value = 'idle'
    lastOperationSucceeded.value = false
  }

  function isBoundStateCurrent(binding: WebDavConflictBinding): boolean {
    const sync = config.sync.value
    return Boolean(
      sync
      && isWebDavSyncBindingCurrent(binding, sync),
    )
  }

  function currentConflictState(): WebDavConflictSnapshot | undefined {
    const current = conflictState.value
    return current && isBoundStateCurrent(current.binding)
      ? current
      : undefined
  }

  function currentRemoteMissingState(): boolean {
    return Boolean(currentRemoteMissingBinding())
  }

  function currentRemoteMissingBinding(): WebDavConflictBinding | undefined {
    const binding = remoteMissingBindingState.value
    return binding && isBoundStateCurrent(binding)
      ? binding
      : undefined
  }

  function captureSyncBinding(): WebDavConflictBinding | undefined {
    const sync = config.sync.value
    return sync
      ? createWebDavSyncBinding(sync)
      : undefined
  }

  async function runCoordinatorOperation(
    operation: () => Promise<WebDavSyncRunOutcome>,
  ) {
    const sequence = ++operationSequence
    const invocationBinding = captureSyncBinding()
    failureReason.value = undefined
    phase.value = 'fetching'

    let outcome: WebDavSyncRunOutcome
    try {
      outcome = await operation()
    }
    catch {
      outcome = {
        status: 'failure',
        reason: 'network',
      }
    }
    if (sequence !== operationSequence) {
      return
    }
    if (!isOutcomeApplicable(outcome, invocationBinding)) {
      phase.value = 'idle'
      return
    }
    applyCoordinatorOutcome(outcome)
  }

  function isOutcomeApplicable(
    outcome: WebDavSyncRunOutcome,
    invocationBinding: WebDavConflictBinding | undefined,
  ): boolean {
    if (outcome.status === 'skipped') {
      return true
    }
    const binding = getOutcomeBinding(outcome)
    const currentBinding = captureSyncBinding()
    if (binding) {
      return Boolean(
        currentBinding
        && areWebDavSyncBindingsEqual(binding, currentBinding),
      )
    }
    if (outcome.status === 'failure' && outcome.reason === 'storage-failed') {
      return true
    }
    return !currentBinding && !invocationBinding
  }

  function getOutcomeBinding(
    outcome: Exclude<WebDavSyncRunOutcome, { status: 'skipped' }>,
  ): WebDavConflictBinding | undefined {
    if (outcome.status === 'conflict') {
      return outcome.conflict.binding
    }
    return outcome.binding
  }

  function applyCoordinatorOutcome(outcome: WebDavSyncRunOutcome) {
    phase.value = 'idle'
    if (outcome.status === 'success') {
      clearBoundUiState()
      failureReason.value = undefined
      lastOperationSucceeded.value = true
      return
    }
    if (outcome.status === 'conflict') {
      conflictState.value = isBoundStateCurrent(outcome.conflict.binding)
        ? outcome.conflict
        : undefined
      remoteMissingBindingState.value = undefined
      failureReason.value = undefined
      lastOperationSucceeded.value = false
      return
    }
    if (outcome.status === 'remote-missing') {
      conflictState.value = undefined
      remoteMissingBindingState.value = outcome.binding
      failureReason.value = undefined
      lastOperationSucceeded.value = false
      return
    }
    if (outcome.status === 'failure') {
      failureReason.value = outcome.reason === 'permission-denied'
        ? 'sync-permission-denied'
        : outcome.reason
      lastOperationSucceeded.value = false
      return
    }
    if (
      outcome.status === 'skipped'
      && outcome.reason !== 'fresh'
    ) {
      failureReason.value = undefined
      lastOperationSucceeded.value = false
    }
    else if (
      outcome.status === 'skipped'
      && outcome.reason === 'fresh'
    ) {
      failureReason.value = undefined
      lastOperationSucceeded.value = true
    }
  }

  return {
    busy,
    cancelPending,
    connected,
    connect,
    conflict,
    disconnect,
    enabled,
    failureMessageKey,
    manualSync,
    phase,
    pendingRemoteSummary,
    recreateRemote,
    remoteMissing,
    remoteMissingBinding,
    resolveConflictLocal,
    resolveConflictRemote,
    setEnabled,
    statusMessageKey,
    syncStatus,
    uploadLocal,
    useRemote,
  }
}

function statusFromFailure(
  reason: WebDavSyncFailureReason,
): WebDavSyncStatus {
  if (reason === 'network' || reason === 'timeout') {
    return 'offline'
  }
  if (reason === 'authentication') {
    return 'authentication-failed'
  }
  if (
    reason === 'forbidden'
    || reason === 'permission-denied'
    || reason === 'sync-permission-denied'
  ) {
    return 'permission-failed'
  }
  if (
    reason === 'invalid-document'
    || reason === 'invalid-etag'
    || reason === 'invalid-json'
    || reason === 'unsupported-etag'
    || reason === 'unsupported-format'
    || reason === 'unsupported-version'
  ) {
    return 'invalid-remote'
  }
  if (reason === 'conflict') {
    return 'conflict'
  }
  if (reason === 'remote-missing') {
    return 'remote-missing'
  }
  if (reason === 'storage-failed') {
    return 'storage-failed'
  }
  return 'failed'
}
