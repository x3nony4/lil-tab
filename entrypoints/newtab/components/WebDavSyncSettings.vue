<script setup lang="ts">
import type { NewTabMessageKey } from '../messages'
import type {
  WebDavRemoteSummary,
  WebDavSyncPhase,
  WebDavSyncStatus,
} from '../use-webdav-sync'
import type {
  WebDavConflictBinding,
  WebDavConflictSnapshot,
} from '../webdav-sync-coordinator'

import { computed, ref, watch } from 'vue'

const props = defineProps<{
  busy: boolean
  conflict: WebDavConflictSnapshot | undefined
  connected: boolean
  disabled: boolean
  enabled: boolean
  failureMessageKey: NewTabMessageKey | undefined
  getMessage: (key: NewTabMessageKey) => string
  pendingRemoteSummary: WebDavRemoteSummary | undefined
  phase: WebDavSyncPhase
  remoteMissingBinding: WebDavConflictBinding | undefined
  statusMessageKey: NewTabMessageKey | undefined
  remoteMissing: boolean
  status: WebDavSyncStatus
}>()

const emit = defineEmits<{
  cancelPending: []
  changeEnabled: [enabled: boolean]
  connect: [input: {
    directoryUrl: string
    username: string
    password: string
  }]
  disconnect: []
  manualSync: []
  recreateRemote: [binding: WebDavConflictBinding]
  resolveConflictLocal: []
  resolveConflictRemote: []
  uploadLocal: []
  useRemote: []
}>()

const directoryUrl = ref('')
const username = ref('')
const password = ref('')
const enabledInput = ref<HTMLInputElement>()
const awaitingCreate = computed(() => props.phase === 'awaiting-create')
const awaitingRemote = computed(() => props.phase === 'awaiting-remote')
const awaitingChoice = computed(() => props.phase === 'awaiting-choice')
const awaitingDecision = computed(() => {
  return awaitingCreate.value || awaitingRemote.value || awaitingChoice.value
})
const connectionFormDisabled = computed(() => {
  return props.disabled || props.busy || awaitingDecision.value
})
const failureMessage = computed(() => {
  return props.failureMessageKey
    ? props.getMessage(props.failureMessageKey)
    : ''
})
const statusMessage = computed(() => {
  return props.statusMessageKey
    ? props.getMessage(props.statusMessageKey)
    : ''
})
const syncNowDisabled = computed(() => {
  return props.disabled
    || props.busy
    || !props.enabled
    || props.remoteMissing
    || Boolean(props.conflict)
})
const conflictDecisionDisabled = computed(() => {
  return props.disabled || props.busy || !props.enabled
})

watch(() => props.connected, (connected) => {
  if (connected) {
    directoryUrl.value = ''
    username.value = ''
    password.value = ''
  }
})

watch(() => props.enabled, () => {
  if (enabledInput.value) {
    enabledInput.value.checked = props.enabled
  }
})

function submitConnection() {
  emit('connect', {
    directoryUrl: directoryUrl.value,
    username: username.value,
    password: password.value,
  })
}

function onEnabledChange(event: Event) {
  const target = event.target
  if (!(target instanceof HTMLInputElement)) {
    return
  }

  const nextEnabled = target.checked
  target.checked = props.enabled
  emit('changeEnabled', nextEnabled)
}

function recreateRemote() {
  if (props.remoteMissingBinding) {
    emit('recreateRemote', props.remoteMissingBinding)
  }
}
</script>

