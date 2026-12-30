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
      channel: 'chrome',
      headless: true,
      // Branded Chrome ignores --load-extension, so load through CDP with extensions enabled.
      ignoreDefaultArgs: ['--disable-extensions'],
    })

    const browser = context.browser()
    if (!browser) {
      throw new Error('Expected a browser instance for the Chrome extension context')
    }
    const session = await browser.newBrowserCDPSession()
    try {
      await session.send('Extensions.loadUnpacked', { path: extensionPath })
    }
    finally {
      await session.detach()
    }

    await use(context)
    await context.close()
  },
})

export { expect } from '@playwright/test'
