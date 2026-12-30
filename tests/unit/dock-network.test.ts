import type { DockFetch } from '@/entrypoints/newtab/dock-network'

import { describe, expect, it, vi } from 'vitest'

import {
  DOCK_HTML_MAX_BYTES,
  fetchDockPageTitle,
  fetchDockSiteIcon,
  getDockOriginPermissionPattern,
} from '@/entrypoints/newtab/dock-network'

const PNG_BYTES = Uint8Array.from([
  0x89,
  0x50,
  0x4E,
  0x47,
  0x0D,
  0x0A,
  0x1A,
  0x0A,
])
const WEBSITE_ICON = {
  source: 'website',
  mediaType: 'image/png',
  data: 'iVBORw0KGgo=',
} as const

describe('dock network boundaries', () => {
  it('derives a narrow host permission pattern from the target origin', () => {
    expect(getDockOriginPermissionPattern('https://Docs.Example.com:8443/path?q=1'))
      .toBe('https://docs.example.com/*')
    expect(getDockOriginPermissionPattern('http://127.0.0.1:8080/start'))
      .toBe('http://127.0.0.1/*')
    expect(getDockOriginPermissionPattern('ftp://example.com/file')).toBeUndefined()
  })

  it.each([
    'https://*',
    'https://*.example.com',
    'https://%2A.example.com/path',
    'https://%2a.example.com/path',
    'https://*%2eexample.com/path',
  ])('refuses to derive an optional host permission pattern for wildcard authority: %s', (url) => {
    expect(getDockOriginPermissionPattern(url)).toBeUndefined()
  })

  it('fetches and normalizes a page title without credentials or automatic redirects', async () => {
    const fetchImpl = vi.fn<DockFetch>(async () => new Response(
      '<!doctype html><title>  Example   Documentation  </title>',
      {
        headers: { 'content-type': 'text/html' },
      },
    ))

    await expect(fetchDockPageTitle('https://docs.example/start', fetchImpl))
      .resolves
      .toBe('Example Documentation')
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://docs.example/start',
      expect.objectContaining({
        credentials: 'omit',
        redirect: 'manual',
      }),
    )
  })

  it('rejects a cross-origin redirect without requesting the unrelated origin', async () => {
    const fetchImpl = vi.fn<DockFetch>(async () => new Response(null, {
      status: 302,
      headers: {
        location: 'https://unrelated.example/title',
      },
    }))

    await expect(fetchDockPageTitle('https://docs.example/start', fetchImpl))
      .rejects
      .toThrow()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(fetchImpl.mock.calls.map(call => call[0])).toEqual([
      'https://docs.example/start',
    ])
  })

  it('refuses a browser opaque redirect without issuing another request', async () => {
    const fetchImpl = vi.fn<DockFetch>(async () => createOpaqueRedirectResponse())

    await expect(fetchDockPageTitle('https://docs.example/start', fetchImpl))
      .rejects
      .toThrow(/redirect/i)
    expect(fetchImpl.mock.calls.map(call => call[0])).toEqual([
      'https://docs.example/start',
    ])
  })

  it('refuses a same-origin 3xx redirect without following its Location', async () => {
    const fetchImpl = vi.fn<DockFetch>(async () => new Response(null, {
      status: 302,
      headers: {
        location: '/final',
      },
    }))

    await expect(fetchDockPageTitle('https://docs.example/start', fetchImpl))
      .rejects
      .toThrow(/redirect/i)
    expect(fetchImpl.mock.calls.map(call => call[0])).toEqual([
      'https://docs.example/start',
    ])
  })

  it('rejects declared and streamed response bodies above the bound', async () => {
    const declaredTooLarge = vi.fn<DockFetch>(async () => new Response('<title>Large</title>', {
      headers: {
        'content-length': String(DOCK_HTML_MAX_BYTES + 1),
      },
    }))
    await expect(fetchDockPageTitle('https://docs.example/', declaredTooLarge))
      .rejects
      .toThrow()

    const streamedTooLarge = vi.fn<DockFetch>(async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(DOCK_HTML_MAX_BYTES + 1))
        controller.close()
      },
    })))
    await expect(fetchDockPageTitle('https://docs.example/', streamedTooLarge))
      .rejects
      .toThrow()
  })

  it('aborts a stalled request when the bounded timeout expires', async () => {
    let requestAborted = false
    const fetchImpl = vi.fn<DockFetch>((_input, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          requestAborted = true
          reject(new Error('aborted'))
        }, { once: true })
      })
    })
    const testDeadline = new Promise<never>((_resolve, reject) => {
      setTimeout(() => reject(new Error('Test deadline exceeded')), 250)
    })

    await expect(Promise.race([
      fetchDockPageTitle('https://docs.example/stalled', fetchImpl, { timeoutMs: 20 }),
      testDeadline,
    ])).rejects.toThrow('Dock request timed out')

    expect(requestAborted).toBe(true)
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://docs.example/stalled',
      expect.objectContaining({
        signal: expect.any(AbortSignal),
      }),
    )
  })

  it('skips cross-origin icon links and requests only a same-origin icon', async () => {
    const fetchImpl = vi.fn<DockFetch>(async (input) => {
      if (input === 'https://docs.example/start') {
        return new Response(`
          <link rel="icon" href="https://cdn.unrelated.example/icon.png">
          <link rel="icon" href="/assets/site-icon.png">
        `)
      }
      if (input === 'https://docs.example/assets/site-icon.png') {
        return new Response(PNG_BYTES)
      }
      throw new Error(`Unexpected request: ${input}`)
    })
    const prepareIcon = vi.fn(async () => WEBSITE_ICON)

    await expect(fetchDockSiteIcon('https://docs.example/start', {
      fetch: fetchImpl,
      prepareIcon,
    })).resolves.toEqual(WEBSITE_ICON)

    expect(fetchImpl.mock.calls.map(call => call[0])).toEqual([
      'https://docs.example/start',
      'https://docs.example/assets/site-icon.png',
    ])
    for (const call of fetchImpl.mock.calls) {
      expect(call[1]).toEqual(expect.objectContaining({
        credentials: 'omit',
        redirect: 'manual',
      }))
    }
  })

  it('falls back to the target origin favicon when page discovery fails', async () => {
    const fetchImpl = vi.fn<DockFetch>(async (input) => {
      if (input === 'https://docs.example/start') {
        throw new Error('Page unavailable')
      }
      if (input === 'https://docs.example/favicon.ico') {
        return new Response(PNG_BYTES)
      }
      throw new Error(`Unexpected request: ${input}`)
    })
    const prepareIcon = vi.fn(async () => WEBSITE_ICON)

    await expect(fetchDockSiteIcon('https://docs.example/start', {
      fetch: fetchImpl,
      prepareIcon,
    })).resolves.toEqual(WEBSITE_ICON)

    expect(fetchImpl.mock.calls.map(call => call[0])).toEqual([
      'https://docs.example/start',
      'https://docs.example/favicon.ico',
    ])
  })

  it('does not request a fallback favicon when page discovery gets an opaque redirect', async () => {
    const fetchImpl = vi.fn<DockFetch>(async () => createOpaqueRedirectResponse())
    const prepareIcon = vi.fn(async () => WEBSITE_ICON)

    await expect(fetchDockSiteIcon('https://docs.example/start', {
      fetch: fetchImpl,
      prepareIcon,
    })).rejects.toThrow(/redirect/i)

    expect(fetchImpl.mock.calls.map(call => call[0])).toEqual([
      'https://docs.example/start',
    ])
    expect(prepareIcon).not.toHaveBeenCalled()
  })

  it('stops icon discovery immediately when an icon candidate redirects', async () => {
    const fetchImpl = vi.fn<DockFetch>(async (input) => {
      if (input === 'https://docs.example/start') {
        return new Response('<link rel="icon" href="/site.png">')
      }
      if (input === 'https://docs.example/site.png') {
        return createOpaqueRedirectResponse()
      }
      throw new Error(`Unexpected request: ${input}`)
    })
    const prepareIcon = vi.fn(async () => WEBSITE_ICON)

    await expect(fetchDockSiteIcon('https://docs.example/start', {
      fetch: fetchImpl,
      prepareIcon,
    })).rejects.toThrow(/redirect/i)

    expect(fetchImpl.mock.calls.map(call => call[0])).toEqual([
      'https://docs.example/start',
      'https://docs.example/site.png',
    ])
    expect(prepareIcon).not.toHaveBeenCalled()
  })
})

function createOpaqueRedirectResponse(): Response {
  const response = new Response(null)
  Object.defineProperties(response, {
    ok: { value: false },
    status: { value: 0 },
    type: { value: 'opaqueredirect' },
  })
  return response
}
