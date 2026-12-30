import type { BrowserContext } from '@playwright/test'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test as base, chromium } from '@playwright/test'

const extensionPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../.output/chrome-mv3',
)

export const test = base.extend<{
  extensionContext: BrowserContext
}>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires destructuring even when no fixtures are requested
  extensionContext: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      args: [
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`,
      ],
    })

    await use(context)
    await context.close()
  },
})

export { expect } from '@playwright/test'
