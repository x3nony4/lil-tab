import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import App from '@/entrypoints/newtab/App.vue'

const { getMessage } = vi.hoisted(() => ({
  getMessage: vi.fn(),
}))

vi.mock('wxt/browser', () => ({
  browser: {
    i18n: {
      getMessage,
      getUILanguage: () => 'zh-CN',
    },
  },
}))

describe('app', () => {
  beforeEach(() => {
    getMessage.mockImplementation((key: string) => {
      const messages: Record<string, string> = {
        pageTitle: '微页 - LilTab',
      }

      return messages[key] ?? ''
    })
  })

  it('renders the localized page title and current time', () => {
    const wrapper = mount(App)

    expect(wrapper.get('h1').text()).toBe('微页 - LilTab')
    expect(wrapper.get('time').attributes('datetime')).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })
})
