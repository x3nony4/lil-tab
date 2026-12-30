<script setup lang="ts">
import type { DockItem, DockMessages } from '../dock'
import { computed, ref } from 'vue'

import {
  DOCK_ITEM_LIMIT,
  getDockItemColor,
  getDockItemInitial,
} from '../dock'
import { getDockItemIconUrl } from '../dock-icon'

const props = defineProps<{
  items: DockItem[]
  disabled: boolean
  locale: string
  messages: DockMessages
}>()

const emit = defineEmits<{
  add: []
  edit: [item: DockItem]
  delete: [item: DockItem, trigger: HTMLButtonElement]
  move: [itemId: string, targetIndex: number]
}>()

const addButton = ref<HTMLButtonElement>()
const earlierButtons = new Map<string, HTMLButtonElement>()
const editButtons = new Map<string, HTMLButtonElement>()
const itemLinks = new Map<string, HTMLAnchorElement>()
const laterButtons = new Map<string, HTMLButtonElement>()
const draggedItemId = ref<string>()
const limitReached = computed(() => props.items.length >= DOCK_ITEM_LIMIT)

function moveItem(itemId: string, targetIndex: number) {
  if (
    props.disabled
    || targetIndex < 0
    || targetIndex >= props.items.length
  ) {
    return
  }

  emit('move', itemId, targetIndex)
}

function requestDelete(item: DockItem, event: MouseEvent) {
  if (event.currentTarget instanceof HTMLButtonElement) {
    emit('delete', item, event.currentTarget)
  }
}

function startDrag(event: DragEvent, itemId: string) {
  if (props.disabled) {
    event.preventDefault()
    return
  }

  draggedItemId.value = itemId
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', itemId)
  }
}

function endDrag() {
  draggedItemId.value = undefined
}

function dropItem(event: DragEvent, targetItemId: string) {
  const sourceItemId = draggedItemId.value
    || event.dataTransfer?.getData('text/plain')
  draggedItemId.value = undefined
  if (!sourceItemId || sourceItemId === targetItemId) {
    return
  }

  const targetIndex = props.items.findIndex(item => item.id === targetItemId)
  if (targetIndex >= 0) {
    moveItem(sourceItemId, targetIndex)
  }
}

function focusAddButton(): boolean {
  return focusElement(addButton.value)
}

function focusEditButton(itemId: string): boolean {
  return focusElement(editButtons.get(itemId))
}

function focusItemControl(itemId: string): boolean {
  return focusElement(itemLinks.get(itemId))
    || focusEditButton(itemId)
    || focusAddButton()
}

function focusItemAfterMove(
  itemId: string,
  direction: 'earlier' | 'later',
) {
  const itemIndex = props.items.findIndex(item => item.id === itemId)
  if (itemIndex < 0) {
    focusAddButton()
    return
  }

  const sameDirectionButton = direction === 'earlier'
    ? earlierButtons.get(itemId)
    : laterButtons.get(itemId)
  if (focusElement(sameDirectionButton)) {
    return
  }

  const oppositeDirectionButton = direction === 'earlier'
    ? laterButtons.get(itemId)
    : earlierButtons.get(itemId)
  if (focusElement(oppositeDirectionButton)) {
    return
  }

  focusItemControl(itemId)
}

function focusElement(element: HTMLElement | undefined): boolean {
  if (
    !element?.isConnected
    || (element instanceof HTMLButtonElement && element.disabled)
  ) {
    return false
  }

  element.focus()
  return document.activeElement === element
}

function setElement<T extends HTMLElement>(
  map: Map<string, T>,
  itemId: string,
  element: unknown,
  ElementType: { new(): T },
) {
  if (element instanceof ElementType) {
    map.set(itemId, element)
  }
  else {
    map.delete(itemId)
  }
}

function setEarlierButton(itemId: string, element: unknown) {
  setElement(earlierButtons, itemId, element, HTMLButtonElement)
}

function setEditButton(itemId: string, element: unknown) {
  setElement(editButtons, itemId, element, HTMLButtonElement)
}

function setItemLink(itemId: string, element: unknown) {
  setElement(itemLinks, itemId, element, HTMLAnchorElement)
}

function setLaterButton(itemId: string, element: unknown) {
  setElement(laterButtons, itemId, element, HTMLButtonElement)
}

defineExpose({
  focusAddButton,
  focusEditButton,
  focusItemAfterMove,
  focusItemControl,
})
</script>

