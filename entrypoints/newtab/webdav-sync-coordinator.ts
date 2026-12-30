import type {
  LocalConfig,
  LocalConfigSnapshotResult,
} from './config'
import type { NewTabEnvironment } from './environment'
import type {
  LocalSyncConfig,
  PortableConfig,
} from './portable-config'
import type {
  WebDavFailureReason,
  WebDavReadResult,
  WebDavWritePrecondition,
  WebDavWriteResult,
} from './webdav-client'

import {
  arePortableConfigsEqual,
  createLocalSyncBaseline,
  createPortableConfig,
} from './portable-config'

export const WEBDAV_SYNC_CHECK_INTERVAL_MS = 5 * 60 * 1000
export const WEBDAV_AUTO_CHECK_COALESCE_MS = 30 * 1000
const MAX_SYNC_CONTEXT_RETRIES = 3

export interface WebDavConflictBinding {
  baselineEtag: string
  checkedAt: string
  connectionId: string
}

export interface WebDavConflictSnapshot {
  binding: WebDavConflictBinding
  local: PortableConfig
  remote: PortableConfig
  remoteEtag: string
}

export type WebDavContinuousFailureReason
  = | WebDavFailureReason
    | 'permission-denied'
    | 'storage-failed'

export type WebDavSyncRunOutcome
  = | {
    status: 'skipped'
    reason: 'coalesced' | 'connection-changed' | 'disabled' | 'fresh' | 'invalid-local' | 'not-configured'
  }
  | { status: 'success', kind: 'applied' | 'not-modified' | 'pushed' | 'recreated', binding: WebDavConflictBinding }
  | { status: 'conflict', conflict: WebDavConflictSnapshot }
  | { status: 'remote-missing', binding: WebDavConflictBinding }
  | { status: 'failure', reason: WebDavContinuousFailureReason, binding?: WebDavConflictBinding }

type UnboundWebDavSyncOutcome
  = | { status: 'success', kind: 'applied' | 'not-modified' | 'pushed' | 'recreated' }
    | { status: 'remote-missing' }
    | { status: 'failure', reason: WebDavContinuousFailureReason, binding?: WebDavConflictBinding }

export interface WebDavSyncConfigStore {
  readLatest: () => Promise<LocalConfigSnapshotResult>
  update: (
    update: (config: LocalConfig) => LocalConfig | undefined,
  ) => Promise<'blocked' | 'unavailable' | 'unchanged' | 'written'>
}

export interface WebDavSyncCoordinator {
  checkOnOpen: () => Promise<WebDavSyncRunOutcome>
  recreateRemote: (
    binding: WebDavConflictBinding,
  ) => Promise<WebDavSyncRunOutcome>
  resolveConflictWithLocal: (
    conflict: WebDavConflictSnapshot,
  ) => Promise<WebDavSyncRunOutcome>
  resolveConflictWithRemote: (
    conflict: WebDavConflictSnapshot,
  ) => Promise<WebDavSyncRunOutcome>
  syncNow: () => Promise<WebDavSyncRunOutcome>
}

export interface WebDavSyncCoordinatorOptions {
  environment: NewTabEnvironment
  store: WebDavSyncConfigStore
}

interface ActiveSyncContext {
  config: LocalConfig
  sync: LocalSyncConfig
}

type ExpectedSyncResult
  = | { status: 'ready', context: ActiveSyncContext }
    | { status: 'changed' }
    | { status: 'outcome', outcome: WebDavSyncRunOutcome }

type AutomaticAttemptResult = 'changed' | 'disabled' | 'failed' | 'marked'
type UploadBaselineResult
  = | { status: 'saved', sync: LocalSyncConfig }
    | { status: 'changed' | 'failed' }

