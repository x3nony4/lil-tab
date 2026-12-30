<script setup lang="ts">
import type { NewTabMessageKey } from '../messages'
import type {
  CustomSearchEngine,
  CustomSearchEngineDraft,
  CustomSearchEngineId,
  CustomSearchEngineView,
  SearchEngineId,
} from '../search-engines'
import { computed, nextTick, ref } from 'vue'
import { getSearchEngines, isSearchEngineId } from '../search-engines'
import CustomSearchEngineEditor from './CustomSearchEngineEditor.vue'

const props = defineProps<{
  disabled: boolean
  defaultEngine: SearchEngineId
  customEngines: readonly CustomSearchEngine[]
  getMessage: (key: NewTabMessageKey) => string
}>()

const emit = defineEmits<{
  changeDefaultEngine: [engine: SearchEngineId]
  addCustomEngine: [draft: CustomSearchEngineDraft]
  updateCustomEngine: [id: CustomSearchEngineId, draft: CustomSearchEngineDraft]
  deleteCustomEngine: [id: CustomSearchEngineId]
}>()

const section = ref<HTMLElement>()
const addEngineButton = ref<HTMLButtonElement>()
const editorOpen = ref(false)
const editingEngine = ref<CustomSearchEngineView>()
const availableEngines = computed(() => getSearchEngines(props.customEngines))
let editorTrigger: HTMLElement | undefined

function onEngineChange(event: Event) {
  const target = event.target
  if (
    target instanceof HTMLSelectElement
    && isSearchEngineId(target.value, props.customEngines)
  ) {
    emit('changeDefaultEngine', target.value)
  }
}

function openCreateEditor(event: MouseEvent) {
  editorTrigger = getEventTrigger(event)
  editingEngine.value = undefined
  editorOpen.value = true
}

function openEditEditor(engine: CustomSearchEngineView, event: MouseEvent) {
  editorTrigger = getEventTrigger(event)
  editingEngine.value = engine
  editorOpen.value = true
}

function saveEditor(draft: CustomSearchEngineDraft) {
  const engine = editingEngine.value
  if (engine) {
    emit('updateCustomEngine', engine.id, draft)
  }
  else {
    emit('addCustomEngine', draft)
  }

  closeEditor('section')
}

function cancelEditor() {
  closeEditor('trigger')
}

function closeEditor(restoreFocus: 'trigger' | 'section') {
  const trigger = editorTrigger
  editorTrigger = undefined
  editingEngine.value = undefined
  editorOpen.value = false
  void nextTick(() => {
    if (restoreFocus === 'section') {
      section.value?.focus()
      return
    }

    if (trigger?.isConnected && !trigger.matches(':disabled')) {
      trigger.focus()
    }
    else {
      addEngineButton.value?.focus()
    }
  })
}

function deleteEngine(engine: CustomSearchEngineView) {
  if (editingEngine.value?.id === engine.id) {
    closeEditor('section')
  }

  emit('deleteCustomEngine', engine.id)
  void nextTick(() => section.value?.focus())
}

function getEventTrigger(event: MouseEvent): HTMLElement | undefined {
  return event.currentTarget instanceof HTMLElement
    ? event.currentTarget
    : undefined
}
</script>

<template>
  <section
    ref="section"
    class="border-t border-line py-[18px] outline-none"
    tabindex="-1"
  >
    <div class="mb-4 flex items-center justify-between gap-3">
      <h3 class="m-0 text-[0.86rem] font-semibold tracking-normal text-muted">
        {{ props.getMessage('searchEnginesLabel') }}
      </h3>
      <button
        ref="addEngineButton"
        class="h-8 cursor-pointer rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink hover:bg-soft disabled:cursor-not-allowed disabled:opacity-50"
        type="button"
        :disabled="props.disabled"
        @click="openCreateEditor"
      >
        {{ props.getMessage('addSearchEngine') }}
      </button>
    </div>

    <label
      for="default-search-engine"
      class="mb-2 block text-[0.82rem] font-medium tracking-normal text-muted"
    >
      {{ props.getMessage('defaultEngineLabel') }}
    </label>
    <select
      id="default-search-engine"
      class="h-[42px] w-full cursor-pointer rounded-md border border-line bg-canvas pr-8 pl-3 text-ink disabled:cursor-not-allowed disabled:opacity-50"
      :aria-label="props.getMessage('defaultEngineLabel')"
      :disabled="props.disabled"
      :value="props.defaultEngine"
      @change="onEngineChange"
    >
      <option
        v-for="engine in availableEngines"
        :key="engine.id"
        :value="engine.id"
      >
        {{ engine.name }}
      </option>
    </select>

    <ul
      class="mt-4 mb-0 list-none divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface p-0"
      :aria-label="props.getMessage('searchEnginesLabel')"
    >
      <li
        v-for="engine in availableEngines"
        :key="engine.id"
        class="flex min-w-0 items-start justify-between gap-3 px-3 py-2.5"
      >
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="truncate text-sm font-medium text-ink">{{ engine.name }}</span>
            <span
              v-if="engine.id === props.defaultEngine"
              class="rounded-sm border border-accent/30 bg-accent/10 px-1.5 py-0.5 text-[0.66rem] leading-none font-semibold text-accent"
            >
              {{ props.getMessage('defaultSearchEngineBadge') }}
            </span>
            <span class="rounded-sm border border-line px-1.5 py-0.5 text-[0.66rem] leading-none font-medium text-muted">
              {{ props.getMessage(engine.builtIn ? 'builtInSearchEngine' : 'customSearchEngine') }}
            </span>
          </div>
          <p
            v-if="!engine.builtIn"
            class="mt-1 mb-0 text-[0.72rem] leading-snug break-all text-muted"
          >
            {{ engine.searchTemplate }}
          </p>
        </div>

        <div v-if="!engine.builtIn" class="flex flex-none items-center gap-1">
          <button
            class="grid size-8 cursor-pointer place-items-center rounded-md border-0 bg-transparent p-0 text-muted hover:bg-soft hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
            type="button"
            :aria-label="`${props.getMessage('editSearchEngine')} ${engine.name}`"
            :title="`${props.getMessage('editSearchEngine')} ${engine.name}`"
            :disabled="props.disabled"
            @click="openEditEditor(engine, $event)"
          >
            <svg
              class="size-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z" />
            </svg>
          </button>
          <button
            class="grid size-8 cursor-pointer place-items-center rounded-md border-0 bg-transparent p-0 text-muted hover:bg-soft hover:text-accent disabled:cursor-not-allowed disabled:opacity-50"
            type="button"
            :aria-label="`${props.getMessage('deleteSearchEngine')} ${engine.name}`"
            :title="`${props.getMessage('deleteSearchEngine')} ${engine.name}`"
            :disabled="props.disabled"
            @click="deleteEngine(engine)"
          >
            <svg
              class="size-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M3 6h18" />
              <path d="M8 6V4h8v2" />
              <path d="M19 6l-1 14H6L5 6" />
              <path d="M10 11v5M14 11v5" />
            </svg>
          </button>
        </div>
      </li>
    </ul>

    <CustomSearchEngineEditor
      v-if="editorOpen"
      :key="editingEngine?.id ?? 'new'"
      :engine="editingEngine"
      :disabled="props.disabled"
      :get-message="props.getMessage"
      @save="saveEditor"
      @cancel="cancelEditor"
    />
  </section>
</template>
