<script setup lang="ts">
import type { NewTabMessageKey } from '../messages'
import type {
  CustomSearchEngineDraft,
  CustomSearchEngineValidationIssue,
  CustomSearchEngineView,
} from '../search-engines'
import { computed, onMounted, ref } from 'vue'

import {
  normalizeCustomSearchEngineDraft,
  validateCustomSearchEngineDraft,
} from '../search-engines'

const props = defineProps<{
  engine: CustomSearchEngineView | undefined
  disabled: boolean
  getMessage: (key: NewTabMessageKey) => string
}>()

const emit = defineEmits<{
  save: [draft: CustomSearchEngineDraft]
  cancel: []
}>()

const nameErrorId = 'custom-engine-name-error'
const searchTemplateErrorId = 'custom-engine-search-template-error'
const nameInput = ref<HTMLInputElement>()
const engineName = ref(props.engine?.name ?? '')
const searchTemplate = ref(props.engine?.searchTemplate ?? '')
const validationIssues = ref<CustomSearchEngineValidationIssue[]>([])
const nameErrorKey = computed(() => validationIssues.value.find(issue => issue.field === 'name')?.messageKey)
const searchTemplateErrorKey = computed(() => validationIssues.value.find(issue => issue.field === 'searchTemplate')?.messageKey)

onMounted(() => {
  nameInput.value?.focus()
})

function clearFieldIssue(field: CustomSearchEngineValidationIssue['field']) {
  validationIssues.value = validationIssues.value.filter(issue => issue.field !== field)
}

function submitEditor() {
  const draft = {
    name: engineName.value,
    searchTemplate: searchTemplate.value,
  }
  validationIssues.value = validateCustomSearchEngineDraft(draft)
  if (validationIssues.value.length > 0) {
    return
  }

  emit('save', normalizeCustomSearchEngineDraft(draft))
}
</script>

<template>
  <form
    class="mt-4 rounded-lg border border-line bg-soft p-3"
    :aria-label="props.getMessage('customSearchEngineForm')"
    @submit.prevent="submitEditor"
  >
    <h4 class="mt-0 mb-3 text-sm font-semibold tracking-normal text-ink">
      {{ props.getMessage(props.engine ? 'editCustomEngineTitle' : 'addCustomEngineTitle') }}
    </h4>

    <label
      for="custom-engine-name"
      class="mb-1.5 block text-xs font-medium text-muted"
    >
      {{ props.getMessage('engineNameLabel') }}
    </label>
    <input
      id="custom-engine-name"
      ref="nameInput"
      v-model="engineName"
      class="h-10 w-full rounded-md border border-line bg-canvas px-3 text-sm text-ink outline-none focus:border-accent disabled:cursor-not-allowed disabled:opacity-50"
      type="text"
      :aria-label="props.getMessage('engineNameLabel')"
      :aria-invalid="nameErrorKey ? 'true' : undefined"
      :aria-describedby="nameErrorKey ? nameErrorId : undefined"
      :disabled="props.disabled"
      autocomplete="off"
      @input="clearFieldIssue('name')"
    >
    <p
      v-if="nameErrorKey"
      :id="nameErrorId"
      class="mt-1.5 mb-0 text-xs leading-snug text-accent"
      aria-live="polite"
    >
      {{ props.getMessage(nameErrorKey) }}
    </p>

    <label
      for="custom-engine-search-template"
      class="mt-3 mb-1.5 block text-xs font-medium text-muted"
    >
      {{ props.getMessage('searchTemplateLabel') }}
    </label>
    <input
      id="custom-engine-search-template"
      v-model="searchTemplate"
      class="h-10 w-full rounded-md border border-line bg-canvas px-3 text-sm text-ink outline-none focus:border-accent disabled:cursor-not-allowed disabled:opacity-50"
      type="text"
      inputmode="url"
      :aria-label="props.getMessage('searchTemplateLabel')"
      :aria-invalid="searchTemplateErrorKey ? 'true' : undefined"
      :aria-describedby="searchTemplateErrorKey ? searchTemplateErrorId : undefined"
      :placeholder="props.getMessage('searchTemplatePlaceholder')"
      :disabled="props.disabled"
      autocomplete="off"
      spellcheck="false"
      @input="clearFieldIssue('searchTemplate')"
    >
    <p
      v-if="searchTemplateErrorKey"
      :id="searchTemplateErrorId"
      class="mt-1.5 mb-0 text-xs leading-snug text-accent"
      aria-live="polite"
    >
      {{ props.getMessage(searchTemplateErrorKey) }}
    </p>

    <div class="mt-4 flex justify-end gap-2">
      <button
        class="h-9 cursor-pointer rounded-md border border-line bg-transparent px-3 text-sm text-ink hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50"
        type="button"
        :disabled="props.disabled"
        @click="emit('cancel')"
      >
        {{ props.getMessage('cancel') }}
      </button>
      <button
        class="h-9 cursor-pointer rounded-md border-0 bg-accent px-3.5 text-sm font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        type="submit"
        :disabled="props.disabled"
      >
        {{ props.getMessage('saveSearchEngine') }}
      </button>
    </div>
  </form>
</template>