export function createWebDavSyncCoordinator(
  options: WebDavSyncCoordinatorOptions,
): WebDavSyncCoordinator {
  const { environment, store } = options

  async function checkOnOpen(): Promise<WebDavSyncRunOutcome> {
    return environment.withWebDavSyncLock(() => runLockedSync(true, 0))
  }

  async function syncNow(): Promise<WebDavSyncRunOutcome> {
    return environment.withWebDavSyncLock(() => runLockedSync(false, 0))
  }

  async function resolveConflictWithLocal(
    conflict: WebDavConflictSnapshot,
  ): Promise<WebDavSyncRunOutcome> {
    return environment.withWebDavSyncLock(async () => {
      const context = await readActiveSyncContext()
      if (context.status === 'outcome') {
        return context.outcome
      }
      if (!isWebDavSyncBindingCurrent(conflict.binding, context.sync)) {
        return refreshConflictFromCurrentRemote(context.sync, 0)
      }

      return uploadSnapshot(
        context.sync,
        toPortableConfig(context.config),
        {
          kind: 'replace',
          etag: conflict.remoteEtag,
        },
        'pushed',
        () => retryConflictRefresh(0),
      )
    })
  }

  async function resolveConflictWithRemote(
    conflict: WebDavConflictSnapshot,
  ): Promise<WebDavSyncRunOutcome> {
    return environment.withWebDavSyncLock(async () => {
      const context = await readActiveSyncContext()
      if (context.status === 'outcome') {
        return context.outcome
      }
      if (!isWebDavSyncBindingCurrent(conflict.binding, context.sync)) {
        return refreshConflictFromCurrentRemote(context.sync, 0)
      }

      let checked: WebDavReadResult | undefined
      let requestFailed = false
      try {
        checked = await environment.readWebDavConfig(context.sync.connection, {
          ifNoneMatch: conflict.remoteEtag,
        })
      }
      catch {
        requestFailed = true
      }

      const current = await revalidateExpectedSync(context.sync)
      if (current.status === 'outcome') {
        return current.outcome
      }
      if (current.status === 'changed') {
        return retryConflictRefresh(0)
      }
      if (requestFailed || !checked) {
        return bindSyncOutcome(current.context.sync, {
          status: 'failure',
          reason: 'network',
        })
      }

      if (checked.status === 'missing') {
        return bindSyncOutcome(current.context.sync, {
          status: 'remote-missing',
        })
      }
      if (checked.status === 'failure') {
        return bindSyncOutcome(current.context.sync, {
          status: 'failure',
          reason: checked.reason,
        })
      }
      if (checked.status === 'found') {
        return conflictWithLatestLocal(
          checked,
          current.context.sync,
          () => retryConflictRefresh(0),
        )
      }

      return applyRemoteSnapshot(
        current.context.sync,
        conflict.local,
        conflict.remote,
        checked.etag,
        () => retryConflictRefresh(0),
      )
    })
  }

  async function recreateRemote(
    expectedBinding: WebDavConflictBinding,
  ): Promise<WebDavSyncRunOutcome> {
    return environment.withWebDavSyncLock(async () => {
      const context = await readActiveSyncContext()
      if (context.status === 'outcome') {
        return context.outcome
      }
      if (!isWebDavSyncBindingCurrent(expectedBinding, context.sync)) {
        return refreshConflictFromCurrentRemote(context.sync, 0)
      }

      return uploadSnapshot(
        context.sync,
        toPortableConfig(context.config),
        {
          kind: 'create',
        },
        'recreated',
        () => retryConflictRefresh(0),
      )
    })
  }

  async function runLockedSync(
    automatic: boolean,
    attempt: number,
  ): Promise<WebDavSyncRunOutcome> {
    const snapshot = await store.readLatest()
    const storageFailure = snapshotFailureOutcome(snapshot)
    if (storageFailure) {
      return storageFailure
    }
    if (snapshot.status === 'missing') {
      return {
        status: 'skipped',
        reason: 'not-configured',
      }
    }
    if (snapshot.status !== 'available') {
      return {
        status: 'skipped',
        reason: 'invalid-local',
      }
    }

    const sync = snapshot.config.sync
    if (!sync) {
      return {
        status: 'skipped',
        reason: 'not-configured',
      }
    }
    if (!sync.connection.enabled) {
      return {
        status: 'skipped',
        reason: 'disabled',
      }
    }
    if (
      automatic
      && environment.now().getTime() - Date.parse(sync.baseline.checkedAt)
      < WEBDAV_SYNC_CHECK_INTERVAL_MS
    ) {
      return {
        status: 'skipped',
        reason: 'fresh',
      }
    }
    if (automatic) {
      const now = environment.now()
      const attemptedAt = sync.baseline.autoCheckAttemptedAt
      if (
        attemptedAt
        && now.getTime() - Date.parse(attemptedAt)
        < WEBDAV_AUTO_CHECK_COALESCE_MS
      ) {
        return {
          status: 'skipped',
          reason: 'coalesced',
        }
      }
      const marked = await markAutomaticCheckAttempt(sync)
      if (marked === 'disabled') {
        return {
          status: 'skipped',
          reason: 'disabled',
        }
      }
      if (marked === 'changed') {
        return retryLockedSync(automatic, attempt + 1)
      }
      if (marked === 'failed') {
        return bindSyncOutcome(sync, {
          status: 'failure',
          reason: 'storage-failed',
        })
      }
    }

    const permission = await environment.hasWebDavOriginPermission(
      sync.connection.directoryUrl,
    )
    const permissionContext = await revalidateExpectedSync(sync)
    if (permissionContext.status === 'outcome') {
      return permissionContext.outcome
    }
    if (permissionContext.status === 'changed') {
      return retryLockedSync(automatic, attempt + 1)
    }
    if (!permission) {
      return bindSyncOutcome(permissionContext.context.sync, {
        status: 'failure',
        reason: 'permission-denied',
      })
    }

    const active = permissionContext.context
    let remote: WebDavReadResult | undefined
    let requestFailed = false
    try {
      remote = await environment.readWebDavConfig(active.sync.connection, {
        ifNoneMatch: active.sync.baseline.etag,
      })
    }
    catch {
      requestFailed = true
    }

    const afterRequest = await revalidateExpectedSync(active.sync)
    if (afterRequest.status === 'outcome') {
      return afterRequest.outcome
    }
    if (afterRequest.status === 'changed') {
      return retryLockedSync(automatic, attempt + 1)
    }
    if (requestFailed || !remote) {
      return bindSyncOutcome(active.sync, {
        status: 'failure',
        reason: 'network',
      })
    }

    const current = afterRequest.context
    const retry = () => retryLockedSync(automatic, attempt + 1)
    if (remote.status === 'failure') {
      return bindSyncOutcome(current.sync, {
        status: 'failure',
        reason: remote.reason,
      })
    }
    if (remote.status === 'missing') {
      return bindSyncOutcome(current.sync, {
        status: 'remote-missing',
      })
    }
    if (remote.status === 'found') {
      return handleRemoteChanged(current.config, remote, retry)
    }

    if (current.sync.baseline.dirty) {
      return pushLocalSnapshot(
        current.sync,
        current.config,
        remote.etag,
        retry,
      )
    }

    return refreshUnchangedBaseline(current.sync, remote.etag, retry)
  }

  async function refreshUnchangedBaseline(
    expectedSync: LocalSyncConfig,
    etag: string,
    retry: () => Promise<WebDavSyncRunOutcome>,
  ): Promise<WebDavSyncRunOutcome> {
    let updated = false
    let contextChanged = false
    let resultingSync: LocalSyncConfig | undefined
    const result = await store.update((current) => {
      if (
        !current.sync
        || !current.sync.connection.enabled
        || !matchesSyncGeneration(current.sync, expectedSync)
      ) {
        contextChanged = true
        return undefined
      }
      updated = true
      const baseline = createLocalSyncBaseline({
        etag,
        checkedAt: environment.now().toISOString(),
        dirty: current.sync.baseline.dirty,
      })
      resultingSync = {
        ...current.sync,
        baseline,
      }
      return {
        ...current,
        sync: {
          ...current.sync,
          baseline,
        },
      }
    })
    if (contextChanged) {
      return retry()
    }
    if (result === 'unavailable' || result === 'blocked') {
      return bindSyncOutcome(expectedSync, {
        status: 'failure',
        reason: 'storage-failed',
      })
    }
    return updated && resultingSync && (result === 'written' || result === 'unchanged')
      ? bindSyncOutcome(resultingSync, {
          status: 'success',
          kind: 'not-modified',
        })
      : bindSyncOutcome(expectedSync, {
          status: 'failure',
          reason: 'storage-failed',
        })
  }

  async function markAutomaticCheckAttempt(
    expectedSync: LocalSyncConfig,
  ): Promise<AutomaticAttemptResult> {
    let marked = false
    let changed = false
    let disabled = false
    const result = await store.update((current) => {
      if (
        !current.sync
        || !matchesSyncGeneration(current.sync, expectedSync)
      ) {
        changed = true
        return undefined
      }
      if (!current.sync.connection.enabled) {
        disabled = true
        return undefined
      }
      marked = true
      return {
        ...current,
        sync: {
          ...current.sync,
          baseline: createLocalSyncBaseline({
            etag: current.sync.baseline.etag,
            checkedAt: current.sync.baseline.checkedAt,
            dirty: current.sync.baseline.dirty,
            autoCheckAttemptedAt: environment.now().toISOString(),
          }),
        },
      }
    })
    if (result === 'unavailable' || result === 'blocked') {
      return 'failed'
    }
    if (disabled) {
      return 'disabled'
    }
    if (changed) {
      return 'changed'
    }
    return marked && (result === 'written' || result === 'unchanged')
      ? 'marked'
      : 'failed'
  }

  async function handleRemoteChanged(
    config: LocalConfig,
    remote: Extract<WebDavReadResult, { status: 'found' }>,
    retry: () => Promise<WebDavSyncRunOutcome>,
  ): Promise<WebDavSyncRunOutcome> {
    const sync = config.sync
    if (!sync) {
      return {
        status: 'skipped',
        reason: 'not-configured',
      }
    }

    if (sync.baseline.dirty === true) {
      return conflictWithLatestLocal(remote, sync, retry)
    }

    return applyRemoteSnapshot(
      sync,
      toPortableConfig(config),
      remote.document,
      remote.etag,
      retry,
    )
  }

  async function conflictWithLatestLocal(
    remote: Extract<WebDavReadResult, { status: 'found' }>,
    expectedSync: LocalSyncConfig,
    retry: () => Promise<WebDavSyncRunOutcome>,
  ): Promise<WebDavSyncRunOutcome> {
    const snapshot = await store.readLatest()
    const storageFailure = snapshotFailureOutcome(snapshot)
    if (storageFailure) {
      return bindSyncOutcome(expectedSync, storageFailure)
    }
    if (snapshot.status !== 'available') {
      return {
        status: 'skipped',
        reason: 'invalid-local',
      }
    }
    const latest = snapshot.config
    if (!latest.sync) {
      return {
        status: 'skipped',
        reason: 'not-configured',
      }
    }
    if (!latest.sync.connection.enabled) {
      return {
        status: 'skipped',
        reason: 'disabled',
      }
    }
    if (!matchesSyncGeneration(latest.sync, expectedSync)) {
      return retry()
    }
    return {
      status: 'conflict',
      conflict: {
        binding: createWebDavSyncBinding(latest.sync),
        local: toPortableConfig(latest),
        remote: remote.document,
        remoteEtag: remote.etag,
      },
    }
  }

  async function pushLocalSnapshot(
    sync: LocalSyncConfig,
    config: LocalConfig,
    expectedRemoteEtag: string,
    retry: () => Promise<WebDavSyncRunOutcome>,
  ): Promise<WebDavSyncRunOutcome> {
    return uploadSnapshot(
      sync,
      toPortableConfig(config),
      {
        kind: 'replace',
        etag: expectedRemoteEtag,
      },
      'pushed',
      retry,
    )
  }

  async function uploadSnapshot(
    sync: LocalSyncConfig,
    uploaded: PortableConfig,
    precondition: WebDavWritePrecondition,
    successKind: 'pushed' | 'recreated',
    retry: () => Promise<WebDavSyncRunOutcome>,
  ): Promise<WebDavSyncRunOutcome> {
    let written: WebDavWriteResult | undefined
    let writeFailed = false
    try {
      written = await environment.writeWebDavConfig({
        ...sync.connection,
        document: uploaded,
        precondition,
      })
    }
    catch {
      writeFailed = true
    }

    const afterWrite = await revalidateExpectedSync(sync)
    if (afterWrite.status === 'outcome') {
      return afterWrite.outcome
    }
    if (afterWrite.status === 'changed') {
      return retry()
    }
    if (writeFailed || !written) {
      return bindSyncOutcome(sync, {
        status: 'failure',
        reason: 'network',
      })
    }

    if (written.status === 'failure') {
      if (
        written.reason === 'conflict'
        || written.reason === 'precondition-failed'
      ) {
        return refreshConflictFromCurrentRemote(sync, 0)
      }
      if (written.reason === 'remote-missing') {
        return bindSyncOutcome(sync, {
          status: 'remote-missing',
        })
      }
      return bindSyncOutcome(sync, {
        status: 'failure',
        reason: written.reason,
      })
    }

    const persisted = await persistUploadedBaseline(sync, uploaded, written.etag)
    if (persisted.status === 'changed') {
      return retry()
    }
    return persisted.status === 'saved'
      ? bindSyncOutcome(persisted.sync, {
          status: 'success',
          kind: successKind,
        })
      : bindSyncOutcome(sync, {
          status: 'failure',
          reason: 'storage-failed',
        })
  }

  async function persistUploadedBaseline(
    expectedSync: LocalSyncConfig,
    uploaded: PortableConfig,
    etag: string,
  ): Promise<UploadBaselineResult> {
    let contextChanged = false
    let updated = false
    let resultingSync: LocalSyncConfig | undefined
    const result = await store.update((current) => {
      if (
        !current.sync
        || !current.sync.connection.enabled
        || !matchesSyncGeneration(current.sync, expectedSync)
      ) {
        contextChanged = true
        return undefined
      }
      updated = true
      const localChangedDuringSync = !arePortableConfigsEqual(
        toPortableConfig(current),
        uploaded,
      )
      const baseline = createLocalSyncBaseline({
        etag,
        checkedAt: environment.now().toISOString(),
        dirty: localChangedDuringSync,
      })
      resultingSync = {
        ...current.sync,
        baseline,
      }
      return {
        ...current,
        sync: {
          ...current.sync,
          baseline,
        },
      }
    })
    if (contextChanged) {
      return { status: 'changed' }
    }
    if (result === 'unavailable' || result === 'blocked') {
      return { status: 'failed' }
    }
    return updated && resultingSync && (result === 'written' || result === 'unchanged')
      ? {
          status: 'saved',
          sync: resultingSync,
        }
      : { status: 'failed' }
  }

  async function applyRemoteSnapshot(
    expectedSync: LocalSyncConfig,
    expectedLocal: PortableConfig,
    remote: PortableConfig,
    etag: string,
    retry: () => Promise<WebDavSyncRunOutcome>,
  ): Promise<WebDavSyncRunOutcome> {
    let applied = false
    let contextChanged = false
    let resultingSync: LocalSyncConfig | undefined
    const result = await store.update((current) => {
      if (
        !current.sync
        || !current.sync.connection.enabled
        || !matchesSyncGeneration(current.sync, expectedSync)
      ) {
        contextChanged = true
        return undefined
      }
      if (
        !arePortableConfigsEqual(
          toPortableConfig(current),
          expectedLocal,
        )
      ) {
        return undefined
      }

      applied = true
      const baseline = createLocalSyncBaseline({
        etag,
        checkedAt: environment.now().toISOString(),
        dirty: false,
      })
      resultingSync = {
        ...current.sync,
        baseline,
      }
      return {
        ...current,
        search: {
          defaultEngine: remote.search.defaultEngine,
          customEngines: remote.search.customEngines,
        },
        dock: {
          items: remote.dock.items,
        },
        sync: {
          ...current.sync,
          baseline,
        },
      }
    })

    if (result === 'unavailable' || result === 'blocked') {
      return bindSyncOutcome(expectedSync, {
        status: 'failure',
        reason: 'storage-failed',
      })
    }
    if (applied && resultingSync && (result === 'written' || result === 'unchanged')) {
      return bindSyncOutcome(resultingSync, {
        status: 'success',
        kind: 'applied',
      })
    }
    if (contextChanged) {
      return retry()
    }
    return conflictWithLatestLocal(
      {
        status: 'found',
        document: remote,
        etag,
      },
      expectedSync,
      retry,
    )
  }

  async function readActiveSyncContext(
    depth = 0,
  ): Promise<
    | {
      status: 'ready'
      config: LocalConfig
      sync: LocalSyncConfig
    }
    | {
      status: 'outcome'
      outcome: WebDavSyncRunOutcome
    }
  > {
    const snapshot = await store.readLatest()
    const storageFailure = snapshotFailureOutcome(snapshot)
    if (storageFailure) {
      return {
        status: 'outcome',
        outcome: storageFailure,
      }
    }
    if (snapshot.status === 'missing') {
      return {
        status: 'outcome',
        outcome: {
          status: 'skipped',
          reason: 'not-configured',
        },
      }
    }
    if (snapshot.status !== 'available') {
      return {
        status: 'outcome',
        outcome: {
          status: 'skipped',
          reason: 'invalid-local',
        },
      }
    }
    if (!snapshot.config.sync) {
      return {
        status: 'outcome',
        outcome: {
          status: 'skipped',
          reason: 'not-configured',
        },
      }
    }
    if (!snapshot.config.sync.connection.enabled) {
      return {
        status: 'outcome',
        outcome: {
          status: 'skipped',
          reason: 'disabled',
        },
      }
    }
    const expectedSync = snapshot.config.sync
    const permission = await environment.hasWebDavOriginPermission(
      expectedSync.connection.directoryUrl,
    )
    const current = await revalidateExpectedSync(expectedSync)
    if (current.status === 'outcome') {
      return {
        status: 'outcome',
        outcome: current.outcome,
      }
    }
    if (current.status === 'changed') {
      if (depth >= MAX_SYNC_CONTEXT_RETRIES) {
        return {
          status: 'outcome',
          outcome: {
            status: 'skipped',
            reason: 'connection-changed',
          },
        }
      }
      return readActiveSyncContext(depth + 1)
    }
    if (!permission) {
      return {
        status: 'outcome',
        outcome: bindSyncOutcome(current.context.sync, {
          status: 'failure',
          reason: 'permission-denied',
        }),
      }
    }
    return {
      status: 'ready',
      config: current.context.config,
      sync: current.context.sync,
    }
  }

  async function refreshConflictFromCurrentRemote(
    sync: LocalSyncConfig,
    depth: number,
  ): Promise<WebDavSyncRunOutcome> {
    let remote: WebDavReadResult | undefined
    let requestFailed = false
    try {
      remote = await environment.readWebDavConfig(sync.connection)
    }
    catch {
      requestFailed = true
    }

    const current = await revalidateExpectedSync(sync)
    if (current.status === 'outcome') {
      return current.outcome
    }
    if (current.status === 'changed') {
      return retryConflictRefresh(depth + 1)
    }
    if (requestFailed || !remote) {
      return bindSyncOutcome(current.context.sync, {
        status: 'failure',
        reason: 'network',
      })
    }
    if (remote.status === 'missing') {
      return bindSyncOutcome(current.context.sync, {
        status: 'remote-missing',
      })
    }
    if (remote.status === 'failure') {
      return bindSyncOutcome(current.context.sync, {
        status: 'failure',
        reason: remote.reason,
      })
    }
    if (remote.status === 'not-modified') {
      return bindSyncOutcome(current.context.sync, {
        status: 'failure',
        reason: 'server',
      })
    }
    return conflictWithLatestLocal(
      remote,
      current.context.sync,
      () => retryConflictRefresh(depth + 1),
    )
  }

  async function retryConflictRefresh(
    depth: number,
  ): Promise<WebDavSyncRunOutcome> {
    if (depth > MAX_SYNC_CONTEXT_RETRIES) {
      return {
        status: 'skipped',
        reason: 'connection-changed',
      }
    }
    return refreshActiveConflict(depth)
  }

  async function refreshActiveConflict(
    depth: number,
  ): Promise<WebDavSyncRunOutcome> {
    const context = await readActiveSyncContext()
    if (context.status === 'outcome') {
      return context.outcome
    }
    return refreshConflictFromCurrentRemote(context.sync, depth)
  }

  async function revalidateExpectedSync(
    expectedSync: LocalSyncConfig,
  ): Promise<ExpectedSyncResult> {
    const snapshot = await store.readLatest()
    const storageFailure = snapshotFailureOutcome(snapshot)
    if (storageFailure) {
      return {
        status: 'outcome',
        outcome: bindSyncOutcome(expectedSync, storageFailure),
      }
    }
    if (snapshot.status === 'missing') {
      return {
        status: 'outcome',
        outcome: {
          status: 'skipped',
          reason: 'not-configured',
        },
      }
    }
    if (snapshot.status !== 'available') {
      return {
        status: 'outcome',
        outcome: {
          status: 'skipped',
          reason: 'invalid-local',
        },
      }
    }
    const current = snapshot.config
    if (!current.sync) {
      return {
        status: 'outcome',
        outcome: {
          status: 'skipped',
          reason: 'not-configured',
        },
      }
    }
    if (!current.sync.connection.enabled) {
      return {
        status: 'outcome',
        outcome: {
          status: 'skipped',
          reason: 'disabled',
        },
      }
    }
    if (!matchesSyncGeneration(current.sync, expectedSync)) {
      return { status: 'changed' }
    }
    return {
      status: 'ready',
      context: {
        config: current,
        sync: current.sync,
      },
    }
  }

  async function retryLockedSync(
    automatic: boolean,
    attempt: number,
  ): Promise<WebDavSyncRunOutcome> {
    if (attempt > MAX_SYNC_CONTEXT_RETRIES) {
      return {
        status: 'skipped',
        reason: 'connection-changed',
      }
    }
    return runLockedSync(automatic, attempt)
  }

  function isSameConnection(
    left: LocalSyncConfig,
    right: LocalSyncConfig,
  ): boolean {
    return left.connection.directoryUrl === right.connection.directoryUrl
      && left.connection.username === right.connection.username
      && left.connection.password === right.connection.password
  }

  function matchesSyncGeneration(
    current: LocalSyncConfig,
    expected: LocalSyncConfig,
  ): boolean {
    return isSameConnection(current, expected)
      && current.baseline.etag === expected.baseline.etag
      && current.baseline.checkedAt === expected.baseline.checkedAt
  }

  return {
    checkOnOpen,
    recreateRemote,
    resolveConflictWithLocal,
    resolveConflictWithRemote,
    syncNow,
  }
}

