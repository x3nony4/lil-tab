<script setup lang="ts">
import { browser } from 'wxt/browser'

const locale = browser.i18n.getUILanguage()
const now = new Date()
const title = browser.i18n.getMessage('pageTitle')
const dateText = new Intl.DateTimeFormat(locale, {
  month: 'long',
  day: 'numeric',
  weekday: 'long',
}).format(now)
const timeText = new Intl.DateTimeFormat(locale, {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
}).format(now)
</script>

<template>
  <main class="grid min-h-screen place-items-center px-6 py-12">
    <section class="flex max-w-2xl flex-col items-center text-center">
      <p class="mb-6 text-sm font-medium tracking-[0.18em] text-muted uppercase">
        {{ dateText }}
      </p>
      <time
        :datetime="now.toISOString()"
        class="text-7xl font-semibold tracking-tight text-ink sm:text-8xl md:text-9xl"
      >
        {{ timeText }}
      </time>
      <h1 class="mt-8 text-lg font-medium text-muted">
        {{ title }}
      </h1>
    </section>
  </main>
</template>
