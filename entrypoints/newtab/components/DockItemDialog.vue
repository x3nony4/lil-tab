<script setup lang="ts">
import type {
  DockItemInput,
  DockItemValidationError,
} from '../dock'
import type {
  DockIconProcessingErrorCode,
  DockItemIcon,
} from '../dock-icon'
import type { NewTabMessageKey } from '../messages'
import { computed, ref } from 'vue'

import {
  DOCK_ITEM_NAME_MAX_LENGTH,
  getDockItemColor,
  getDockItemInitial,
  validateDockItemInput,
  validateDockItemUrl,
} from '../dock'
import {
  DockIconProcessingError,
  getDockItemIconUrl,
  isStoredDockItemIcon,
} from '../dock-icon'
import { useModalFocus } from '../use-modal-focus'

const props = defineProps<{
  title: string
  colorSeed: string
  locale: string
  closeLabel: string
  nameLabel: string
  namePlaceholder: string
  fetchPageTitleLabel: string
  fetchingPageTitleLabel: string
  urlLabel: string
  urlPlaceholder: string
  iconLabel: string
  uploadIconLabel: string
  processingIconLabel: string
  fetchSiteIconLabel: string
  fetchingSiteIconLabel: string
  iconUploadFailedLabel: string
  getMessage: (key: NewTabMessageKey) => string
  saveLabel: string
  cancelLabel: string
  validationMessages: Record<DockItemValidationError, string>
  initialValue: DockItemInput
  disabled: boolean
  requestOriginPermission: (url: string) => Promise<boolean>
  fetchPageTitle: (url: string) => Promise<string>
  fetchSiteIcon: (url: string) => Promise<DockItemIcon>
  prepareIconUpload: (file: File) => Promise<DockItemIcon>
}>()

const emit = defineEmits<{
  close: []
  save: [input: DockItemInput]
}>()

const titleId = 'dock-item-dialog-title'
const panel = ref<HTMLElement>()
const nameInput = ref<HTMLInputElement>()
const iconFileInput = ref<HTMLInputElement>()
const name = ref(props.initialValue.name)
const url = ref(props.initialValue.url)
const workingIcon = ref<DockItemIcon | undefined>(props.initialValue.icon)
const processingIcon = ref(false)
const fetchingIcon = ref(false)
const iconFeedback = ref('')
const fetchingTitle = ref(false)
const titleFeedback = ref('')
const error = ref<DockItemValidationError>()
const errorMessage = computed(() => {
  return error.value
    ? props.validationMessages[error.value]
    : ''
})
const { onKeydown } = useModalFocus(panel, nameInput, () => emit('close'))
const iconErrorMessageKeys: Partial<Record<DockIconProcessingErrorCode, NewTabMessageKey>> = {
  'animated': 'dockIconAnimatedRejected',
  'output-too-large': 'dockIconTooLarge',
  'source-too-large': 'dockIconSourceTooLarge',
  'svg': 'dockIconSvgRejected',
  'unsupported': 'dockIconUnsupported',
}
const iconPreviewUrl = computed(() => workingIcon.value
  ? getDockItemIconUrl(workingIcon.value)
  : undefined)
const previewInitial = computed(() => getDockItemInitial(name.value, props.locale))
const previewColor = computed(() => getDockItemColor(props.colorSeed))
const iconBusy = computed(() => processingIcon.value || fetchingIcon.value)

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
  emit('save', {
    ...result.value,
    ...(workingIcon.value
      ? { icon: workingIcon.value }
      : {}),
  })
}

function clearError() {
  error.value = undefined
}

async function fetchPageTitle() {
  const urlResult = validateDockItemUrl(url.value)
  if (!urlResult.valid) {
    error.value = urlResult.error
    return
  }

  const requestedUrl = urlResult.value
  error.value = undefined
  titleFeedback.value = ''
  fetchingTitle.value = true
  try {
    const granted = await requestOriginPermission(requestedUrl)
    if (!granted) {
      if (isCurrentDockUrl(requestedUrl)) {
        titleFeedback.value = props.getMessage('dockPermissionDenied')
      }
      return
    }
    if (!isCurrentDockUrl(requestedUrl)) {
      return
    }

    const fetchedTitle = await props.fetchPageTitle(requestedUrl)
    const normalizedTitle = fetchedTitle.replace(/\s+/g, ' ').trim()
    if (!normalizedTitle) {
      throw new Error('Empty page title')
    }

    if (!isCurrentDockUrl(requestedUrl)) {
      return
    }

    name.value = Array.from(normalizedTitle)
      .slice(0, DOCK_ITEM_NAME_MAX_LENGTH)
      .join('')
    clearError()
  }
  catch {
    if (isCurrentDockUrl(requestedUrl)) {
      titleFeedback.value = props.getMessage('dockTitleFetchFailed')
    }
  }
  finally {
    fetchingTitle.value = false
  }
}

function openIconPicker() {
  if (!props.disabled && !iconBusy.value) {
    iconFileInput.value?.click()
  }
}