export function toPortableConfig(config: LocalConfig): PortableConfig {
  return createPortableConfig({
    defaultEngine: config.search.defaultEngine,
    customEngines: config.search.customEngines,
    dockItems: config.dock.items,
  })
}

export function createWebDavSyncBinding(
  sync: LocalSyncConfig,
): WebDavConflictBinding {
  return {
    baselineEtag: sync.baseline.etag,
    checkedAt: sync.baseline.checkedAt,
    connectionId: createConnectionIdentity(sync.connection),
  }
}

export function isWebDavSyncBindingCurrent(
  binding: WebDavConflictBinding,
  sync: LocalSyncConfig,
): boolean {
  return binding.connectionId === createConnectionIdentity(sync.connection)
    && binding.baselineEtag === sync.baseline.etag
    && binding.checkedAt === sync.baseline.checkedAt
}

export function areWebDavSyncBindingsEqual(
  left: WebDavConflictBinding | undefined,
  right: WebDavConflictBinding | undefined,
): boolean {
  return left === right
    || (
      left !== undefined
      && right !== undefined
      && left.connectionId === right.connectionId
      && left.baselineEtag === right.baselineEtag
      && left.checkedAt === right.checkedAt
    )
}

function createConnectionIdentity(
  connection: Pick<
    LocalSyncConfig['connection'],
    'directoryUrl' | 'password' | 'username'
  >,
): string {
  const bytes = new TextEncoder().encode(
    `${connection.directoryUrl}\0${connection.username}\0${connection.password}`,
  )
  let first = 0x811C9DC5
  let second = 0x9E3779B9
  for (const byte of bytes) {
    first = Math.imul(first ^ byte, 0x01000193) >>> 0
    second = Math.imul(second ^ byte, 0x85EBCA6B) >>> 0
  }
  return `v1-${first.toString(16).padStart(8, '0')}-${second.toString(16).padStart(8, '0')}`
}

function bindSyncOutcome(
  sync: LocalSyncConfig,
  outcome: UnboundWebDavSyncOutcome,
): WebDavSyncRunOutcome {
  return {
    ...outcome,
    binding: createWebDavSyncBinding(sync),
  }
}

function snapshotFailureOutcome(
  snapshot: LocalConfigSnapshotResult,
): Extract<WebDavSyncRunOutcome, { status: 'failure' }> | undefined {
  return snapshot.status === 'unavailable'
    ? {
        status: 'failure',
        reason: 'storage-failed',
      }
    : undefined
}
