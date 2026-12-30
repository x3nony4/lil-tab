import type { ComputedRef, Ref } from 'vue'
import type { NewTabEnvironment } from './environment'
import type { NewTabMessageKey } from './messages'
import type {
  LocalSyncBaseline,
  LocalSyncConfig,
  PortableConfig,
  WebDavConnectionInput,
  WebDavConnectionSaveResult,
} from './portable-config'
import type {
  WebDavFailureReason,
  WebDavReadResult,
  WebDavWriteResult,
} from './webdav-client'

import { computed, ref } from 'vue'
import { validateWebDavConnectionInput } from './portable-config'

export type WebDavSyncPhase
  = | 'awaiting-choice'
    | 'awaiting-create'
    | 'awaiting-remote'
    | 'connecting'
    | 'fetching'
    | 'idle'
    | 'saving'
    | 'uploading'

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
  saveWebDavConnection: (
    connection: LocalSyncConfig['connection'],
    baseline: LocalSyncBaseline,
    portable?: PortableConfig,
    expectedPortable?: PortableConfig,
  ) => Promise<WebDavConnectionSaveResult>
  setWebDavEnabled: (enabled: boolean) => Promise<boolean>
  sync: Ref<LocalSyncConfig | undefined>
}

export interface WebDavSyncController {
  busy: ComputedRef<boolean>
  cancelPending: () => void
  connected: ComputedRef<boolean>
  connect: (input: WebDavConnectionInput) => Promise<void>
  disconnect: () => Promise<void>
  enabled: ComputedRef<boolean>
  failureMessageKey: ComputedRef<NewTabMessageKey | undefined>
  phase: Ref<WebDavSyncPhase>
  pendingRemoteSummary: ComputedRef<WebDavRemoteSummary | undefined>
  setEnabled: (enabled: boolean) => Promise<void>
  statusMessageKey: ComputedRef<NewTabMessageKey | undefined>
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

export function useWebDavSync(
  environment: NewTabEnvironment,
  config: WebDavLocalConfigController,
): WebDavSyncController {
  const phase = ref<WebDavSyncPhase>('idle')
  const failureReason = ref<WebDavSyncFailureReason>()
  const pendingConnection = ref<WebDavConnectionInput>()
  const pendingEtag = ref<string>()
  const pendingRemote = ref<PortableConfig>()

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
  const statusMessageKey = computed(() => {
    return failureReason.value
      ? undefined
      : STATUS_MESSAGE_KEYS[phase.value]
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

  async function connect(input: WebDavConnectionInput) {
    if (
      busy.value
      || pendingChoice.value
      || syncedConnection.value
      || !config.canEditConfig.value
    ) {
      return
    }

    failureReason.value = undefined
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

    if (remote.status === 'failure') {
      fail(remote.reason)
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

    if (written.status === 'failure') {
      fail(written.reason)
      return
    }

    phase.value = 'saving'
    const saved = await saveConnection(connection, {
      etag: written.etag,
      checkedAt: environment.now().toISOString(),
    })
    if (saved !== 'saved') {
      fail(saved === 'conflict'
        ? 'conflict'
        : 'storage-failed')
      return
    }

    clearPending()
    phase.value = 'idle'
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
    phase.value = 'fetching'

    let remote: WebDavReadResult
    try {
      remote = await environment.readWebDavConfig(connection)
    }
    catch {
      fail('network')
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

    phase.value = 'saving'
    const saved = await saveConnection(
      connection,
      {
        etag: remote.etag,
        checkedAt: environment.now().toISOString(),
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
    phase.value = 'idle'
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
      return
    }

    clearPending()
  }

  async function saveConnection(
    connection: WebDavConnectionInput,
    baseline: LocalSyncBaseline,
    portable?: PortableConfig,
    expectedPortable?: PortableConfig,
  ): Promise<WebDavConnectionSaveResult> {
    return config.saveWebDavConnection(
      {
        ...connection,
        enabled: true,
      },
      baseline,
      portable,
      expectedPortable,
    )
  }

  function fail(reason: WebDavSyncFailureReason) {
    clearPending()
    phase.value = 'idle'
    failureReason.value = reason
  }

  function clearPending() {
    pendingConnection.value = undefined
    pendingEtag.value = undefined
    pendingRemote.value = undefined
  }

  return {
    busy,
    cancelPending,
    connected,
    connect,
    disconnect,
    enabled,
    failureMessageKey,
    phase,
    pendingRemoteSummary,
    setEnabled,
    statusMessageKey,
    uploadLocal,
    useRemote,
  }
}
