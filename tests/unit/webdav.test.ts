import type { PortableConfig } from '@/entrypoints/newtab/portable-config'

import { describe, expect, it, vi } from 'vitest'

import { parseLocalConfig } from '@/entrypoints/newtab/config'
import {
  createPortableConfig,
  getWebDavConfigFileUrl,
  getWebDavOriginPermissionPattern,
  parseLocalSyncConfig,
  parsePortableConfig,
  parsePortableConfigJson,
  serializePortableConfig,
  validateWebDavConnectionInput,
  validateWebDavDirectoryUrl,
} from '@/entrypoints/newtab/portable-config'
import { createWebDavClient } from '@/entrypoints/newtab/webdav-client'
import {
  parseStrongWebDavEtag,
  parseWebDavEtag,
} from '@/entrypoints/newtab/webdav-etag'
import { WebDavContractServer } from './helpers/webdav-contract-server'

const PORTABLE_CONFIG: PortableConfig = {
  format: 'lil-tab-portable-config',
  schemaVersion: 1,
  search: {
    defaultEngine: 'custom-docs',
    customEngines: [
      {
        id: 'custom-docs',
        name: 'Docs',
        searchTemplate: 'https://search.example/?q={query}',
      },
    ],
  },
  dock: {
    items: [
      {
        id: 'docs',
        name: 'Docs',
        url: 'https://docs.example/',
      },
    ],
  },
}

describe('webdav connection boundaries', () => {
  it('normalizes an HTTPS directory and derives one fixed dedicated file URL', () => {
    expect(validateWebDavDirectoryUrl('  https://Dav.Example/root  ')).toEqual({
      valid: true,
      value: 'https://dav.example/root/',
    })
    expect(getWebDavConfigFileUrl('https://dav.example/root')).toBe(
      'https://dav.example/root/lil-tab.json',
    )
    expect(getWebDavOriginPermissionPattern('https://dav.example/root')).toBe(
      'https://dav.example/*',
    )
  })

  it.each([
    '',
    'http://dav.example/root',
    'ftp://dav.example/root',
    'not a url',
    'https://user:secret@dav.example/root',
    'https://@dav.example/root',
    'https://:@dav.example/root',
    'https://*',
    'https://*.example.com/root',
    'https://%2a.example.com/root',
    'https://dav.example/root?token=secret',
    'https://dav.example/root#fragment',
    'https://dav.example/root?',
    'https://dav.example/root#',
    'https://dav.example/root\\escape',
  ])('rejects unsafe or non-directory URL: %s', (value) => {
    expect(validateWebDavDirectoryUrl(value).valid).toBe(false)
    expect(getWebDavConfigFileUrl(value)).toBeUndefined()
    expect(getWebDavOriginPermissionPattern(value)).toBeUndefined()
  })

  it('requires a normalized URL and non-empty bounded credentials', () => {
    expect(validateWebDavConnectionInput({
      directoryUrl: 'https://dav.example/config',
      username: 'alice',
      password: 'app-password',
    })).toEqual({
      valid: true,
      value: {
        directoryUrl: 'https://dav.example/config/',
        username: 'alice',
        password: 'app-password',
      },
    })
    expect(validateWebDavConnectionInput({
      directoryUrl: 'https://dav.example/config/',
      username: '  ',
      password: 'secret',
    })).toEqual({ valid: false, error: 'username-required' })
    expect(validateWebDavConnectionInput({
      directoryUrl: 'https://dav.example/config/',
      username: 'alice',
      password: '',
    })).toEqual({ valid: false, error: 'password-required' })
  })

  it('strictly parses local connection metadata and rejects partial or unsafe sections', () => {
    const stored = {
      connection: {
        directoryUrl: 'https://dav.example/root/',
        username: 'alice',
        password: 'secret',
        enabled: true,
      },
      baseline: {
        etag: '"etag-1"',
        checkedAt: '2026-12-30T08:00:00.000Z',
      },
    }

    expect(parseLocalSyncConfig(stored)).toEqual({
      ...stored,
      baseline: {
        ...stored.baseline,
        dirty: false,
      },
    })
    expect(parseLocalSyncConfig({
      connection: stored.connection,
    })).toBeUndefined()
    expect(parseLocalSyncConfig({
      ...stored,
      connection: {
        ...stored.connection,
        directoryUrl: 'http://dav.example/root/',
      },
    })).toBeUndefined()
    expect(parseLocalSyncConfig({
      ...stored,
      unexpected: true,
    })).toBeUndefined()
  })
})