async function onIconFileChange(event: Event) {
  const target = event.target
  if (!(target instanceof HTMLInputElement)) {
    return
  }

  const file = target.files?.[0]
  target.value = ''
  if (!file) {
    return
  }

  processingIcon.value = true
  iconFeedback.value = ''
  try {
    const icon = await props.prepareIconUpload(file)
    const normalizedIcon = {
      source: 'upload' as const,
      mediaType: icon.mediaType,
      data: icon.data,
    }
    if (!isStoredDockItemIcon(normalizedIcon)) {
      throw new Error('Invalid processed Dock icon')
    }
    workingIcon.value = normalizedIcon
  }
  catch (error) {
    iconFeedback.value = getIconProcessingError(error)
  }
  finally {
    processingIcon.value = false
  }
}

async function fetchSiteIcon() {
  const urlResult = validateDockItemUrl(url.value)
  if (!urlResult.valid) {
    error.value = urlResult.error
    return
  }

  const requestedUrl = urlResult.value
  error.value = undefined
  iconFeedback.value = ''
  fetchingIcon.value = true
  try {
    const granted = await requestOriginPermission(requestedUrl)
    if (!granted) {
      if (isCurrentDockUrl(requestedUrl)) {
        iconFeedback.value = props.getMessage('dockPermissionDenied')
      }
      return
    }
    if (!isCurrentDockUrl(requestedUrl)) {
      return
    }

    const icon = await props.fetchSiteIcon(requestedUrl)
    if (!isCurrentDockUrl(requestedUrl)) {
      return
    }
    const normalizedIcon = {
      source: 'website' as const,
      mediaType: icon.mediaType,
      data: icon.data,
    }
    if (!isStoredDockItemIcon(normalizedIcon)) {
      throw new Error('Invalid fetched Dock icon')
    }
    workingIcon.value = normalizedIcon
  }
  catch {
    if (isCurrentDockUrl(requestedUrl)) {
      iconFeedback.value = props.getMessage('dockIconFetchFailed')
    }
  }
  finally {
    fetchingIcon.value = false
  }
}

function getIconProcessingError(error: unknown): string {
  if (!(error instanceof DockIconProcessingError)) {
    return props.iconUploadFailedLabel
  }

  const key = iconErrorMessageKeys[error.code] ?? 'dockIconUploadFailed'
  return props.getMessage(key)
}

function isCurrentDockUrl(requestedUrl: string): boolean {
  const latestUrl = validateDockItemUrl(url.value)
  return latestUrl.valid && latestUrl.value === requestedUrl
}

async function requestOriginPermission(requestedUrl: string): Promise<boolean> {
  try {
    return await props.requestOriginPermission(requestedUrl)
  }
  catch {
    return false
  }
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
          <div class="mb-2 flex items-center justify-between gap-2">
            <label for="dock-item-name" class="block text-sm font-medium text-ink">
              {{ props.nameLabel }}
            </label>
            <button
              class="h-8 cursor-pointer rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink hover:bg-soft disabled:cursor-not-allowed disabled:opacity-50"
              type="button"
              :disabled="props.disabled || fetchingTitle"
              @click="fetchPageTitle"
            >
              {{ fetchingTitle ? props.fetchingPageTitleLabel : props.fetchPageTitleLabel }}
            </button>
          </div>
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
          <p
            v-if="titleFeedback"
            class="mt-2 mb-0 text-sm text-ink"
            role="status"
          >
            {{ titleFeedback }}
          </p>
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

        <div class="rounded-md border border-line bg-soft p-3">
          <p class="mt-0 mb-2 text-sm font-medium text-ink">
            {{ props.iconLabel }}
          </p>
          <div class="flex flex-wrap items-center gap-3">
            <span
              class="grid size-12 shrink-0 place-items-center overflow-hidden rounded-lg bg-surface text-base font-bold text-white"
              :style="{ backgroundColor: previewColor }"
              aria-hidden="true"
            >
              <img
                v-if="iconPreviewUrl"
                class="size-full object-cover"
                :src="iconPreviewUrl"
                alt=""
              >
              <template v-else>
                {{ previewInitial }}
              </template>
            </span>
            <input
              ref="iconFileInput"
              class="hidden"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              aria-hidden="true"
              tabindex="-1"
              :disabled="props.disabled || iconBusy"
              @change="onIconFileChange"
            >
            <button
              class="h-9 cursor-pointer rounded-md border border-line bg-surface px-3 text-sm font-medium text-ink hover:bg-soft disabled:cursor-not-allowed disabled:opacity-50"
              type="button"
              :disabled="props.disabled || iconBusy"
              @click="openIconPicker"
            >
              {{ processingIcon ? props.processingIconLabel : props.uploadIconLabel }}
            </button>
            <button
              class="h-9 cursor-pointer rounded-md border border-line bg-surface px-3 text-sm font-medium text-ink hover:bg-soft disabled:cursor-not-allowed disabled:opacity-50"
              type="button"
              :disabled="props.disabled || iconBusy"
              @click="fetchSiteIcon"
            >
              {{ fetchingIcon ? props.fetchingSiteIconLabel : props.fetchSiteIconLabel }}
            </button>
          </div>
          <p
            v-if="iconFeedback"
            class="mt-2 mb-0 text-sm text-ink"
            role="alert"
          >
            {{ iconFeedback }}
          </p>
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
