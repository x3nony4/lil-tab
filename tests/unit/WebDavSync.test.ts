import type { LocalConfig } from '@/entrypoints/newtab/config'
import type { WebDavConnectionInput } from '@/entrypoints/newtab/portable-config'
import type {
  WebDavReadFailureReason,
  WebDavReadResult,
} from '@/entrypoints/newtab/webdav-client'

import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  createPortableConfig,
  serializePortableConfig,
} from '@/entrypoints/newtab/portable-config'
import { createWebDavClient } from '@/entrypoints/newtab/webdav-client'
import {
  createDeferred,
  createLocalConfigHub,
  createTestEnvironment,
  mountNewTab,
  testMessages,
} from './helpers/new-tab'
import { WebDavContractServer } from './helpers/webdav-contract-server'

const FIXED_NOW = new Date('2026-12-30T08:00:00.000Z')
const DAV_DIRECTORY = 'https://dav.example/root'
const DAV_FILE = 'https://dav.example/root/lil-tab.json'

const EMPTY_CONFIG: LocalConfig = {
  schemaVersion: 2,
  appearance: {
    theme: 'light',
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
}

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('webdav settings and connection validation', () => {
  it('shows the HTTPS connection form, app-password advice, and provider disclosure', async () => {
    const { wrapper } = mountSyncPage()

    await openSyncSettings(wrapper)
    const section = wrapper.get('section[aria-labelledby="webdav-sync-title"]')

    expect(section.text()).toContain('跨设备同步')
    expect(section.text()).toContain('应用专用密码')
    expect(section.text()).toContain('WebDAV 服务拥有者可以读取')
    expect(section.get('input[aria-label="WebDAV 目录地址"]')).toBeDefined()
    expect(section.get('input[aria-label="用户名"]')).toBeDefined()
    expect(section.get('input[type="password"]').attributes('aria-label')).toBe('密码')
  })

  it('rejects unsafe directory URLs before requesting any permission or network access', async () => {
    const permissionRequests: string[] = []
    const { server, wrapper } = mountSyncPage({
      onPermissionRequest: async (url) => {
        permissionRequests.push(url)
        return true
      },
    })
    await openSyncSettings(wrapper)

    await fillConnection(wrapper, {
      directoryUrl: 'https://alice:secret@dav.example/root',
      username: 'alice',
      password: 'app-password',
    })
    await clickConnect(wrapper)

    expect(wrapper.get('[role="alert"]').text()).toContain(testMessages.webDavDirectoryUrlInvalid)
    expect(permissionRequests).toEqual([])
    expect(server.requests).toEqual([])
  })

  it('shows a distinct permission-denied state without contacting WebDAV or storing credentials', async () => {
    const permissionRequests: string[] = []
    const { hub, server, wrapper } = mountSyncPage({
      onPermissionRequest: async (url) => {
        permissionRequests.push(url)
        return false
      },
    })
    await openSyncSettings(wrapper)

    await fillConnection(wrapper, {
      directoryUrl: DAV_DIRECTORY,
      username: 'alice',
      password: 'app-password',
    })
    await clickConnect(wrapper)

    expect(permissionRequests).toEqual(['https://dav.example/root/'])
    expect(server.requests).toEqual([])
    expect(wrapper.get('[role="alert"]').text()).toContain(testMessages.webDavPermissionDenied)
    expect(hub.storedConfig).toEqual(EMPTY_CONFIG)
    expect(JSON.stringify(wrapper.text())).not.toContain('app-password')
  })
})

describe('webdav first connection transfer', () => {
  it('requires confirmation before creating a missing remote file with the portable local config', async () => {
    const localConfig: LocalConfig = {
      ...EMPTY_CONFIG,
      appearance: {
        theme: 'dark',
      },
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
      browser: {
        dockEnabled: true,
      },
      dock: {
        items: [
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
      },
    }
    const { hub, server, wrapper } = mountSyncPage({
      initialConfig: localConfig,
    })
    await openSyncSettings(wrapper)

    await connectToServer(wrapper)

    expect(server.requests.map(request => request.method)).toEqual(['GET'])
    expect(server.content).toBeUndefined()
    expect(getSyncSection(wrapper).text()).toContain(testMessages.webDavRemoteMissingConfirmation)
    expect(hub.storedConfig).toEqual(localConfig)

    await clickButton(wrapper, testMessages.webDavConfirmCreate)

    expect(server.requests.map(request => request.method)).toEqual(['GET', 'PUT'])
    expect(server.requests[1]?.url).toBe(DAV_FILE)
    expect(server.requests[1]?.headers).toEqual(expect.objectContaining({
      'authorization': `Basic ${btoa('alice:app-password')}`,
      'if-none-match': '*',
    }))
    const expectedPortable = createPortableConfig({
      defaultEngine: localConfig.search.defaultEngine,
      customEngines: localConfig.search.customEngines,
      dockItems: localConfig.dock.items,
    })
    expect(JSON.parse(server.content ?? '')).toEqual(expectedPortable)
    expect(server.content).not.toContain('dav.example/root')
    expect(server.content).not.toContain('alice')
    expect(server.content).not.toContain('app-password')
    expect(server.content).not.toContain('appearance')
    expect(server.content).not.toContain('dockEnabled')

    const stored = hub.storedConfig as LocalConfig
    expect(stored.sync).toEqual({
      connection: {
        directoryUrl: 'https://dav.example/root/',
        username: 'alice',
        password: 'app-password',
        enabled: true,
      },
      baseline: {
        etag: '"etag-2"',
        checkedAt: FIXED_NOW.toISOString(),
      },
    })

    const section = getSyncSection(wrapper)
    expect(section.text()).toContain(testMessages.webDavConnectedSummary)
    expect(section.text()).not.toContain(DAV_DIRECTORY)
    expect(section.text()).not.toContain('alice')
    expect(section.text()).not.toContain('app-password')
    expect(section.find('input[aria-label="WebDAV 目录地址"]').exists()).toBe(false)
  })

  it('confirms and fetches a valid remote config when the local portable config is empty', async () => {
    const localConfig: LocalConfig = {
      ...EMPTY_CONFIG,
      appearance: {
        theme: 'dark',
      },
      browser: {
        dockEnabled: true,
      },
    }
    const remoteConfig = createPortableConfig({
      defaultEngine: 'custom-private',
      customEngines: [
        {
          id: 'custom-private',
          name: 'Private Search',
          searchTemplate: 'https://private-search.example/?q={query}',
        },
      ],
      dockItems: [
        {
          id: 'private-dock',
          name: 'Secret Dock',
          url: 'https://secret.example/path',
        },
      ],
    })
    const { hub, server, wrapper } = mountSyncPage({
      initialConfig: localConfig,
      remoteContent: serializePortableConfig(remoteConfig),
      remoteEtag: '"etag-1"',
    })
    await openSyncSettings(wrapper)

    await connectToServer(wrapper)

    expect(server.requests.map(request => request.method)).toEqual(['GET'])
    const section = getSyncSection(wrapper)
    expect(section.text()).toContain(testMessages.webDavRemoteForEmptyLocal)
    expect(section.text()).toContain('1 个 Dock 项')
    expect(section.text()).toContain('1 个自定义搜索引擎')
    expect(section.text()).not.toContain('Secret Dock')
    expect(section.text()).not.toContain('Private Search')
    expect(section.text()).not.toContain('private-search.example')
    expect(hub.storedConfig).toEqual(localConfig)

    await clickButton(wrapper, testMessages.webDavUseRemote)

    expect(server.requests.map(request => request.method)).toEqual(['GET', 'GET'])
    expect(hub.storedConfig).toEqual({
      schemaVersion: 2,
      appearance: {
        theme: 'dark',
      },
      search: {
        defaultEngine: 'custom-private',
        customEngines: [
          {
            id: 'custom-private',
            name: 'Private Search',
            searchTemplate: 'https://private-search.example/?q={query}',
          },
        ],
      },
      browser: {
        dockEnabled: true,
      },
      dock: {
        items: [
          {
            id: 'private-dock',
            name: 'Secret Dock',
            url: 'https://secret.example/path',
          },
        ],
      },
      sync: {
        connection: {
          directoryUrl: 'https://dav.example/root/',
          username: 'alice',
          password: 'app-password',
          enabled: true,
        },
        baseline: {
          etag: '"etag-1"',
          checkedAt: FIXED_NOW.toISOString(),
        },
      },
    })
    const connectedSection = getSyncSection(wrapper)
    expect(connectedSection.text()).toContain(testMessages.webDavConnectedSummary)
    expect(connectedSection.text()).not.toContain(DAV_DIRECTORY)
    expect(connectedSection.text()).not.toContain('alice')
    expect(connectedSection.text()).not.toContain('app-password')
    expect(connectedSection.text()).not.toContain('Secret Dock')
    expect(connectedSection.text()).not.toContain('Private Search')
  })

  it('requires an explicit upload choice when both local and remote portable configs exist', async () => {
    const localConfig: LocalConfig = {
      ...EMPTY_CONFIG,
      search: {
        defaultEngine: 'google',
        customEngines: [],
      },
      dock: {
        items: [
          {
            id: 'local-only',
            name: 'Local Only',
            url: 'https://local.example/',
          },
        ],
      },
    }
    const remoteConfig = createPortableConfig({
      defaultEngine: 'bing',
      customEngines: [],
      dockItems: [
        {
          id: 'remote-only',
          name: 'Remote Only',
          url: 'https://remote.example/',
        },
      ],
    })
    const { hub, server, wrapper } = mountSyncPage({
      initialConfig: localConfig,
      remoteContent: serializePortableConfig(remoteConfig),
      remoteEtag: '"etag-1"',
    })
    await openSyncSettings(wrapper)

    await connectToServer(wrapper)

    expect(server.requests.map(request => request.method)).toEqual(['GET'])
    expect(getSyncSection(wrapper).text()).toContain(testMessages.webDavLocalRemoteChoice)
    expect(findButton(wrapper, testMessages.webDavUploadLocal)).toBeDefined()
    expect(findButton(wrapper, testMessages.webDavUseRemote)).toBeDefined()
    expect(hub.storedConfig).toEqual(localConfig)
    expect(JSON.parse(server.content ?? '')).toEqual(remoteConfig)

    await clickButton(wrapper, testMessages.webDavUploadLocal)

    expect(server.requests.map(request => request.method)).toEqual(['GET', 'PUT'])
    expect(server.requests[1]?.headers['if-match']).toBe('"etag-1"')
    expect(server.requests[1]?.headers['if-none-match']).toBeUndefined()
    expect(JSON.parse(server.content ?? '')).toEqual(createPortableConfig({
      defaultEngine: 'google',
      customEngines: [],
      dockItems: localConfig.dock.items,
    }))
    expect((hub.storedConfig as LocalConfig).sync).toEqual({
      connection: {
        directoryUrl: 'https://dav.example/root/',
        username: 'alice',
        password: 'app-password',
        enabled: true,
      },
      baseline: {
        etag: '"etag-2"',
        checkedAt: FIXED_NOW.toISOString(),
      },
    })
  })

  it('applies a remote choice explicitly while preserving local appearance and Dock visibility', async () => {
    const localConfig: LocalConfig = {
      ...EMPTY_CONFIG,
      appearance: {
        theme: 'dark',
      },
      browser: {
        dockEnabled: true,
      },
      search: {
        defaultEngine: 'google',
        customEngines: [],
      },
      dock: {
        items: [
          {
            id: 'local-only',
            name: 'Local Only',
            url: 'https://local.example/',
          },
        ],
      },
    }
    const remoteConfig = createPortableConfig({
      defaultEngine: 'bing',
      customEngines: [],
      dockItems: [
        {
          id: 'remote-only',
          name: 'Remote Only',
          url: 'https://remote.example/',
        },
      ],
    })
    const { hub, server, wrapper } = mountSyncPage({
      initialConfig: localConfig,
      remoteContent: serializePortableConfig(remoteConfig),
      remoteEtag: '"etag-1"',
    })
    await openSyncSettings(wrapper)
    await connectToServer(wrapper)

    expect(hub.storedConfig).toEqual(localConfig)
    await clickButton(wrapper, testMessages.webDavUseRemote)

    expect(server.requests.map(request => request.method)).toEqual(['GET', 'GET'])
    expect(hub.storedConfig).toEqual({
      schemaVersion: 2,
      appearance: {
        theme: 'dark',
      },
      search: {
        defaultEngine: 'bing',
        customEngines: [],
      },
      browser: {
        dockEnabled: true,
      },
      dock: {
        items: [
          {
            id: 'remote-only',
            name: 'Remote Only',
            url: 'https://remote.example/',
          },
        ],
      },
      sync: {
        connection: {
          directoryUrl: 'https://dav.example/root/',
          username: 'alice',
          password: 'app-password',
          enabled: true,
        },
        baseline: {
          etag: '"etag-1"',
          checkedAt: FIXED_NOW.toISOString(),
        },
      },
    })
  })

  it('requires an explicit choice if local portable content appears before applying a remote config', async () => {
    const remoteConfig = createPortableConfig({
      defaultEngine: 'bing',
      customEngines: [],
      dockItems: [],
    })
    const { hub, server, wrapper } = mountSyncPage({
      remoteContent: serializePortableConfig(remoteConfig),
      remoteEtag: '"etag-1"',
    })
    await openSyncSettings(wrapper)
    await connectToServer(wrapper)

    await hub.updateLocalConfig((current) => {
      const config = current as LocalConfig
      return {
        status: 'written',
        config: {
          ...config,
          dock: {
            items: [
              {
                id: 'from-other-tab',
                name: 'Other Tab',
                url: 'https://other-tab.example/',
              },
            ],
          },
        },
      }
    })
    await flushPromises()
    await clickButton(wrapper, testMessages.webDavUseRemote)

    expect(server.requests.map(request => request.method)).toEqual(['GET'])
    expect(getSyncSection(wrapper).text()).toContain(testMessages.webDavLocalRemoteChoice)
    expect(findButton(wrapper, testMessages.webDavUploadLocal)).toBeDefined()
    expect(findButton(wrapper, testMessages.webDavUseRemote)).toBeDefined()
    expect((hub.storedConfig as LocalConfig).dock.items[0]?.id).toBe('from-other-tab')
    expect((hub.storedConfig as LocalConfig).sync).toBeUndefined()
  })

  it.each([
    ['after an empty-local confirmation', EMPTY_CONFIG],
    [
      'after an explicit use-remote choice',
      {
        ...EMPTY_CONFIG,
        dock: {
          items: [
            {
              id: 'initial-local',
              name: 'Initial Local',
              url: 'https://initial.example/',
            },
          ],
        },
      },
    ],
  ])('returns to an explicit choice when local portable content changes %s', async (_label, initialConfig) => {
    const remoteConfig = createPortableConfig({
      defaultEngine: 'bing',
      customEngines: [],
      dockItems: [
        {
          id: 'remote-only',
          name: 'Remote Only',
          url: 'https://remote.example/',
        },
      ],
    })
    const { environment, hub, server, wrapper } = mountSyncPage({
      initialConfig,
      remoteContent: serializePortableConfig(remoteConfig),
      remoteEtag: '"etag-1"',
    })
    await openSyncSettings(wrapper)
    await connectToServer(wrapper)

    const actualRead = environment.readWebDavConfig
    const confirmationGate = createDeferred<void>()
    environment.readWebDavConfig = async (connection): Promise<WebDavReadResult> => {
      const result = await actualRead(connection)
      await confirmationGate.promise
      return result
    }

    await clickButton(wrapper, testMessages.webDavUseRemote)
    expect(server.requests.map(request => request.method)).toEqual(['GET', 'GET'])

    await hub.updateLocalConfig((current) => {
      const config = current as LocalConfig
      return {
        status: 'written',
        config: {
          ...config,
          dock: {
            items: [
              {
                id: 'from-other-tab',
                name: 'Other Tab',
                url: 'https://other-tab.example/',
              },
            ],
          },
        },
      }
    })
    await flushPromises()
    confirmationGate.resolve()
    await flushPromises()

    expect((hub.storedConfig as LocalConfig).dock.items).toEqual([
      {
        id: 'from-other-tab',
        name: 'Other Tab',
        url: 'https://other-tab.example/',
      },
    ])
    expect((hub.storedConfig as LocalConfig).sync).toBeUndefined()
    expect(server.requests.map(request => request.method)).toEqual(['GET', 'GET'])
    expect(getSyncSection(wrapper).get('[role="alert"]').text())
      .toBe(testMessages.webDavLocalChanged)
    expect(getSyncSection(wrapper).text()).toContain(testMessages.webDavLocalRemoteChoice)
    expect(findButton(wrapper, testMessages.webDavUseRemote)).toBeDefined()
    expect(findButton(wrapper, testMessages.webDavUploadLocal)).toBeDefined()
  })

  it.each([
    ['invalid JSON', '{', testMessages.webDavInvalidJson],
    [
      'invalid document',
      JSON.stringify({
        format: 'lil-tab-portable-config',
        schemaVersion: 1,
      }),
      testMessages.webDavInvalidDocument,
    ],
    [
      'unknown format',
      JSON.stringify({
        format: 'another-app',
        schemaVersion: 1,
        search: {
          defaultEngine: 'bing',
          customEngines: [],
        },
        dock: {
          items: [],
        },
      }),
      testMessages.webDavUnsupportedFormat,
    ],
    [
      'unknown schema version',
      JSON.stringify({
        format: 'lil-tab-portable-config',
        schemaVersion: 2,
        search: {
          defaultEngine: 'bing',
          customEngines: [],
        },
        dock: {
          items: [],
        },
      }),
      testMessages.webDavUnsupportedVersion,
    ],
  ])('stops without overwrite for remote %s', async (_label, remoteContent, message) => {
    const { hub, server, wrapper } = mountSyncPage({
      remoteContent,
      remoteEtag: '"etag-1"',
    })
    await openSyncSettings(wrapper)

    await connectToServer(wrapper)

    expect(server.requests.map(request => request.method)).toEqual(['GET'])
    expect(server.content).toBe(remoteContent)
    expect(getSyncSection(wrapper).get('[role="alert"]').text()).toBe(message)
    expect(findButton(wrapper, testMessages.webDavUseRemote)).toBeUndefined()
    expect(findButton(wrapper, testMessages.webDavUploadLocal)).toBeUndefined()
    expect(findButton(wrapper, testMessages.webDavConfirmCreate)).toBeUndefined()
    expect(hub.storedConfig).toEqual(EMPTY_CONFIG)
  })

  it('stops with a clear unsupported state when WebDAV offers only a weak ETag', async () => {
    const remoteConfig = createPortableConfig({
      defaultEngine: 'bing',
      customEngines: [],
      dockItems: [],
    })
    const { hub, server, wrapper } = mountSyncPage({
      remoteContent: serializePortableConfig(remoteConfig),
      remoteEtag: 'W/"weak-etag"',
    })
    await openSyncSettings(wrapper)

    await connectToServer(wrapper)

    expect(server.requests.map(request => request.method)).toEqual(['GET'])
    expect(server.content).toBe(serializePortableConfig(remoteConfig))
    expect(getSyncSection(wrapper).get('[role="alert"]').text())
      .toBe(testMessages.webDavUnsupportedEtag)
    expect(findButton(wrapper, testMessages.webDavUseRemote)).toBeUndefined()
    expect(findButton(wrapper, testMessages.webDavConfirmCreate)).toBeUndefined()
    expect(hub.storedConfig).toEqual(EMPTY_CONFIG)
  })

  it.each([
    ['authentication', 401, testMessages.webDavAuthenticationFailed],
    ['permission', 403, testMessages.webDavForbidden],
    ['server', 500, testMessages.webDavServerFailed],
  ])('shows a distinct %s failure without storing connection data', async (_label, status, message) => {
    const { hub, server, wrapper } = mountSyncPage()
    server.failNext('GET', status)
    await openSyncSettings(wrapper)

    await connectToServer(wrapper)

    expect(getSyncSection(wrapper).get('[role="alert"]').text()).toBe(message)
    expect(hub.storedConfig).toEqual(EMPTY_CONFIG)
  })

  it('shows distinct network and timeout failures while local config remains available', async () => {
    const localConfig: LocalConfig = {
      ...EMPTY_CONFIG,
      browser: {
        dockEnabled: true,
      },
      dock: {
        items: [
          {
            id: 'offline',
            name: 'Offline Dock',
            url: 'https://offline.example/',
          },
        ],
      },
    }
    const networkPage = mountSyncPage({
      initialConfig: localConfig,
    })
    networkPage.server.failNext('GET', new TypeError('offline'))
    await openSyncSettings(networkPage.wrapper)
    await connectToServer(networkPage.wrapper)

    expect(getSyncSection(networkPage.wrapper).get('[role="alert"]').text())
      .toBe(testMessages.webDavNetworkFailed)
    expect(networkPage.hub.storedConfig).toEqual(localConfig)
    expect(networkPage.wrapper.get('a[aria-label="Offline Dock"]').text()).toContain('Offline Dock')

    networkPage.wrapper.unmount()
    const timeoutPage = mountSyncPage({
      initialConfig: localConfig,
      readFailureReason: 'timeout',
    })
    await openSyncSettings(timeoutPage.wrapper)
    await connectToServer(timeoutPage.wrapper)

    expect(getSyncSection(timeoutPage.wrapper).get('[role="alert"]').text())
      .toBe(testMessages.webDavTimeout)
    expect(timeoutPage.hub.storedConfig).toEqual(localConfig)
  })

  it('treats a rejected optional permission request as denial without sending a request', async () => {
    const { hub, server, wrapper } = mountSyncPage({
      onPermissionRequest: async () => {
        throw new Error('Permission prompt cancelled')
      },
    })
    await openSyncSettings(wrapper)
    await connectToServer(wrapper)

    expect(getSyncSection(wrapper).get('[role="alert"]').text())
      .toBe(testMessages.webDavPermissionDenied)
    expect(server.requests).toEqual([])
    expect(hub.storedConfig).toEqual(EMPTY_CONFIG)
  })

  it('stops on a create precondition failure without overwriting a file that appeared remotely', async () => {
    const { hub, server, wrapper } = mountSyncPage()
    await openSyncSettings(wrapper)
    await connectToServer(wrapper)

    const appearedRemotely = serializePortableConfig(createPortableConfig({
      defaultEngine: 'bing',
      customEngines: [],
      dockItems: [],
    }))
    server.setDocument(appearedRemotely, '"etag-other-client"')
    await clickButton(wrapper, testMessages.webDavConfirmCreate)

    expect(server.requests.map(request => request.method)).toEqual(['GET', 'PUT'])
    expect(server.requests[1]?.headers['if-none-match']).toBe('*')
    expect(server.content).toBe(appearedRemotely)
    expect(getSyncSection(wrapper).get('[role="alert"]').text())
      .toBe(testMessages.webDavPreconditionFailed)
    expect(hub.storedConfig).toEqual(EMPTY_CONFIG)
  })

  it('reports a 409 conflict distinctly and never marks the connection successful', async () => {
    const localConfig: LocalConfig = {
      ...EMPTY_CONFIG,
      dock: {
        items: [
          {
            id: 'local',
            name: 'Local',
            url: 'https://local.example/',
          },
        ],
      },
    }
    const remoteConfig = createPortableConfig({
      defaultEngine: 'bing',
      customEngines: [],
      dockItems: [],
    })
    const { hub, server, wrapper } = mountSyncPage({
      initialConfig: localConfig,
      remoteContent: serializePortableConfig(remoteConfig),
      remoteEtag: '"etag-1"',
    })
    await openSyncSettings(wrapper)
    await connectToServer(wrapper)
    server.failNext('PUT', 409)

    await clickButton(wrapper, testMessages.webDavUploadLocal)

    expect(getSyncSection(wrapper).get('[role="alert"]').text())
      .toBe(testMessages.webDavConflict)
    expect(getSyncSection(wrapper).text()).not.toContain(testMessages.webDavConnectedSummary)
    expect(hub.storedConfig).toEqual(localConfig)
  })

  it('does not claim success when local connection persistence fails after an upload', async () => {
    const localConfig: LocalConfig = {
      ...EMPTY_CONFIG,
      dock: {
        items: [
          {
            id: 'local',
            name: 'Local',
            url: 'https://local.example/',
          },
        ],
      },
    }
    const { hub, server, wrapper } = mountSyncPage({
      initialConfig: localConfig,
    })
    await openSyncSettings(wrapper)
    await connectToServer(wrapper)
    hub.setFailWrite(true)

    await clickButton(wrapper, testMessages.webDavConfirmCreate)

    expect(server.content).toBeDefined()
    expect(hub.storedConfig).toEqual(localConfig)
    expect(getSyncSection(wrapper).get('[role="alert"]').text())
      .toBe(testMessages.webDavStorageFailed)
    expect(getSyncSection(wrapper).text()).not.toContain(testMessages.webDavConnectedSummary)
  })

  it('leaves local configuration untouched when applying a remote config cannot be persisted', async () => {
    const localConfig: LocalConfig = {
      ...EMPTY_CONFIG,
      appearance: {
        theme: 'dark',
      },
      browser: {
        dockEnabled: true,
      },
    }
    const remoteConfig = createPortableConfig({
      defaultEngine: 'bing',
      customEngines: [],
      dockItems: [
        {
          id: 'remote-only',
          name: 'Remote Only',
          url: 'https://remote.example/',
        },
      ],
    })
    const { hub, server, wrapper } = mountSyncPage({
      initialConfig: localConfig,
      remoteContent: serializePortableConfig(remoteConfig),
      remoteEtag: '"etag-1"',
    })
    await openSyncSettings(wrapper)
    await connectToServer(wrapper)
    hub.setFailWrite(true)

    await clickButton(wrapper, testMessages.webDavUseRemote)

    expect(server.requests.map(request => request.method)).toEqual(['GET', 'GET'])
    expect(hub.storedConfig).toEqual(localConfig)
    expect(getSyncSection(wrapper).get('[role="alert"]').text())
      .toBe(testMessages.webDavStorageFailed)
    expect(getSyncSection(wrapper).text()).not.toContain(testMessages.webDavConnectedSummary)
    expect(wrapper.find('a[aria-label="Remote Only"]').exists()).toBe(false)
  })

  it('toggles sync locally and disconnects without networking or deleting Dock and search config', async () => {
    const localConfig: LocalConfig = {
      ...EMPTY_CONFIG,
      search: {
        defaultEngine: 'google',
        customEngines: [],
      },
      browser: {
        dockEnabled: true,
      },
      dock: {
        items: [
          {
            id: 'local',
            name: 'Local',
            url: 'https://local.example/',
          },
        ],
      },
    }
    const { hub, server, wrapper } = mountSyncPage({
      initialConfig: localConfig,
    })
    await openSyncSettings(wrapper)
    await connectToServer(wrapper)
    await clickButton(wrapper, testMessages.webDavConfirmCreate)

    const requestCountAfterConnect = server.requests.length
    await getSyncSection(wrapper).get('input[role="switch"]').setValue(false)
    await flushPromises()

    expect(server.requests).toHaveLength(requestCountAfterConnect)
    expect((hub.storedConfig as LocalConfig).sync?.connection.enabled).toBe(false)
    expect((hub.storedConfig as LocalConfig).dock).toEqual(localConfig.dock)
    expect((hub.storedConfig as LocalConfig).search).toEqual(localConfig.search)

    await getSyncSection(wrapper).get('input[role="switch"]').setValue(true)
    await flushPromises()
    expect(server.requests).toHaveLength(requestCountAfterConnect)
    expect((hub.storedConfig as LocalConfig).sync?.connection.enabled).toBe(true)

    await clickButton(wrapper, testMessages.webDavDisconnect)

    expect(server.requests).toHaveLength(requestCountAfterConnect)
    expect(hub.storedConfig).toEqual(localConfig)
    expect(getSyncSection(wrapper).text()).not.toContain(testMessages.webDavConnectedSummary)
    expect(getSyncSection(wrapper).get('input[aria-label="WebDAV 目录地址"]').element)
      .toHaveProperty('value', '')
    expect(getSyncSection(wrapper).get('input[aria-label="用户名"]').element)
      .toHaveProperty('value', '')
    expect(getSyncSection(wrapper).get('input[aria-label="密码"]').element)
      .toHaveProperty('value', '')
    expect(wrapper.get('a[aria-label="Local"]').text()).toContain('Local')
  })

  it('retains connection and enabled state when disabling cannot be persisted', async () => {
    const { hub, wrapper } = mountSyncPage()
    await openSyncSettings(wrapper)
    await connectToServer(wrapper)
    await clickButton(wrapper, testMessages.webDavConfirmCreate)

    hub.setFailWrite(true)
    const enabledSwitch = getSyncSection(wrapper).get('input[role="switch"]')
    await enabledSwitch.setValue(false)
    await flushPromises()

    expect(getSyncSection(wrapper).get('[role="alert"]').text())
      .toBe(testMessages.webDavStorageFailed)
    expect((hub.storedConfig as LocalConfig).sync?.connection.enabled).toBe(true)
    expect((enabledSwitch.element as HTMLInputElement).checked).toBe(true)
    expect(getSyncSection(wrapper).text()).toContain(testMessages.webDavConnectedSummary)
  })

  it('retains connection and enabled state when clearing the connection fails', async () => {
    const { hub, server, wrapper } = mountSyncPage()
    await openSyncSettings(wrapper)
    await connectToServer(wrapper)
    await clickButton(wrapper, testMessages.webDavConfirmCreate)

    const storedBeforeDisconnect = structuredClone(hub.storedConfig)
    const requestCountBeforeDisconnect = server.requests.length
    hub.setFailWrite(true)
    await clickButton(wrapper, testMessages.webDavDisconnect)

    expect(server.requests).toHaveLength(requestCountBeforeDisconnect)
    expect(hub.storedConfig).toEqual(storedBeforeDisconnect)
    expect((hub.storedConfig as LocalConfig).sync?.connection.enabled).toBe(true)
    expect(getSyncSection(wrapper).text()).toContain(testMessages.webDavConnectedSummary)
    expect(getSyncSection(wrapper).get('input[role="switch"]').element)
      .toHaveProperty('checked', true)
    expect(getSyncSection(wrapper).get('[role="alert"]').text())
      .toBe(testMessages.webDavStorageFailed)
  })

  it('does not check or transfer automatically when an enabled connection is reopened', async () => {
    const connectedConfig: LocalConfig = {
      ...EMPTY_CONFIG,
      appearance: {
        theme: 'dark',
      },
      search: {
        defaultEngine: 'google',
        customEngines: [],
      },
      browser: {
        dockEnabled: true,
      },
      dock: {
        items: [
          {
            id: 'local',
            name: 'Local',
            url: 'https://local.example/',
          },
        ],
      },
      sync: {
        connection: {
          directoryUrl: 'https://dav.example/root/',
          username: 'alice',
          password: 'app-password',
          enabled: true,
        },
        baseline: {
          etag: '"etag-1"',
          checkedAt: FIXED_NOW.toISOString(),
        },
      },
    }
    const { hub, server, wrapper } = mountSyncPage({
      initialConfig: connectedConfig,
      remoteContent: serializePortableConfig(createPortableConfig({
        defaultEngine: 'bing',
        customEngines: [],
        dockItems: [],
      })),
      remoteEtag: '"etag-1"',
    })

    await flushPromises()
    await openSyncSettingsLater(wrapper)

    expect(server.requests).toEqual([])
    expect(hub.writeCount).toBe(0)
    expect(getSyncSection(wrapper).text()).toContain(testMessages.webDavConnectedSummary)
    expect(
      (getSyncSection(wrapper).get('input[role="switch"]').element as HTMLInputElement).checked,
    ).toBe(true)
    expect(wrapper.get('a[aria-label="Local"]').text()).toContain('Local')
  })
})

interface SyncPageOptions {
  initialConfig?: LocalConfig
  onPermissionRequest?: (directoryUrl: string) => Promise<boolean>
  remoteContent?: string
  remoteEtag?: string
  readFailureReason?: WebDavReadFailureReason
  failWrite?: boolean
}

function mountSyncPage(options: SyncPageOptions = {}) {
  const hub = createLocalConfigHub({
    initialConfig: options.initialConfig ?? EMPTY_CONFIG,
    ...(options.failWrite === undefined
      ? {}
      : { failWrite: options.failWrite }),
  })
  const server = new WebDavContractServer({
    fileUrl: DAV_FILE,
    ...(options.remoteContent === undefined
      ? {}
      : { content: options.remoteContent }),
    ...(options.remoteEtag === undefined
      ? {}
      : { etag: options.remoteEtag }),
  })
  const client = createWebDavClient({ fetch: server.fetch })
  const readFailureReason = options.readFailureReason
  const readWebDavConfig = async (connection: WebDavConnectionInput) => {
    if (readFailureReason) {
      return {
        status: 'failure' as const,
        reason: readFailureReason,
      }
    }
    return client.readConfig(connection)
  }
  const { environment } = createTestEnvironment(hub, 'light', {
    now: () => FIXED_NOW,
    requestWebDavOriginPermission: options.onPermissionRequest ?? (async () => true),
    readWebDavConfig,
    writeWebDavConfig: request => client.writeConfig(request),
  })
  const wrapper = mountNewTab(environment)

  return { environment, hub, server, wrapper }
}

async function openSyncSettings(wrapper: ReturnType<typeof mountNewTab>) {
  await flushPromises()
  await wrapper.get('button[aria-label="打开设置"]').trigger('click')
}

async function openSyncSettingsLater(wrapper: ReturnType<typeof mountNewTab>) {
  await wrapper.get('button[aria-label="打开设置"]').trigger('click')
}

async function fillConnection(
  wrapper: ReturnType<typeof mountNewTab>,
  connection: WebDavConnectionInput,
) {
  await wrapper.get('input[aria-label="WebDAV 目录地址"]').setValue(connection.directoryUrl)
  await wrapper.get('input[aria-label="用户名"]').setValue(connection.username)
  await wrapper.get('input[aria-label="密码"]').setValue(connection.password)
}

async function clickConnect(wrapper: ReturnType<typeof mountNewTab>) {
  await wrapper.get('section[aria-labelledby="webdav-sync-title"] form').trigger('submit')
  await flushPromises()
}

async function connectToServer(
  wrapper: ReturnType<typeof mountNewTab>,
  connection: WebDavConnectionInput = {
    directoryUrl: DAV_DIRECTORY,
    username: 'alice',
    password: 'app-password',
  },
) {
  await fillConnection(wrapper, connection)
  await clickConnect(wrapper)
}

function getSyncSection(wrapper: ReturnType<typeof mountNewTab>) {
  return wrapper.get('section[aria-labelledby="webdav-sync-title"]')
}

async function clickButton(
  wrapper: ReturnType<typeof mountNewTab>,
  label: string,
) {
  const button = findButton(wrapper, label)
  if (!button) {
    throw new Error(`Could not find button: ${label}`)
  }
  await button.trigger('click')
  await flushPromises()
}

function findButton(
  wrapper: ReturnType<typeof mountNewTab>,
  label: string,
) {
  return wrapper.findAll('button').find(candidate => candidate.text() === label)
}