describe('portable remote document', () => {
  it('contains only portable Dock and search fields', () => {
    const sourceWithLocalState = {
      defaultEngine: 'custom-docs',
      customEngines: PORTABLE_CONFIG.search.customEngines,
      dockItems: PORTABLE_CONFIG.dock.items,
      appearance: {
        theme: 'dark',
      },
      browser: {
        dockEnabled: true,
      },
      directoryUrl: 'https://dav.example/private-root/',
      username: 'alice',
      password: 'app-password',
      searchTerm: 'private query',
    } as const
    const portable = createPortableConfig(sourceWithLocalState)

    expect(portable).toEqual(PORTABLE_CONFIG)
    const serialized = serializePortableConfig(portable)
    expect(JSON.parse(serialized)).toEqual(PORTABLE_CONFIG)
    expect(serialized).not.toMatch(/appearance|dockEnabled|directoryUrl|username|password|etag|checkedAt|private query/)
    expect(serialized).not.toContain('dav.example')
    expect(serialized).not.toContain('app-password')
  })

  it('distinguishes valid, corrupt, unsupported format, and unsupported version', () => {
    expect(parsePortableConfig(PORTABLE_CONFIG)).toEqual({
      status: 'valid',
      config: PORTABLE_CONFIG,
    })
    expect(parsePortableConfigJson('{')).toEqual({ status: 'invalid-json' })
    expect(parsePortableConfig({
      ...PORTABLE_CONFIG,
      unexpected: true,
    })).toEqual({ status: 'invalid-document' })
    expect(parsePortableConfig({
      ...PORTABLE_CONFIG,
      format: 'another-app',
    })).toEqual({ status: 'unsupported-format' })
    expect(parsePortableConfig({
      ...PORTABLE_CONFIG,
      schemaVersion: 2,
    })).toEqual({ status: 'unsupported-version' })
  })
})