<template>
  <section
    class="fixed bottom-4 left-1/2 z-[3] flex w-[min(760px,calc(100vw-24px))] -translate-x-1/2 items-stretch rounded-lg border border-line bg-panel p-1.5 text-ink shadow-[0_18px_48px_var(--shadow-color)]"
    :aria-label="props.messages.label"
  >
    <p
      v-if="limitReached"
      class="pointer-events-none absolute bottom-full left-1/2 mb-2 w-max max-w-full -translate-x-1/2 rounded-md border border-line bg-panel px-3 py-1.5 text-xs font-medium text-ink shadow-[0_8px_24px_var(--shadow-color)]"
      role="status"
    >
      {{ props.messages.limitReached }}
    </p>

    <div class="flex min-w-0 flex-1 items-center overflow-x-auto px-2 py-2.5">
      <ul
        v-if="props.items.length"
        class="m-0 flex min-w-max list-none items-stretch gap-1.5 p-0"
      >
        <li
          v-for="(item, index) in props.items"
          :key="item.id"
          class="relative flex w-[128px] shrink-0 flex-col gap-1.5 rounded-md border border-line bg-surface p-2 transition-opacity"
          :class="draggedItemId === item.id ? 'opacity-50' : ''"
          @dragover.prevent
          @drop.prevent="dropItem($event, item.id)"
        >
          <span
            class="absolute top-1 left-1 cursor-grab text-muted active:cursor-grabbing"
            :draggable="!props.disabled"
            :title="props.messages.drag"
            aria-hidden="true"
            @dragstart="startDrag($event, item.id)"
            @dragend="endDrag"
          >
            <svg
              class="size-3.5"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
            >
              <circle cx="8" cy="7" r="1.5" />
              <circle cx="16" cy="7" r="1.5" />
              <circle cx="8" cy="12" r="1.5" />
              <circle cx="16" cy="12" r="1.5" />
              <circle cx="8" cy="17" r="1.5" />
              <circle cx="16" cy="17" r="1.5" />
            </svg>
          </span>

          <a
            :ref="element => setItemLink(item.id, element)"
            class="flex min-w-0 flex-col items-center gap-1.5 rounded-md text-center no-underline"
            :href="item.url"
            :aria-label="item.name"
            :title="item.name"
          >
            <img
              v-if="item.icon"
              class="size-9 shrink-0 rounded-lg object-cover"
              :src="getDockItemIconUrl(item.icon)"
              alt=""
              aria-hidden="true"
              draggable="false"
            >
            <span
              v-else
              class="grid size-9 shrink-0 place-items-center rounded-lg text-sm font-bold text-white"
              :style="{ backgroundColor: getDockItemColor(item.id) }"
              aria-hidden="true"
            >
              {{ getDockItemInitial(item.name, props.locale) }}
            </span>
            <span class="max-w-full truncate text-xs font-medium text-ink">
              {{ item.name }}
            </span>
          </a>

          <div class="grid grid-cols-4 gap-1">
            <button
              :ref="element => setEarlierButton(item.id, element)"
              class="grid size-6 cursor-pointer place-items-center rounded-md border-0 bg-transparent p-0 text-muted hover:bg-soft hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
              type="button"
              :aria-label="`${props.messages.moveEarlier}：${item.name}`"
              :title="props.messages.moveEarlier"
              :disabled="props.disabled || index === 0"
              @click="moveItem(item.id, index - 1)"
            >
              <svg
                class="size-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="m15 18-6-6 6-6" />
              </svg>
            </button>
            <button
              :ref="element => setLaterButton(item.id, element)"
              class="grid size-6 cursor-pointer place-items-center rounded-md border-0 bg-transparent p-0 text-muted hover:bg-soft hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
              type="button"
              :aria-label="`${props.messages.moveLater}：${item.name}`"
              :title="props.messages.moveLater"
              :disabled="props.disabled || index === props.items.length - 1"
              @click="moveItem(item.id, index + 1)"
            >
              <svg
                class="size-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="m9 18 6-6-6-6" />
              </svg>
            </button>
            <button
              :ref="element => setEditButton(item.id, element)"
              class="grid size-6 cursor-pointer place-items-center rounded-md border-0 bg-transparent p-0 text-muted hover:bg-soft hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
              type="button"
              :aria-label="`${props.messages.edit}：${item.name}`"
              :title="props.messages.edit"
              :disabled="props.disabled"
              @click="emit('edit', item)"
            >
              <svg
                class="size-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
              </svg>
            </button>
            <button
              class="grid size-6 cursor-pointer place-items-center rounded-md border-0 bg-transparent p-0 text-muted hover:bg-soft hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
              type="button"
              :aria-label="`${props.messages.delete}：${item.name}`"
              :title="props.messages.delete"
              :disabled="props.disabled"
              @click="requestDelete(item, $event)"
            >
              <svg
                class="size-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" />
              </svg>
            </button>
          </div>
        </li>
      </ul>
      <p v-else class="m-0 whitespace-nowrap text-sm text-muted">
        {{ props.messages.empty }}
      </p>
    </div>

    <div class="flex flex-none items-center border-l border-line pl-1.5">
      <button
        ref="addButton"
        class="grid size-10 cursor-pointer place-items-center rounded-md border-0 bg-transparent p-0 text-muted hover:bg-soft hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
        type="button"
        :aria-label="props.messages.add"
        :title="limitReached ? props.messages.limitReached : props.messages.add"
        :disabled="props.disabled || limitReached"
        @click="emit('add')"
      >
        <svg
          class="size-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>
    </div>
  </section>
</template>