<template>
  <section
    class="border-t border-line py-[18px]"
    aria-labelledby="webdav-sync-title"
    :data-sync-status="props.status"
  >
    <h3
      id="webdav-sync-title"
      class="mt-0 mb-3 text-[0.86rem] font-semibold tracking-normal text-muted"
    >
      {{ props.getMessage('webDavSyncLabel') }}
    </h3>

    <template v-if="!props.connected">
      <p class="mt-0 mb-3 text-xs leading-normal text-muted">
        {{ props.getMessage('webDavConnectionDescription') }}
      </p>

      <form
        class="grid gap-3"
        :aria-label="props.getMessage('webDavConnectionForm')"
        novalidate
        @submit.prevent="submitConnection"
      >
        <div>
          <label
            for="webdav-directory-url"
            class="mb-1.5 block text-xs font-medium text-muted"
          >
            {{ props.getMessage('webDavDirectoryUrlLabel') }}
          </label>
          <input
            id="webdav-directory-url"
            v-model="directoryUrl"
            class="h-10 w-full rounded-md border border-line bg-canvas px-3 text-sm text-ink outline-none focus:border-accent disabled:cursor-not-allowed disabled:opacity-50"
            type="url"
            inputmode="url"
            :aria-label="props.getMessage('webDavDirectoryUrlLabel')"
            :placeholder="props.getMessage('webDavDirectoryUrlPlaceholder')"
            :disabled="connectionFormDisabled"
            autocomplete="off"
            spellcheck="false"
          >
        </div>

        <div>
          <label
            for="webdav-username"
            class="mb-1.5 block text-xs font-medium text-muted"
          >
            {{ props.getMessage('webDavUsernameLabel') }}
          </label>
          <input
            id="webdav-username"
            v-model="username"
            class="h-10 w-full rounded-md border border-line bg-canvas px-3 text-sm text-ink outline-none focus:border-accent disabled:cursor-not-allowed disabled:opacity-50"
            type="text"
            :aria-label="props.getMessage('webDavUsernameLabel')"
            :disabled="connectionFormDisabled"
            autocomplete="off"
            autocapitalize="none"
            spellcheck="false"
          >
        </div>

        <div>
          <label
            for="webdav-password"
            class="mb-1.5 block text-xs font-medium text-muted"
          >
            {{ props.getMessage('webDavPasswordLabel') }}
          </label>
          <input
            id="webdav-password"
            v-model="password"
            class="h-10 w-full rounded-md border border-line bg-canvas px-3 text-sm text-ink outline-none focus:border-accent disabled:cursor-not-allowed disabled:opacity-50"
            type="password"
            :aria-label="props.getMessage('webDavPasswordLabel')"
            :disabled="connectionFormDisabled"
            autocomplete="new-password"
            spellcheck="false"
          >
        </div>

        <p class="m-0 text-xs leading-normal text-muted">
          {{ props.getMessage('webDavAppPasswordAdvice') }}
        </p>

        <button
          class="h-9 cursor-pointer rounded-md border-0 bg-accent px-3.5 text-sm font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          type="submit"
          :disabled="connectionFormDisabled"
        >
          {{ props.getMessage('webDavConnect') }}
        </button>
      </form>

      <div
        v-if="awaitingCreate || awaitingRemote || awaitingChoice"
        class="mt-3 rounded-lg border border-line bg-soft p-3"
        role="group"
        :aria-label="props.getMessage('webDavSyncLabel')"
      >
        <p class="mt-0 mb-2 text-xs leading-normal text-ink">
          <template v-if="awaitingCreate">
            {{ props.getMessage('webDavRemoteMissingConfirmation') }}
          </template>
          <template v-else-if="awaitingRemote">
            {{ props.getMessage('webDavRemoteForEmptyLocal') }}
          </template>
          <template v-else>
            {{ props.getMessage('webDavLocalRemoteChoice') }}
          </template>
        </p>

        <div
          v-if="props.pendingRemoteSummary && (awaitingRemote || awaitingChoice)"
          class="mb-2 flex flex-wrap gap-x-2 gap-y-1 text-xs text-muted"
          :aria-label="props.getMessage('webDavRemoteSummary')"
        >
          <span>
            {{ props.pendingRemoteSummary.dockItemCount }}
            {{ props.getMessage('webDavDockItemCountSuffix') }}
          </span>
          <span>
            {{ props.pendingRemoteSummary.customEngineCount }}
            {{ props.getMessage('webDavCustomEngineCountSuffix') }}
          </span>
        </div>

        <div class="flex flex-wrap gap-2">
          <button
            v-if="awaitingCreate || awaitingChoice"
            class="h-8 cursor-pointer rounded-md border-0 bg-accent px-2.5 text-xs font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            type="button"
            :disabled="props.disabled || props.busy"
            @click="emit('uploadLocal')"
          >
            {{ props.getMessage(awaitingCreate ? 'webDavConfirmCreate' : 'webDavUploadLocal') }}
          </button>
          <button
            v-if="awaitingRemote || awaitingChoice"
            class="h-8 cursor-pointer rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink hover:bg-soft disabled:cursor-not-allowed disabled:opacity-50"
            type="button"
            :disabled="props.disabled || props.busy"
            @click="emit('useRemote')"
          >
            {{ props.getMessage('webDavUseRemote') }}
          </button>
          <button
            class="h-8 cursor-pointer rounded-md border border-line bg-transparent px-2.5 text-xs text-ink hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50"
            type="button"
            :disabled="props.disabled || props.busy"
            @click="emit('cancelPending')"
          >
            {{ props.getMessage('webDavCancelPending') }}
          </button>
        </div>
      </div>
    </template>

    <div v-else class="grid gap-3">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <p class="m-0 text-sm font-medium text-ink">
          {{ props.getMessage('webDavConnectedSummary') }}
        </p>
        <button
          class="h-8 cursor-pointer rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink hover:bg-soft disabled:cursor-not-allowed disabled:opacity-50"
          type="button"
          :disabled="syncNowDisabled"
          @click="emit('manualSync')"
        >
          {{ props.getMessage('webDavSyncNow') }}
        </button>
      </div>

      <div class="flex items-center justify-between gap-4">
        <label
          for="webdav-enabled"
          class="cursor-pointer text-[0.92rem] text-ink"
        >
          {{ props.getMessage('webDavEnabledLabel') }}
        </label>
        <input
          id="webdav-enabled"
          ref="enabledInput"
          type="checkbox"
          role="switch"
          class="size-5 cursor-pointer accent-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
          :aria-label="props.getMessage('webDavEnabledLabel')"
          :checked="props.enabled"
          :disabled="props.disabled || props.busy"
          @change="onEnabledChange"
        >
      </div>
      <p class="m-0 text-xs leading-normal text-muted">
        {{ props.getMessage('webDavEnabledHint') }}
      </p>

      <div
        v-if="props.remoteMissing"
        class="rounded-md border border-accent/40 bg-accent/10 p-3"
        role="group"
        :aria-label="props.getMessage('webDavRemoteMissingTitle')"
      >
        <p class="mt-0 mb-1.5 text-sm font-semibold text-ink">
          {{ props.getMessage('webDavRemoteMissingTitle') }}
        </p>
        <p class="mt-0 mb-2.5 text-xs leading-normal text-ink">
          {{ props.getMessage('webDavRemoteMissingDescription') }}
        </p>
        <button
          class="h-8 cursor-pointer rounded-md border-0 bg-accent px-2.5 text-xs font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          type="button"
          :disabled="conflictDecisionDisabled || !props.remoteMissingBinding"
          @click="recreateRemote"
        >
          {{ props.getMessage('webDavRecreateRemote') }}
        </button>
      </div>

      <div
        v-if="props.conflict"
        class="rounded-md border border-accent/40 bg-accent/10 p-3"
        role="group"
        :aria-label="props.getMessage('webDavConflictTitle')"
      >
        <p class="mt-0 mb-2 text-sm font-semibold text-ink">
          {{ props.getMessage('webDavConflictTitle') }}
        </p>
        <div class="mb-2 grid gap-1.5 text-xs text-ink">
          <p class="m-0">
            <strong>{{ props.getMessage('webDavLocalVersion') }}</strong>
            <span>
              {{ props.conflict.local.dock.items.length }}
              {{ props.getMessage('webDavDockItemCountSuffix') }}，
              {{ props.conflict.local.search.customEngines.length }}
              {{ props.getMessage('webDavCustomEngineCountSuffix') }}
            </span>
          </p>
          <p class="m-0">
            <strong>{{ props.getMessage('webDavRemoteVersion') }}</strong>
            <span>
              {{ props.conflict.remote.dock.items.length }}
              {{ props.getMessage('webDavDockItemCountSuffix') }}，
              {{ props.conflict.remote.search.customEngines.length }}
              {{ props.getMessage('webDavCustomEngineCountSuffix') }}
            </span>
          </p>
        </div>
        <p class="mt-0 mb-2.5 text-xs leading-normal text-ink">
          {{ props.getMessage('webDavConflictWarning') }}
        </p>
        <div class="flex flex-wrap gap-2">
          <button
            class="h-8 cursor-pointer rounded-md border-0 bg-accent px-2.5 text-xs font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            type="button"
            :disabled="conflictDecisionDisabled"
            @click="emit('resolveConflictLocal')"
          >
            {{ props.getMessage('webDavUseLocalVersion') }}
          </button>
          <button
            class="h-8 cursor-pointer rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink hover:bg-soft disabled:cursor-not-allowed disabled:opacity-50"
            type="button"
            :disabled="conflictDecisionDisabled"
            @click="emit('resolveConflictRemote')"
          >
            {{ props.getMessage('webDavUseRemoteVersion') }}
          </button>
        </div>
      </div>

      <button
        class="h-9 justify-self-start cursor-pointer rounded-md border border-line bg-transparent px-3 text-sm text-ink hover:bg-soft disabled:cursor-not-allowed disabled:opacity-50"
        type="button"
        :disabled="props.disabled || props.busy"
        @click="emit('disconnect')"
      >
        {{ props.getMessage('webDavDisconnect') }}
      </button>
    </div>

    <p
      v-if="statusMessage"
      class="mt-3 mb-0 text-xs leading-normal text-muted"
      role="status"
    >
      {{ statusMessage }}
    </p>
    <p
      v-if="failureMessage"
      class="mt-3 mb-0 rounded-md border border-accent/40 bg-accent/10 px-2.5 py-2 text-xs leading-normal text-ink"
      role="alert"
    >
      {{ failureMessage }}
    </p>
  </section>
</template>
