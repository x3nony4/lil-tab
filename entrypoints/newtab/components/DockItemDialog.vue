<script setup lang="ts">
import type {
  DockItemInput,
  DockItemValidationError,
} from '../dock'
import { computed, ref } from 'vue'

import {
  validateDockItemInput,
} from '../dock'
import { useModalFocus } from '../use-modal-focus'

const props = defineProps<{
  title: string
  closeLabel: string
  nameLabel: string
  namePlaceholder: string
  urlLabel: string
  urlPlaceholder: string
  saveLabel: string
  cancelLabel: string
  validationMessages: Record<DockItemValidationError, string>
  initialValue: DockItemInput
  disabled: boolean
}>()

const emit = defineEmits<{
  close: []
  save: [input: DockItemInput]
}>()

const titleId = 'dock-item-dialog-title'
const panel = ref<HTMLElement>()
const nameInput = ref<HTMLInputElement>()
const name = ref(props.initialValue.name)
const url = ref(props.initialValue.url)
const error = ref<DockItemValidationError>()
const errorMessage = computed(() => {
  return error.value
    ? props.validationMessages[error.value]
    : ''
})
const { onKeydown } = useModalFocus(panel, nameInput, () => emit('close'))

function onSubmit() {
  if (props.disabled) {
    return
  }

  const result = validateDockItemInput({
    name: name.value,
    url: url.value,
  })
  if (!result.valid) {
    error.value = result.error
    return
  }

  error.value = undefined
  emit('save', result.value)
}

function clearError() {
  error.value = undefined
}
</script>

<template>
  <div
    class="fixed inset-0 z-20 grid place-items-center bg-black/40 p-4"
    @click.self="emit('close')"
  >
    <section
      ref="panel"
      class="max-h-[calc(100vh-32px)] w-full max-w-[440px] overflow-y-auto rounded-lg border border-line bg-panel p-5 text-ink shadow-[0_18px_48px_var(--shadow-color)] min-[381px]:p-6"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      tabindex="-1"
      @keydown="onKeydown"
    >
      <header class="mb-5 flex items-center justify-between gap-4">
        <h2 :id="titleId" class="m-0 text-xl font-[650] tracking-normal">
          {{ props.title }}
        </h2>
        <button
          class="grid size-9 cursor-pointer place-items-center rounded-lg border border-line bg-surface p-0 text-ink hover:bg-soft disabled:cursor-not-allowed disabled:opacity-50"
          type="button"
          :aria-label="props.closeLabel"
          :title="props.closeLabel"
          @click="emit('close')"
        >
          <svg
            class="size-[18px]"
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

      <form class="space-y-4" novalidate @submit.prevent="onSubmit">
        <div>
          <label for="dock-item-name" class="mb-2 block text-sm font-medium text-ink">
            {{ props.nameLabel }}
          </label>
          <input
            id="dock-item-name"
            ref="nameInput"
            v-model="name"
            name="name"
            type="text"
            class="h-11 w-full rounded-md border border-line bg-canvas px-3 text-ink placeholder:text-muted/80 focus:border-accent disabled:cursor-not-allowed disabled:opacity-50"
            :aria-label="props.nameLabel"
            :aria-invalid="error === 'name-too-long'"
            :aria-describedby="error ? 'dock-item-error' : undefined"
            :placeholder="props.namePlaceholder"
            :disabled="props.disabled"
            autocomplete="off"
            @input="clearError"
          >
        </div>

        <div>
          <label for="dock-item-url" class="mb-2 block text-sm font-medium text-ink">
            {{ props.urlLabel }}
          </label>
          <input
            id="dock-item-url"
            v-model="url"
            name="url"
            type="text"
            inputmode="url"
            class="h-11 w-full rounded-md border border-line bg-canvas px-3 text-ink placeholder:text-muted/80 focus:border-accent disabled:cursor-not-allowed disabled:opacity-50"
            :aria-label="props.urlLabel"
            :aria-invalid="error === 'url-invalid' || error === 'url-required' || error === 'url-too-long'"
            :aria-describedby="error ? 'dock-item-error' : undefined"
            :placeholder="props.urlPlaceholder"
            :disabled="props.disabled"
            autocomplete="off"
            spellcheck="false"
            @input="clearError"
          >
        </div>

        <p
          v-if="errorMessage"
          id="dock-item-error"
          class="m-0 rounded-md border border-accent/50 bg-accent/10 px-3 py-2 text-sm text-ink"
          role="alert"
        >
          {{ errorMessage }}
        </p>

        <div class="flex justify-end gap-2 pt-2">
          <button
            class="h-10 cursor-pointer rounded-md border border-line bg-transparent px-4 text-sm font-medium text-ink hover:bg-soft disabled:cursor-not-allowed disabled:opacity-50"
            type="button"
            @click="emit('close')"
          >
            {{ props.cancelLabel }}
          </button>
          <button
            class="h-10 cursor-pointer rounded-md border-0 bg-accent px-4 text-sm font-semibold text-white hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
            type="submit"
            :disabled="props.disabled"
          >
            {{ props.saveLabel }}
          </button>
        </div>
      </form>
    </section>
  </div>
</template>
