import type { Ref } from 'vue'
import { onMounted } from 'vue'

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

export function useModalFocus<T extends HTMLElement>(
  panel: Ref<HTMLElement | undefined>,
  initialFocus: Ref<T | undefined>,
  onEscape: () => void,
) {
  onMounted(() => {
    initialFocus.value?.focus()
  })

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault()
      onEscape()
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
      ...panel.value.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
    ].filter(element => !element.hasAttribute('hidden'))
  }

  return {
    onKeydown,
  }
}
