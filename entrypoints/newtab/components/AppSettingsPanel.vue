<script setup lang="ts">
import type { Theme } from '../environment'

import type { SearchEngineId } from '../search-engines'
import { onMounted, ref } from 'vue'

import {
  BUILT_IN_SEARCH_ENGINES,
  isSearchEngineId,
} from '../search-engines'

const props = defineProps<{
  title: string
  closeLabel: string
  appearanceLabel: string
  lightLabel: string
  darkLabel: string
  defaultEngineLabel: string
  disabled: boolean
  theme: Theme
  defaultEngine: SearchEngineId
}>()

const emit = defineEmits<{
  close: []
  changeTheme: [theme: Theme]
  changeDefaultEngine: [engine: SearchEngineId]
}>()

const titleId = 'settings-panel-title'
const panel = ref<HTMLElement>()
const closeButton = ref<HTMLButtonElement>()

onMounted(() => {
  closeButton.value?.focus()
})

function onEngineChange(event: Event) {
  const target = event.target
  if (target instanceof HTMLSelectElement && isSearchEngineId(target.value)) {
    emit('changeDefaultEngine', target.value)
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
    return
  }

  if (event.key !== 'Tab') {
    return
  }

  const focusable = getFocusableElements()
  const first = focusable[0]
  const last = focusable.at(-1)

  if (!first || !last) {
    event.preventDefault()
    panel.value?.focus()
    return
  }

  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  }
  else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

function getFocusableElements(): HTMLElement[] {
  if (!panel.value) {
    return []
  }

  return [
    ...panel.value.querySelectorAll<HTMLElement>(
      'button:not([disabled]), select:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
    ),
  ].filter(element => !element.hasAttribute('hidden'))
}
</script>

<template>
  <div class="fixed inset-0 z-10 flex justify-end bg-black/40" @click.self="emit('close')">
    <aside
      ref="panel"
      class="h-full w-full max-w-[400px] overflow-y-auto border-l border-line bg-panel p-5 text-ink shadow-[0_18px_48px_var(--shadow-color)] min-[381px]:p-6"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      tabindex="-1"
      @keydown="onKeydown"
    >
      <header class="mb-6 flex items-center justify-between gap-4">
        <h2 :id="titleId" class="m-0 text-xl font-[650] tracking-normal">
          {{ props.title }}
        </h2>
        <button
          ref="closeButton"
          class="grid size-10 cursor-pointer place-items-center rounded-lg border border-line bg-surface p-0 text-ink hover:bg-soft"
          type="button"
          :aria-label="props.closeLabel"
          :title="props.closeLabel"
          @click="emit('close')"
        >
          <svg
            class="size-[19px]"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </header>

      <section class="border-t border-line py-[18px]">
        <h3 class="mb-3 block text-[0.86rem] font-semibold tracking-normal text-muted">
          {{ props.appearanceLabel }}
        </h3>
        <div
          class="grid grid-cols-2 gap-1 rounded-lg border border-line bg-soft p-1"
          role="group"
          :aria-label="props.appearanceLabel"
        >
          <button
            type="button"
            :aria-pressed="props.theme === 'light'"
            class="h-[38px] cursor-pointer rounded-md border-0 bg-transparent px-3 text-muted disabled:cursor-not-allowed disabled:opacity-50"
            :class="props.theme === 'light' ? 'bg-surface text-ink shadow-sm' : ''"
            :disabled="props.disabled"
            @click="emit('changeTheme', 'light')"
          >
            {{ props.lightLabel }}
          </button>
          <button
            type="button"
            :aria-pressed="props.theme === 'dark'"
            class="h-[38px] cursor-pointer rounded-md border-0 bg-transparent px-3 text-muted disabled:cursor-not-allowed disabled:opacity-50"
            :class="props.theme === 'dark' ? 'bg-surface text-ink shadow-sm' : ''"
            :disabled="props.disabled"
            @click="emit('changeTheme', 'dark')"
          >
            {{ props.darkLabel }}
          </button>
        </div>
      </section>

      <section class="border-t border-line py-[18px]">
        <label
          for="default-search-engine"
          class="mb-3 block text-[0.86rem] font-semibold tracking-normal text-muted"
        >
          {{ props.defaultEngineLabel }}
        </label>
        <select
          id="default-search-engine"
          class="h-[42px] w-full cursor-pointer rounded-md border border-line bg-canvas pr-8 pl-3 text-ink disabled:cursor-not-allowed disabled:opacity-50"
          :aria-label="props.defaultEngineLabel"
          :disabled="props.disabled"
          :value="props.defaultEngine"
          @change="onEngineChange"
        >
          <option
            v-for="engine in BUILT_IN_SEARCH_ENGINES"
            :key="engine.id"
            :value="engine.id"
          >
            {{ engine.name }}
          </option>
        </select>
      </section>
    </aside>
  </div>
</template>