describe('local webdav sync metadata compatibility', () => {
  const baseConfig = {
    schemaVersion: 2,
    appearance: {
      theme: 'dark',
    },
    search: {
      defaultEngine: 'bing',
      customEngines: [],
    },
    browser: {
      dockEnabled: false,
    },
    dock: {
      items: [],
    },
  } as const

  it('keeps existing v2 configuration without sync metadata backward-readable', () => {
    expect(parseLocalConfig(baseConfig)).toEqual({
      status: 'valid',
      migrated: false,
      config: baseConfig,
    })
  })

  it('normalizes a missing legacy dirty marker to false in memory', () => {
    const sync = {
      connection: {
        directoryUrl: 'https://dav.example/root/',
        username: 'alice',
        password: 'app-password',
        enabled: false,
      },
      baseline: {
        etag: '"etag-1"',
        checkedAt: '2026-12-30T08:00:00.000Z',
      },
    }

    expect(parseLocalConfig({
      ...baseConfig,
      sync,
    })).toEqual({
      status: 'valid',
      migrated: false,
      config: {
        ...baseConfig,
        sync: {
          ...sync,
          baseline: {
            ...sync.baseline,
            dirty: false,
          },
        },
      },
    })
  })

  it('normalizes dirty to a boolean and rejects non-boolean values', () => {
    const baseSync = {
      connection: {
        directoryUrl: 'https://dav.example/root/',
        username: 'alice',
        password: 'app-password',
        enabled: true,
      },
      baseline: {
        etag: '"etag-1"',
        checkedAt: '2026-12-30T08:00:00.000Z',
      },
    }
    const dirtySync = {
      ...baseSync,
      baseline: {
        ...baseSync.baseline,
        dirty: true,
      },
    }

    expect(parseLocalConfig(baseConfig).status).toBe('valid')
    expect(parseLocalConfig({
      ...baseConfig,
      sync: dirtySync,
    })).toEqual({
      status: 'valid',
      migrated: false,
      config: {
        ...baseConfig,
        sync: dirtySync,
      },
    })
    expect(parseLocalConfig({
      ...baseConfig,
      sync: baseSync,
    })).toEqual({
      status: 'valid',
      migrated: false,
      config: {
        ...baseConfig,
        sync: {
          ...baseSync,
          baseline: {
            ...baseSync.baseline,
            dirty: false,
          },
        },
      },
    })
    expect(parseLocalConfig({
      ...baseConfig,
      sync: {
        ...baseSync,
        baseline: {
          ...baseSync.baseline,
          dirty: 'yes',
        },
      },
    })).toEqual({ status: 'invalid' })
  })

  it('accepts an optional canonical automatic-check attempt marker without requiring migration', () => {
    const sync = {
      connection: {
        directoryUrl: 'https://dav.example/root/',
        username: 'alice',
        password: 'app-password',
        enabled: true,
      },
      baseline: {
        etag: '"etag-1"',
        checkedAt: '2026-12-30T08:00:00.000Z',
        autoCheckAttemptedAt: '2026-12-30T08:06:00.000Z',
      },
    }

    expect(parseLocalConfig({
      ...baseConfig,
      sync,
    })).toEqual({
      status: 'valid',
      migrated: false,
      config: {
        ...baseConfig,
        sync: {
          ...sync,
          baseline: {
            ...sync.baseline,
            dirty: false,
          },
        },
      },
    })
    expect(parseLocalConfig({
      ...baseConfig,
      sync: {
        ...sync,
        baseline: {
          ...sync.baseline,
          autoCheckAttemptedAt: '2026-12-30T08:06:00Z',
        },
      },
    })).toEqual({ status: 'invalid' })
  })

  it.each([
    [
      'partial connection metadata',
      {
        connection: { directoryUrl: 'https://dav.example/' },
      },
    ],
    [
      'unsafe directory URL',
      {
        connection: {
          directoryUrl: 'http://dav.example/',
          username: 'alice',
          password: 'secret',
          enabled: true,
        },
        baseline: {
          etag: '"etag-1"',
          checkedAt: '2026-12-30T08:00:00.000Z',
        },
      },
    ],
    [
      'unknown sync field',
      {
        connection: {
          directoryUrl: 'https://dav.example/',
          username: 'alice',
          password: 'secret',
          enabled: true,
        },
        baseline: {
          etag: '"etag-1"',
          checkedAt: '2026-12-30T08:00:00.000Z',
        },
        extra: true,
      },
    ],
  ])('rejects invalid local sync data: %s', (_label, sync) => {
    expect(parseLocalConfig({
      ...baseConfig,
      sync,
    })).toEqual({ status: 'invalid' })
  })

  it('accepts a strong HTTP entity tag in a persisted conditional baseline', () => {
    expect(parseLocalSyncConfig({
      connection: {
        directoryUrl: 'https://dav.example/root/',
        username: 'alice',
        password: 'app-password',
        enabled: true,
      },
      baseline: {
        etag: '"etag-1"',
        checkedAt: '2026-12-30T08:00:00.000Z',
      },
    })?.baseline).toEqual({
      etag: '"etag-1"',
      checkedAt: '2026-12-30T08:00:00.000Z',
      dirty: false,
    })
  })

  it('accepts and persists a strong entity tag containing obs-text bytes 0x80 and 0x9F', () => {
    const etag = '"obs\u0080\u009Ftext"'
    expect(parseLocalSyncConfig({
      connection: {
        directoryUrl: 'https://dav.example/root/',
        username: 'alice',
        password: 'app-password',
        enabled: true,
      },
      baseline: {
        etag,
        checkedAt: '2026-12-30T08:00:00.000Z',
      },
    })?.baseline.etag).toBe(etag)
  })

  it.each([
    'W/"etag-1"',
    'etag-1',
    'w/"etag-1"',
    '"etag-1',
    'etag-1"',
    '"etag"1"',
    'W/ "etag-1"',
    '"etag 1"',
    '"etag😀1"',
    '"etag\t1"',
    '"etag\u00001"',
    '"etag\u001F1"',
    '"etag\u007F1"',
    '"etag\u01001"',
  ])('rejects invalid persisted entity tag: %s', (etag) => {
    expect(parseLocalSyncConfig({
      connection: {
        directoryUrl: 'https://dav.example/root/',
        username: 'alice',
        password: 'app-password',
        enabled: true,
      },
      baseline: {
        etag,
        checkedAt: '2026-12-30T08:00:00.000Z',
      },
    })).toBeUndefined()
  })
})

describe('webdav entity tag validation', () => {
  it.each([
    '"etag-1"',
    'W/"etag-1"',
    '""',
    '"obs\u0080\u009F\u00FFtext"',
  ])('accepts valid HTTP entity tag: %s', (etag) => {
    expect(parseWebDavEtag(etag)).toBe(etag)
  })

  it.each([
    'etag-1',
    'w/"etag-1"',
    '"etag-1',
    'etag-1"',
    '"etag"1"',
    '"etag\\"1"',
    'W/ "etag-1"',
    '"etag 1"',
    '"etag😀1"',
    '"etag\t1"',
    '"etag\n1"',
    '"etag\r1"',
    '"etag\u00001"',
    '"etag\u001F1"',
    '"etag\u007F1"',
    '"etag\u01001"',
    `"${'a'.repeat(1023)}"`,
  ])('rejects invalid HTTP entity tag: %s', (etag) => {
    expect(parseWebDavEtag(etag)).toBeUndefined()
  })

  it('accepts an entity tag at the shared length boundary', () => {
    const etag = `"${'a'.repeat(1022)}"`
    expect(etag).toHaveLength(1024)
    expect(parseWebDavEtag(etag)).toBe(etag)
  })

  it('distinguishes strong conditional tags from unsupported weak tags', () => {
    expect(parseStrongWebDavEtag('"etag-1"')).toEqual({
      valid: true,
      value: '"etag-1"',
    })
    expect(parseStrongWebDavEtag('W/"etag-1"')).toEqual({
      valid: false,
      reason: 'unsupported-etag',
    })
    expect(parseStrongWebDavEtag('etag-1')).toEqual({
      valid: false,
      reason: 'invalid-etag',
    })
    expect(parseStrongWebDavEtag('"obs\u0080\u009Ftext"')).toEqual({
      valid: true,
      value: '"obs\u0080\u009Ftext"',
    })
  })
})

