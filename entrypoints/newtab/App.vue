<script setup lang="ts">
import type {
  DockItem,
  DockItemInput,
  DockItemValidationError,
  DockMessages,
} from './dock'
import type { NewTabEnvironment } from './environment'

import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppSettingsPanel from './components/AppSettingsPanel.vue'
import DockBar from './components/DockBar.vue'
import DockDeleteDialog from './components/DockDeleteDialog.vue'
import DockItemDialog from './components/DockItemDialog.vue'
import SearchEngineSettings from './components/SearchEngineSettings.vue'
import WebDavSyncSettings from './components/WebDavSyncSettings.vue'
import {
  buildSearchUrl,
  getSearchEngine,
  getSearchEngines,
} from './search-engines'
import { useLocalConfig } from './use-local-config'
import { useWebDavSync } from './use-webdav-sync'

const props = defineProps<{
  environment: NewTabEnvironment
}>()

const locale = props.environment.getLocale()
const title = props.environment.getMessage('pageTitle')
const now = ref(props.environment.now())
const query = ref('')
const settingsOpen = ref(false)
const settingsButton = ref<HTMLButtonElement>()
const dockBar = ref<InstanceType<typeof DockBar>>()
const deleteTrigger = ref<HTMLButtonElement>()
const dockEditor = ref<
  | { mode: 'add' }
  | { mode: 'edit', item: DockItem }
