<script setup lang="ts">
import { ref } from 'vue'

import { useModalFocus } from '../use-modal-focus'

const props = defineProps<{
  title: string
  message: string
  itemName: string
  cancelLabel: string
  confirmLabel: string
  disabled: boolean
}>()

const emit = defineEmits<{
  cancel: []
  confirm: []
}>()

const titleId = 'dock-delete-dialog-title'
const messageId = 'dock-delete-dialog-message'
const panel = ref<HTMLElement>()
const cancelButton = ref<HTMLButtonElement>()
const { onKeydown } = useModalFocus(panel, cancelButton, () => emit('cancel'))
</script>

<template>
  <div
    class="fixed inset-0 z-20 grid place-items-center bg-black/40 p-4"
    @click.self="emit('cancel')"
  >
    <section
      ref="panel"
      class="w-full max-w-[420px] rounded-lg border border-line bg-panel p-5 text-ink shadow-[0_18px_48px_var(--shadow-color)] min-[381px]:p-6"
      role="alertdialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      :aria-describedby="`${messageId} dock-delete-dialog-item`"
      tabindex="-1"
      @keydown="onKeydown"
    >
      <h2 :id="titleId" class="m-0 text-xl font-[650] tracking-normal">
        {{ props.title }}
      </h2>
      <p :id="messageId" class="mt-3 mb-5 text-sm leading-relaxed text-muted">
        {{ props.message }}
      </p>
      <p
        id="dock-delete-dialog-item"
        class="mb-5 truncate rounded-md border border-line bg-soft px-3 py-2 text-sm font-medium text-ink"
      >
        {{ props.itemName }}
      </p>
      <div class="flex justify-end gap-2">
        <button
          ref="cancelButton"
          class="h-10 cursor-pointer rounded-md border border-line bg-transparent px-4 text-sm font-medium text-ink hover:bg-soft"
          type="button"
          @click="emit('cancel')"
        >
          {{ props.cancelLabel }}
        </button>
        <button
          class="h-10 cursor-pointer rounded-md border-0 bg-accent px-4 text-sm font-semibold text-white hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
          type="button"
          :disabled="props.disabled"
          @click="emit('confirm')"
        >
          {{ props.confirmLabel }}
        </button>
      </div>
    </section>
  </div>
</template>