describe('webdav client contract', () => {
  const connection = {
    directoryUrl: 'https://dav.example/root/',
    username: 'alice',
    password: 'app-password',
  }
  const fileUrl = 'https://dav.example/root/lil-tab.json'

  it('reads the exact fixed file with Basic Auth and no listing request', async () => {
    const server = new WebDavContractServer({
      fileUrl,
      content: serializePortableConfig(PORTABLE_CONFIG),
      etag: '"etag-1"',
    })
    const client = createWebDavClient({ fetch: server.fetch })

    await expect(client.readConfig(connection)).resolves.toEqual({
      status: 'found',
      document: PORTABLE_CONFIG,
      etag: '"etag-1"',
    })

    expect(server.requests).toHaveLength(1)
    expect(server.unexpectedRequests).toEqual([])
    expect(server.requests[0]).toEqual(expect.objectContaining({
      url: fileUrl,
      method: 'GET',
    }))
    expect(server.requests[0]?.headers).toEqual(expect.objectContaining({
      authorization: `Basic ${btoa('alice:app-password')}`,
      accept: 'application/json',
    }))
    expect(server.requests.some(request => request.method === 'PROPFIND')).toBe(false)
  })

  it('conditionally checks with If-None-Match and handles 304 without consuming a response body', async () => {
    const bodyReader = vi.fn()
    const arrayBuffer = vi.fn()
    const client = createWebDavClient({
      fetch: async (_input, init) => {
        expect(new Headers(init.headers).get('if-none-match')).toBe('"etag-1"')
        return {
          body: {
            getReader: bodyReader,
          },
          headers: new Headers({ etag: '"etag-1"' }),
          redirected: false,
          status: 304,
          type: 'basic',
          url: fileUrl,
          arrayBuffer,
        } as unknown as Response
      },
    })

    await expect(client.readConfig(connection, {
      ifNoneMatch: '"etag-1"',
    })).resolves.toEqual({
      status: 'not-modified',
      etag: '"etag-1"',
    })
    expect(bodyReader).not.toHaveBeenCalled()
    expect(arrayBuffer).not.toHaveBeenCalled()
  })

  it('uses the conditional GET ETag when a 304 omits ETag, but rejects invalid or weak values', async () => {
    const conditionalClient = (etag?: string) => createWebDavClient({
      fetch: async () => new Response(null, {
        status: 304,
        ...(etag === undefined
          ? {}
          : {
              headers: {
                etag,
              },
            }),
      }),
    })

    await expect(conditionalClient().readConfig(connection, {
      ifNoneMatch: '"etag-1"',
    })).resolves.toEqual({
      status: 'not-modified',
      etag: '"etag-1"',
    })
    await expect(conditionalClient('W/"etag-2"').readConfig(connection, {
      ifNoneMatch: '"etag-1"',
    })).resolves.toEqual({
      status: 'failure',
      reason: 'unsupported-etag',
    })
    await expect(conditionalClient('bad').readConfig(connection, {
      ifNoneMatch: '"etag-1"',
    })).resolves.toEqual({
      status: 'failure',
      reason: 'invalid-etag',
    })
  })

  it('rejects weak conditional GET input without sending a request', async () => {
    const fetch = vi.fn()
    const client = createWebDavClient({ fetch })

    await expect(client.readConfig(connection, {
      ifNoneMatch: 'W/"etag-1"',
    })).resolves.toEqual({
      status: 'failure',
      reason: 'unsupported-etag',
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('uses non-credentialed, no-store, fail-closed fetch options', async () => {
    const server = new WebDavContractServer({
      fileUrl,
      content: serializePortableConfig(PORTABLE_CONFIG),
      etag: '"etag-1"',
    })
    let requestInit: RequestInit | undefined
    const client = createWebDavClient({
      fetch: (input, init) => {
        requestInit = init
        return server.fetch(input, init)
      },
    })

    await client.readConfig(connection)

    expect(requestInit).toEqual(expect.objectContaining({
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'manual',
      referrerPolicy: 'no-referrer',
      signal: expect.any(AbortSignal),
    }))
  })

  it('classifies missing files, authentication, permission, and generic server failures', async () => {
    const missing = new WebDavContractServer({ fileUrl })
    await expect(
      createWebDavClient({ fetch: missing.fetch }).readConfig(connection),
    ).resolves.toEqual({ status: 'missing' })

    const unauthorized = new WebDavContractServer({
      fileUrl,
      content: serializePortableConfig(PORTABLE_CONFIG),
      etag: '"etag-1"',
      password: 'different-password',
    })
    await expect(
      createWebDavClient({ fetch: unauthorized.fetch }).readConfig(connection),
    ).resolves.toEqual({
      status: 'failure',
      reason: 'authentication',
    })

    for (const [status, reason] of [
      [403, 'forbidden'],
      [500, 'server'],
      [503, 'server'],
    ] as const) {
      const server = new WebDavContractServer({ fileUrl })
      server.failNext('GET', status)
      await expect(
        createWebDavClient({ fetch: server.fetch }).readConfig(connection),
      ).resolves.toEqual({
        status: 'failure',
        reason,
      })
    }
  })

  it.each([
    'etag-1',
    '"etag"1"',
    '"etag\t1"',
    '"etag\u00001"',
  ])('rejects invalid wire entity tag from GET: %s', async (etag) => {
    const client = createWebDavClient({
      fetch: async () => responseWithRawEtag(
        serializePortableConfig(PORTABLE_CONFIG),
        etag,
      ),
    })

    await expect(client.readConfig(connection)).resolves.toEqual({
      status: 'failure',
      reason: 'invalid-etag',
    })
  })

  it('rejects a missing ETag from GET without producing a usable remote baseline', async () => {
    const client = createWebDavClient({
      fetch: async () => new Response(
        serializePortableConfig(PORTABLE_CONFIG),
        {
          status: 200,
          headers: {
            'content-type': 'application/json',
          },
        },
      ),
    })

    await expect(client.readConfig(connection)).resolves.toEqual({
      status: 'failure',
      reason: 'invalid-etag',
    })
  })

  it('handles missing, invalid, and weak ETags returned by PUT without trusting an unverified baseline', async () => {
    for (const [rawEtag, expected] of [
      [
        null,
        { status: 'written', etag: '"etag-2"' },
      ],
      [
        'etag-1',
        { status: 'failure', reason: 'invalid-etag' },
      ],
      [
        '"etag\u00001"',
        { status: 'failure', reason: 'invalid-etag' },
      ],
      [
        'W/"etag-1"',
        { status: 'failure', reason: 'unsupported-etag' },
      ],
    ] as const) {
      const server = new WebDavContractServer({ fileUrl })
      const client = createWebDavClient({
        fetch: async (input, init = {}) => {
          const response = await server.fetch(input, init)
          if ((init.method ?? 'GET').toUpperCase() !== 'PUT') {
            return response
          }
          return rawEtag === null
            ? new Response(null, { status: response.status })
            : responseWithRawEtag(null, rawEtag, response.status)
        },
      })

      await expect(client.writeConfig({
        ...connection,
        document: PORTABLE_CONFIG,
        precondition: {
          kind: 'create',
        },
      })).resolves.toEqual(expected)
      expect(server.requests.map(request => request.method)).toEqual(
        rawEtag === null
          ? ['PUT', 'GET']
          : ['PUT'],
      )
    }
  })

  it('rejects a weak wire entity tag from GET as unsupported', async () => {
    const client = createWebDavClient({
      fetch: async () => responseWithRawEtag(
        serializePortableConfig(PORTABLE_CONFIG),
        'W/"etag-1"',
      ),
    })

    await expect(client.readConfig(connection)).resolves.toEqual({
      status: 'failure',
      reason: 'unsupported-etag',
    })
  })

  it('accepts a strong wire entity tag containing obs-text bytes from GET', async () => {
    const etag = '"obs\u0080\u009Ftext"'
    const client = createWebDavClient({
      fetch: async () => responseWithRawEtag(
        serializePortableConfig(PORTABLE_CONFIG),
        etag,
      ),
    })

    await expect(client.readConfig(connection)).resolves.toEqual({
      status: 'found',
      document: PORTABLE_CONFIG,
      etag,
    })
  })

  it('refuses to issue an If-Match overwrite with a weak precondition tag', async () => {
    const server = new WebDavContractServer({
      fileUrl,
      content: serializePortableConfig(PORTABLE_CONFIG),
      etag: '"etag-1"',
    })
    const client = createWebDavClient({ fetch: server.fetch })

    await expect(client.writeConfig({
      ...connection,
      document: PORTABLE_CONFIG,
      precondition: {
        kind: 'replace',
        etag: 'W/"etag-1"',
      },
    })).resolves.toEqual({
      status: 'failure',
      reason: 'unsupported-etag',
    })
    expect(server.requests).toEqual([])
  })

  it.each([
    ['invalid JSON', '{', 'invalid-json'],
    [
      'invalid document',
      JSON.stringify({ format: PORTABLE_CONFIG.format }),
      'invalid-document',
    ],
    [
      'unknown format',
      JSON.stringify({ ...PORTABLE_CONFIG, format: 'other' }),
      'unsupported-format',
    ],
    [
      'unknown version',
      JSON.stringify({ ...PORTABLE_CONFIG, schemaVersion: 2 }),
      'unsupported-version',
    ],
  ])('classifies remote %s without attempting to overwrite it', async (_label, content, reason) => {
    const server = new WebDavContractServer({
      fileUrl,
      content,
      etag: '"etag-1"',
    })
    const client = createWebDavClient({ fetch: server.fetch })

    await expect(client.readConfig(connection)).resolves.toEqual({
      status: 'failure',
      reason,
    })
    expect(server.requests.map(request => request.method)).toEqual(['GET'])
  })

  it('rejects malformed UTF-8 instead of accepting replacement characters in remote JSON', async () => {
    const documentWithReplacementText = createPortableConfig({
      defaultEngine: 'custom-docs',
      customEngines: [
        {
          id: 'custom-docs',
          name: 'bad\uFFFDname',
          searchTemplate: 'https://search.example/?q={query}',
        },
      ],
      dockItems: [],
    })
    const client = createWebDavClient({
      fetch: async () => new Response(
        encodeReplacementCharacterAsInvalidByte(
          serializePortableConfig(documentWithReplacementText),
        ),
        {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'etag': '"etag-1"',
          },
        },
      ),
    })

    await expect(client.readConfig(connection)).resolves.toEqual({
      status: 'failure',
      reason: 'invalid-json',
    })
  })

  it('classifies offline and timed-out requests distinctly', async () => {
    const offline = createWebDavClient({
      fetch: async () => {
        throw new TypeError('Failed to fetch')
      },
    })
    await expect(offline.readConfig(connection)).resolves.toEqual({
      status: 'failure',
      reason: 'network',
    })

    const fetch = vi.fn((_input: string, init: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          reject(new Error('aborted'))
        }, { once: true })
      })
    })
    const timedOut = createWebDavClient({
      fetch,
      timeoutMs: 20,
    })
    await expect(timedOut.readConfig(connection)).resolves.toEqual({
      status: 'failure',
      reason: 'timeout',
    })
    expect(fetch).toHaveBeenCalledWith(
      fileUrl,
      expect.objectContaining({
        signal: expect.any(AbortSignal),
      }),
    )
  })

  it('classifies a dropped response body stream as a network failure', async () => {
    const encoder = new TextEncoder()
    let readCount = 0
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        readCount += 1
        if (readCount === 1) {
          controller.enqueue(encoder.encode('{"format":"lil-tab-portable-config"'))
          return
        }
        controller.error(new TypeError('Connection dropped'))
      },
    })
    const client = createWebDavClient({
      fetch: async () => new Response(body, {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'etag': '"etag-1"',
        },
      }),
    })

    await expect(client.readConfig(connection)).resolves.toEqual({
      status: 'failure',
      reason: 'network',
    })
  })

  it('keeps timeout classification when reading a response body aborts', async () => {
    const client = createWebDavClient({
      timeoutMs: 20,
      fetch: async (_input, init) => new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          init.signal?.addEventListener('abort', () => {
            controller.error(new DOMException('Aborted', 'AbortError'))
          }, { once: true })
        },
      }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'etag': '"etag-1"',
        },
      }),
    })

    await expect(client.readConfig(connection)).resolves.toEqual({
      status: 'failure',
      reason: 'timeout',
    })
  })

  it('conditionally creates a missing file with If-None-Match and returns its ETag', async () => {
    const server = new WebDavContractServer({ fileUrl })
    const client = createWebDavClient({ fetch: server.fetch })

    await expect(client.writeConfig({
      ...connection,
      document: PORTABLE_CONFIG,
      precondition: { kind: 'create' },
    })).resolves.toEqual({
      status: 'written',
      etag: '"etag-2"',
    })

    expect(server.requests).toHaveLength(1)
    expect(server.requests[0]).toEqual(expect.objectContaining({
      url: fileUrl,
      method: 'PUT',
    }))
    expect(server.requests[0]?.headers).toEqual(expect.objectContaining({
      'authorization': `Basic ${btoa('alice:app-password')}`,
      'content-type': 'application/json',
      'if-none-match': '*',
    }))
    expect(JSON.parse(server.requests[0]?.body ?? '')).toEqual(PORTABLE_CONFIG)
  })

  it('confirms the uploaded document when PUT omits ETag and stops if another writer changes it', async () => {
    const server = new WebDavContractServer({ fileUrl })
    const otherDocument = createPortableConfig({
      defaultEngine: 'bing',
      customEngines: [],
      dockItems: [
        {
          id: 'other-writer',
          name: 'Other Writer',
          url: 'https://other.example/',
        },
      ],
    })
    const client = createWebDavClient({
      fetch: async (input, init = {}) => {
        const response = await server.fetch(input, init)
        if ((init.method ?? 'GET').toUpperCase() === 'PUT') {
          server.setDocument(serializePortableConfig(otherDocument), '"other-etag"')
          return new Response(null, {
            status: response.status,
          })
        }
        return response
      },
    })

    await expect(client.writeConfig({
      ...connection,
      document: PORTABLE_CONFIG,
      precondition: {
        kind: 'create',
      },
    })).resolves.toEqual({
      status: 'failure',
      reason: 'conflict',
    })
    expect(server.requests.map(request => request.method)).toEqual(['PUT', 'GET'])
    expect(server.content).toBe(serializePortableConfig(otherDocument))
  })

  it.each([
    [
      'authentication',
      () => new Response(null, { status: 401 }),
      'authentication',
    ],
    [
      'permission',
      () => new Response(null, { status: 403 }),
      'forbidden',
    ],
    [
      'server',
      () => new Response(null, { status: 500 }),
      'server',
    ],
    [
      'invalid JSON',
      () => new Response('{', {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'etag': '"etag-3"',
        },
      }),
      'invalid-json',
    ],
    [
      'unsupported version',
      () => new Response(JSON.stringify({
        ...PORTABLE_CONFIG,
        schemaVersion: 2,
      }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'etag': '"etag-3"',
        },
      }),
      'unsupported-version',
    ],
    [
      'missing after PUT',
      () => new Response(null, { status: 404 }),
      'remote-missing',
    ],
  ] as const)('preserves confirmation GET failure classification: %s', async (
    _label,
    confirmationResponse,
    expectedReason,
  ) => {
    const server = new WebDavContractServer({ fileUrl })
    const methods: string[] = []
    const client = createWebDavClient({
      fetch: async (input, init = {}) => {
        const method = (init.method ?? 'GET').toUpperCase()
        methods.push(method)
        if (method === 'PUT') {
          const response = await server.fetch(input, init)
          return new Response(null, {
            status: response.status,
          })
        }
        return confirmationResponse()
      },
    })

    await expect(client.writeConfig({
      ...connection,
      document: PORTABLE_CONFIG,
      precondition: {
        kind: 'create',
      },
    })).resolves.toEqual({
      status: 'failure',
      reason: expectedReason,
    })
    expect(methods).toEqual(['PUT', 'GET'])
  })

  it('preserves network and timeout failures from confirmation GET', async () => {
    const runWithoutEtag = async (
      confirmationFetch: (init: RequestInit) => Promise<Response>,
      options: { timeoutMs?: number } = {},
    ) => {
      const server = new WebDavContractServer({ fileUrl })
      const client = createWebDavClient({
        ...(options.timeoutMs === undefined
          ? {}
          : { timeoutMs: options.timeoutMs }),
        fetch: async (input, init = {}) => {
          if ((init.method ?? 'GET').toUpperCase() === 'PUT') {
            const response = await server.fetch(input, init)
            return new Response(null, {
              status: response.status,
            })
          }
          return confirmationFetch(init)
        },
      })
      return client.writeConfig({
        ...connection,
        document: PORTABLE_CONFIG,
        precondition: {
          kind: 'create',
        },
      })
    }

    await expect(runWithoutEtag(async () => {
      throw new TypeError('Confirmation stream dropped')
    })).resolves.toEqual({
      status: 'failure',
      reason: 'network',
    })

    await expect(runWithoutEtag((init) => {
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'))
        }, { once: true })
      })
    }, { timeoutMs: 20 })).resolves.toEqual({
      status: 'failure',
      reason: 'timeout',
    })
  })

  it('accepts structurally equal confirmation content with reordered JSON member keys', async () => {
    const documentWithIcon = createPortableConfig({
      defaultEngine: 'custom-docs',
      customEngines: PORTABLE_CONFIG.search.customEngines,
      dockItems: [
        {
          id: 'docs',
          name: 'Docs',
          url: 'https://docs.example/',
          icon: {
            source: 'upload',
            mediaType: 'image/png',
            data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          },
        },
      ],
    })
    const reorderedDocument = {
      dock: {
        items: [
          {
            icon: {
              data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
              mediaType: 'image/png',
              source: 'upload',
            },
            url: 'https://docs.example/',
            name: 'Docs',
            id: 'docs',
          },
        ],
      },
      search: {
        customEngines: [
          {
            searchTemplate: 'https://search.example/?q={query}',
            name: 'Docs',
            id: 'custom-docs',
          },
        ],
        defaultEngine: 'custom-docs',
      },
      schemaVersion: 1,
      format: 'lil-tab-portable-config',
    }
    const server = new WebDavContractServer({ fileUrl })
    const client = createWebDavClient({
      fetch: async (input, init = {}) => {
        const method = (init.method ?? 'GET').toUpperCase()
        if (method === 'PUT') {
          const response = await server.fetch(input, init)
          return new Response(null, {
            status: response.status,
          })
        }
        await server.fetch(input, init)
        return new Response(JSON.stringify(reorderedDocument), {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'etag': '"etag-reordered"',
          },
        })
      },
    })

    await expect(client.writeConfig({
      ...connection,
      document: documentWithIcon,
      precondition: {
        kind: 'create',
      },
    })).resolves.toEqual({
      status: 'written',
      etag: '"etag-reordered"',
    })
  })

  it('conditionally replaces an existing file with its ETag and classifies precondition conflicts', async () => {
    const server = new WebDavContractServer({
      fileUrl,
      content: serializePortableConfig(PORTABLE_CONFIG),
      etag: '"etag-1"',
    })
    const client = createWebDavClient({ fetch: server.fetch })

    await expect(client.writeConfig({
      ...connection,
      document: PORTABLE_CONFIG,
      precondition: {
        kind: 'replace',
        etag: '"etag-1"',
      },
    })).resolves.toEqual({
      status: 'written',
      etag: '"etag-2"',
    })
    expect(server.requests[0]?.headers).toEqual(expect.objectContaining({
      'if-match': '"etag-1"',
    }))
    expect(server.requests[0]?.headers['if-none-match']).toBeUndefined()

    server.failNext('PUT', 412)
    await expect(client.writeConfig({
      ...connection,
      document: PORTABLE_CONFIG,
      precondition: {
        kind: 'replace',
        etag: '"stale-etag"',
      },
    })).resolves.toEqual({
      status: 'failure',
      reason: 'precondition-failed',
    })

    server.failNext('PUT', 409)
    await expect(client.writeConfig({
      ...connection,
      document: PORTABLE_CONFIG,
      precondition: {
        kind: 'replace',
        etag: '"etag-2"',
      },
    })).resolves.toEqual({
      status: 'failure',
      reason: 'conflict',
    })
  })

  it('classifies write authentication, permission, and network failures', async () => {
    const unauthorized = new WebDavContractServer({
      fileUrl,
      password: 'different-password',
    })
    await expect(createWebDavClient({ fetch: unauthorized.fetch }).writeConfig({
      ...connection,
      document: PORTABLE_CONFIG,
      precondition: {
        kind: 'create',
      },
    })).resolves.toEqual({
      status: 'failure',
      reason: 'authentication',
    })

    const forbidden = new WebDavContractServer({ fileUrl })
    forbidden.failNext('PUT', 403)
    await expect(createWebDavClient({ fetch: forbidden.fetch }).writeConfig({
      ...connection,
      document: PORTABLE_CONFIG,
      precondition: {
        kind: 'create',
      },
    })).resolves.toEqual({
      status: 'failure',
      reason: 'forbidden',
    })

    const offline = new WebDavContractServer({ fileUrl })
    offline.failNext('PUT', new TypeError(`offline ${connection.password}`))
    await expect(createWebDavClient({ fetch: offline.fetch }).writeConfig({
      ...connection,
      document: PORTABLE_CONFIG,
      precondition: {
        kind: 'create',
      },
    })).resolves.toEqual({
      status: 'failure',
      reason: 'network',
    })
  })
})