>()
const pendingDockDeleteId = ref<string>()
const {
  addCustomSearchEngine,
  addDockItem,
  canEditConfig,
  capturePortableConfig,
  changeDefaultEngine,
  changeDockEnabled,
  configIssue,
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
  sync: localSync,
  theme,
  toggleTheme,
  updateCustomSearchEngine,
  updateDockItem,
  updateTheme,
  updateWebDavConfig,
} = useLocalConfig(props.environment, props.environment.getSystemTheme())
const {
  busy: webDavBusy,
  cancelPending: cancelPendingWebDav,
  connected: webDavConnected,
  connect: connectWebDav,
  conflict: webDavConflict,
  disconnect: disconnectWebDavConnection,
  enabled: webDavEnabled,
  failureMessageKey: webDavFailureMessageKey,
  manualSync: manualSyncWebDav,
  pendingRemoteSummary: webDavPendingRemoteSummary,
  phase: webDavPhase,
  recreateRemote: recreateRemoteWebDav,
  remoteMissing: webDavRemoteMissing,
  remoteMissingBinding: webDavRemoteMissingBinding,
  resolveConflictLocal: resolveConflictLocalWebDav,
  resolveConflictRemote: resolveConflictRemoteWebDav,
  setEnabled: setWebDavEnabledFromSettings,
  statusMessageKey: webDavStatusMessageKey,
  syncStatus: webDavSyncStatus,
  uploadLocal: uploadLocalWebDav,
  useRemote: useRemoteWebDav,
} = useWebDavSync(props.environment, {
  canEditConfig,
  capturePortableConfig,
  disconnectWebDav,
  hasLocalPortableConfig,
  readLatestConfig,
  saveWebDavConnection,
  setWebDavEnabled,
  subscribePortableConfigSaved,
  sync: localSync,
  updateWebDavConfig,
})
const availableEngines = computed(() => getSearchEngines(customEngines.value))
const dockValidationMessages: Record<DockItemValidationError, string> = {
  'icon-invalid': props.environment.getMessage('dockIconInvalid'),
  'name-too-long': props.environment.getMessage('dockNameTooLong'),
  'url-invalid': props.environment.getMessage('dockUrlInvalid'),
  'url-required': props.environment.getMessage('dockUrlRequired'),
  'url-too-long': props.environment.getMessage('dockUrlTooLong'),
}
const dockMessages: DockMessages = {
  label: props.environment.getMessage('dockLabel'),
  empty: props.environment.getMessage('dockEmpty'),
  add: props.environment.getMessage('addDockItem'),
  edit: props.environment.getMessage('editDockItem'),
  delete: props.environment.getMessage('deleteDockItem'),
  moveEarlier: props.environment.getMessage('moveDockItemEarlier'),
  moveLater: props.environment.getMessage('moveDockItemLater'),
  drag: props.environment.getMessage('dragDockItem'),
  limitReached: props.environment.getMessage('dockItemLimitReached'),
}
const dateFormatter = new Intl.DateTimeFormat(locale, {
  month: 'long',
  day: 'numeric',
  weekday: 'long',
})
const timeFormatter = new Intl.DateTimeFormat(locale, {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const dateText = computed(() => dateFormatter.format(now.value))
const timeText = computed(() => timeFormatter.format(now.value))
const themeToggleLabel = computed(() => {
  return props.environment.getMessage(theme.value === 'light'
    ? 'themeToDark'
    : 'themeToLight')
})
const configIssueMessage = computed(() => {
  return configIssue.value
    ? props.environment.getMessage(configIssue.value)
    : ''
})
const dockEditorView = computed(() => {
  if (!dockEditor.value) {
    return undefined
  }

  const item = dockEditor.value.mode === 'edit'
    ? dockEditor.value.item
    : undefined
  return {
    key: item
      ? `edit-${item.id}`
      : 'add',
    title: props.environment.getMessage(item ? 'editDockItem' : 'addDockItem'),
    itemId: item?.id,
    colorSeed: item?.id ?? 'new-dock-item',
    initialValue: {
      name: item?.name ?? '',
      url: item?.url ?? '',
      ...(item?.icon
        ? { icon: item.icon }
        : {}),
    },
  }
})
const pendingDockDeleteItem = computed(() => {
  return dockItems.value.find(item => item.id === pendingDockDeleteId.value)
})

let stopClock: (() => void) | undefined

watch(theme, (value) => {
  props.environment.applyTheme(value)
}, { immediate: true })

onMounted(() => {
  stopClock = props.environment.setInterval(() => {
    now.value = props.environment.now()
  }, 1000)
})

onBeforeUnmount(() => {
  stopClock?.()
})

function submitSearch() {
  const keywords = query.value.trim()
  if (!keywords) {
    return
  }

  props.environment.navigateTo(
    buildSearchUrl(getSearchEngine(selectedEngine.value, customEngines.value), keywords),
  )
}

function openSettings() {
  settingsOpen.value = true
}

async function closeSettings() {
  settingsOpen.value = false
  await nextTick()
  settingsButton.value?.focus()
}

function openDockEditor() {
  dockEditor.value = { mode: 'add' }
}

function openEditDockEditor(item: DockItem) {
  dockEditor.value = {
    mode: 'edit',
    item,
  }
}

async function closeDockEditor(addedItemId?: string) {
  const editedItemId = dockEditorView.value?.itemId
  dockEditor.value = undefined
  await nextTick()
  if (editedItemId) {
    if (dockBar.value?.focusEditButton(editedItemId)) {
      return
    }
  }
  else if (dockBar.value?.focusAddButton()) {
    return
  }

  if (!addedItemId || !dockBar.value?.focusItemControl(addedItemId)) {
    dockBar.value?.focusAddButton()
  }
}

async function saveDockItem(input: DockItemInput) {
  const editor = dockEditorView.value
  if (!editor) {
    return
  }

  const result = editor.itemId
    ? await updateDockItem(editor.itemId, input)
    : await addDockItem(input)
  if (result.status !== 'invalid') {
    await closeDockEditor(result.status === 'saved'
      ? result.itemId
      : undefined)
  }
}

function requestDeleteDockItem(item: DockItem, trigger: HTMLButtonElement) {
  pendingDockDeleteId.value = item.id
  deleteTrigger.value = trigger
}

async function moveDockItem(itemId: string, targetIndex: number) {
  const currentIndex = dockItems.value.findIndex(item => item.id === itemId)
  if (
    currentIndex < 0
    || targetIndex < 0
    || targetIndex === currentIndex
  ) {
    return
  }

  const direction = targetIndex > currentIndex
    ? 'later'
    : 'earlier'
  const result = await reorderDockItem(itemId, targetIndex)
  if (result.status === 'saved') {
    await nextTick()
    dockBar.value?.focusItemAfterMove(itemId, direction)
  }
}

async function cancelDeleteDockItem() {
  pendingDockDeleteId.value = undefined
  await nextTick()
  deleteTrigger.value?.focus()
}

async function confirmDeleteDockItem() {
  const item = pendingDockDeleteItem.value
  if (!item) {
    return
  }

  await deleteDockItem(item.id)
  pendingDockDeleteId.value = undefined
  await nextTick()
  dockBar.value?.focusAddButton()
}
</script>

<template>
  <div class="min-h-screen bg-canvas text-ink transition-colors duration-200 motion-reduce:transition-none" :data-theme="theme">
    <div class="fixed top-4 right-4 z-[2] flex gap-2 min-[641px]:top-6 min-[641px]:right-6">
      <button
        class="grid size-10 cursor-pointer place-items-center rounded-lg border border-line bg-surface p-0 text-ink hover:bg-soft disabled:cursor-not-allowed disabled:opacity-50"
        type="button"
        :aria-label="themeToggleLabel"
        :disabled="!canEditConfig"
        :title="themeToggleLabel"
        @click="toggleTheme"
      >
        <svg
          v-if="theme === 'light'"
          class="size-[19px]"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
        </svg>
        <svg
          v-else
          class="size-[19px]"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.65 17.65l1.42 1.42M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
        </svg>
      </button>
      <button
        ref="settingsButton"
        class="grid size-10 cursor-pointer place-items-center rounded-lg border border-line bg-surface p-0 text-ink hover:bg-soft disabled:cursor-not-allowed disabled:opacity-50"
        type="button"
        :aria-label="environment.getMessage('openSettings')"
        :disabled="!canEditConfig"
        :title="environment.getMessage('openSettings')"
        @click="openSettings"
      >
        <svg
          class="size-[19px]"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.38a2 2 0 0 0-.73-2.73l-.15-.09a2 2 0 0 1-1-1.74v-.51a2 2 0 0 1 1-1.73l.15-.1a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      </button>
    </div>

    <main class="grid min-h-screen grid-cols-[minmax(0,1fr)] place-items-center px-4 pt-[72px] pb-[148px] min-[641px]:px-6 min-[641px]:pt-[88px] min-[641px]:pb-[160px]">
      <section class="w-full min-w-0 max-w-[720px] text-center">
        <p class="mb-3 text-sm font-semibold tracking-normal text-muted uppercase">
          {{ dateText }}
        </p>
        <time
          :datetime="now.toISOString()"
          class="block text-[3.5rem] leading-[0.95] font-[650] tracking-normal text-ink tabular-nums min-[381px]:text-[4rem] min-[641px]:text-[5.5rem]"
        >
          {{ timeText }}
        </time>
        <h1 class="mt-[18px] mb-8 text-[0.95rem] font-medium tracking-normal text-muted">
          {{ title }}
        </h1>

        <form
          class="flex min-h-[60px] w-full items-center gap-1.5 rounded-lg border border-line bg-surface p-1.5 text-left shadow-[0_18px_48px_var(--shadow-color)] transition-[border-color,box-shadow] focus-within:border-accent focus-within:ring-3 focus-within:ring-accent/20 min-[381px]:gap-2 min-[381px]:p-2"
          role="search"
          @submit.prevent="submitSearch"
        >
          <button
            class="grid size-9 flex-none cursor-pointer place-items-center rounded-md border-0 bg-transparent p-0 text-muted hover:bg-soft hover:text-ink min-[381px]:size-[38px]"
            type="submit"
            :aria-label="environment.getMessage('searchLabel')"
            :title="environment.getMessage('searchLabel')"
          >
            <svg
              class="size-[19px]"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-4.2-4.2" />
            </svg>
          </button>
          <input
            v-model="query"
            class="h-10 min-w-0 flex-1 border-0 bg-transparent text-base tracking-normal text-ink outline-none placeholder:text-muted/80 focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden"
            type="search"
            :aria-label="environment.getMessage('searchLabel')"
            :placeholder="environment.getMessage('searchPlaceholder')"
            autocomplete="off"
            spellcheck="false"
          >
          <select
            v-model="selectedEngine"
            class="h-[38px] w-[92px] max-w-[38%] flex-[0_1_116px] cursor-pointer rounded-md border border-line bg-canvas pr-3.5 pl-2 text-ink min-[381px]:w-[104px] min-[641px]:w-[116px] min-[641px]:max-w-[40%] min-[641px]:pr-[22px] min-[641px]:pl-2.5"
            :aria-label="environment.getMessage('searchEngineLabel')"
            :aria-description="environment.getMessage('searchEngineTemporaryDescription')"
          >
            <option
              v-for="engine in availableEngines"
              :key="engine.id"
              :value="engine.id"
            >
              {{ engine.name }}
            </option>
          </select>
        </form>

        <p
          v-if="configIssue"
          class="mx-auto mt-[18px] max-w-[560px] rounded-lg border border-accent/50 bg-accent/10 px-3 py-2.5 text-left text-[0.84rem] leading-normal text-ink"
          role="alert"
        >
          {{ configIssueMessage }}
        </p>
      </section>
    </main>

    <DockBar
      v-if="dockEnabled"
      ref="dockBar"
      :items="dockItems"
      :disabled="!canEditConfig"
      :locale="locale"
      :messages="dockMessages"
      @add="openDockEditor"
      @edit="openEditDockEditor"
      @delete="requestDeleteDockItem"
      @move="moveDockItem"
    />

    <DockItemDialog
      v-if="dockEditorView"
      :key="dockEditorView.key"
      :title="dockEditorView.title"
      :color-seed="dockEditorView.colorSeed"
      :locale="locale"
      :close-label="environment.getMessage('cancel')"
      :name-label="environment.getMessage('dockItemNameLabel')"
      :name-placeholder="environment.getMessage('dockItemNamePlaceholder')"
      :fetch-page-title-label="environment.getMessage('fetchDockPageTitle')"
      :fetching-page-title-label="environment.getMessage('fetchingDockPageTitle')"
      :url-label="environment.getMessage('dockItemUrlLabel')"
      :url-placeholder="environment.getMessage('dockItemUrlPlaceholder')"
      :icon-label="environment.getMessage('dockItemIconLabel')"
      :upload-icon-label="environment.getMessage('uploadDockIcon')"
      :processing-icon-label="environment.getMessage('processingDockIcon')"
      :fetch-site-icon-label="environment.getMessage('fetchDockSiteIcon')"
      :fetching-site-icon-label="environment.getMessage('fetchingDockSiteIcon')"
      :icon-upload-failed-label="environment.getMessage('dockIconUploadFailed')"
      :get-message="environment.getMessage"
      :save-label="environment.getMessage('save')"
      :cancel-label="environment.getMessage('cancel')"
      :validation-messages="dockValidationMessages"
      :initial-value="dockEditorView.initialValue"
      :disabled="!canEditConfig"
      :request-origin-permission="environment.requestDockOriginPermission"
      :fetch-page-title="environment.fetchDockPageTitle"
      :fetch-site-icon="environment.fetchDockSiteIcon"
      :prepare-icon-upload="environment.prepareDockIconUpload"
      @close="closeDockEditor"
      @save="saveDockItem"
    />

    <DockDeleteDialog
      v-if="pendingDockDeleteItem"
      :title="environment.getMessage('deleteDockItem')"
      :message="environment.getMessage('deleteDockItemConfirmation')"
      :item-name="pendingDockDeleteItem.name"
      :cancel-label="environment.getMessage('cancel')"
      :confirm-label="environment.getMessage('confirmDeleteDockItem')"
      :disabled="!canEditConfig"
      @cancel="cancelDeleteDockItem"
      @confirm="confirmDeleteDockItem"
    />

    <AppSettingsPanel
      v-if="settingsOpen"
      :title="environment.getMessage('settingsTitle')"
      :close-label="environment.getMessage('closeSettings')"
      :appearance-label="environment.getMessage('appearanceLabel')"
      :light-label="environment.getMessage('themeLight')"
      :dark-label="environment.getMessage('themeDark')"
      :dock-label="environment.getMessage('enableDock')"
      :dock-hint="environment.getMessage('dockBrowserOnly')"
      :disabled="!canEditConfig"
      :theme="theme"
      :dock-enabled="dockEnabled"
      @close="closeSettings"
      @change-theme="updateTheme"
      @change-dock-enabled="changeDockEnabled"
    >
      <template #search-settings>
        <SearchEngineSettings
          :disabled="!canEditConfig"
          :default-engine="defaultEngine"
          :custom-engines="customEngines"
          :get-message="environment.getMessage"
          @change-default-engine="changeDefaultEngine"
          @add-custom-engine="addCustomSearchEngine"
          @update-custom-engine="updateCustomSearchEngine"
          @delete-custom-engine="deleteCustomSearchEngine"
        />
      </template>
      <template #sync-settings>
        <WebDavSyncSettings
          :disabled="!canEditConfig"
          :busy="webDavBusy"
          :conflict="webDavConflict"
          :connected="webDavConnected"
          :enabled="webDavEnabled"
          :phase="webDavPhase"
          :failure-message-key="webDavFailureMessageKey"
          :status-message-key="webDavStatusMessageKey"
          :pending-remote-summary="webDavPendingRemoteSummary"
          :remote-missing="webDavRemoteMissing"
          :remote-missing-binding="webDavRemoteMissingBinding"
          :status="webDavSyncStatus"
          :get-message="environment.getMessage"
          @connect="connectWebDav"
          @upload-local="uploadLocalWebDav"
          @use-remote="useRemoteWebDav"
          @cancel-pending="cancelPendingWebDav"
          @change-enabled="setWebDavEnabledFromSettings"
          @disconnect="disconnectWebDavConnection"
          @manual-sync="manualSyncWebDav"
          @recreate-remote="recreateRemoteWebDav"
          @resolve-conflict-local="resolveConflictLocalWebDav"
          @resolve-conflict-remote="resolveConflictRemoteWebDav"
        />
      </template>
    </AppSettingsPanel>
  </div>
</template>