function responseWithRawEtag(
  body: BodyInit | null,
  etag: string,
  status = 200,
): Response {
  const response = new Response(body, {
    status,
    headers: {
      'content-type': 'application/json',
    },
  })

  return new Proxy(response, {
    get(target, property) {
      if (property === 'headers') {
        return {
          get: (name: string) => {
            return name.toLowerCase() === 'etag'
              ? etag
              : target.headers.get(name)
          },
        } as Headers
      }
      const value = Reflect.get(target, property, target)
      return typeof value === 'function'
        ? value.bind(target)
        : value
    },
  })
}

function encodeReplacementCharacterAsInvalidByte(value: string): ArrayBuffer {
  const replacementIndex = value.indexOf('\uFFFD')
  if (replacementIndex === -1) {
    throw new Error('Expected a replacement character in the test fixture')
  }

  const encoder = new TextEncoder()
  const prefix = encoder.encode(value.slice(0, replacementIndex))
  const suffix = encoder.encode(value.slice(replacementIndex + 1))
  const buffer = new ArrayBuffer(prefix.length + 1 + suffix.length)
  const bytes = new Uint8Array(buffer)
  bytes.set(prefix)
  bytes[prefix.length] = 0x80
  bytes.set(suffix, prefix.length + 1)
  return buffer
}
