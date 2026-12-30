import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBrowserEnvironment } from '@/entrypoints/newtab/environment'

const { permissionsContains, permissionsRequest, storageGet } = vi.hoisted(() => ({
  permissionsContains: vi.fn(),
  permissionsRequest: vi.fn(),
  storageGet: vi.fn(),
}))

vi.mock('wxt/browser', () => ({
  browser: {
    permissions: {
      contains: permissionsContains,
      request: permissionsRequest,
    },
    storage: {
      local: {
        get: storageGet,
      },
    },
  },
}))

describe('browser environment Dock permissions', () => {
  beforeEach(() => {
    permissionsContains.mockReset()
    permissionsRequest.mockReset()
    storageGet.mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('requests optional host access for only the normalized target origin', async () => {
    permissionsRequest.mockResolvedValue(true)
    const environment = createBrowserEnvironment()

    await expect(
      environment.requestDockOriginPermission('https://Docs.Example.com:8443/start'),
    ).resolves.toBe(true)
    expect(permissionsRequest).toHaveBeenCalledWith({
      origins: ['https://docs.example.com/*'],
    })
  })

  it('treats denied, cancelled, or unavailable permission requests as unavailable local access', async () => {
    permissionsRequest.mockResolvedValue(false)
    const environment = createBrowserEnvironment()
    await expect(
      environment.requestDockOriginPermission('https://docs.example/start'),
    ).resolves.toBe(false)

    permissionsRequest.mockRejectedValue(new Error('Permission prompt cancelled'))
    await expect(
      environment.requestDockOriginPermission('https://docs.example/start'),
    ).resolves.toBe(false)

    permissionsRequest.mockClear()
    await expect(
      environment.requestDockOriginPermission('ftp://docs.example/start'),
    ).resolves.toBe(false)
    expect(permissionsRequest).not.toHaveBeenCalled()
  })

  it('requests only the normalized WebDAV directory origin during an explicit action', async () => {
    permissionsRequest.mockResolvedValue(true)
    const environment = createBrowserEnvironment()

    await expect(
      environment.requestWebDavOriginPermission('https://Dav.Example.com:8443/config/root'),
    ).resolves.toBe(true)
    expect(permissionsRequest).toHaveBeenCalledWith({
      origins: ['https://dav.example.com/*'],
    })
  })

  it.each([
    'http://dav.example/config',
    'https://*',
    'https://*.example.com/config',
    'https://%2a.example.com/config',
    'https://user:secret@dav.example/config',
    'https://dav.example/config?token=secret',
    'https://dav.example/config#fragment',
  ])('never requests host permission for an unsafe WebDAV directory URL: %s', async (url) => {
    const environment = createBrowserEnvironment()

    await expect(
      environment.requestWebDavOriginPermission(url),
    ).resolves.toBe(false)
    expect(permissionsRequest).not.toHaveBeenCalled()
  })

  it('treats a cancelled WebDAV permission prompt as unavailable', async () => {
    permissionsRequest.mockRejectedValue(new Error('Permission prompt cancelled'))
    const environment = createBrowserEnvironment()

    await expect(
      environment.requestWebDavOriginPermission('https://dav.example/root'),
    ).resolves.toBe(false)
  })

  it('checks the exact WebDAV origin permission without prompting', async () => {
    permissionsContains.mockResolvedValue(true)
    const environment = createBrowserEnvironment()

    await expect(
      environment.hasWebDavOriginPermission('https://Dav.Example:8443/root'),
    ).resolves.toBe(true)
    expect(permissionsContains).toHaveBeenCalledWith({
      origins: ['https://dav.example/*'],
    })

    permissionsContains.mockClear()
    await expect(
      environment.hasWebDavOriginPermission('https://*.example.com/root'),
    ).resolves.toBe(false)
    expect(permissionsContains).not.toHaveBeenCalled()
  })

  it('reads the latest stored local configuration as a parsed snapshot', async () => {
    const config = {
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
    }
    storageGet.mockResolvedValue({
      'lil-tab:local-config': config,
    })
    const environment = createBrowserEnvironment()

    await expect(environment.readLocalConfigSnapshot()).resolves.toEqual({
      status: 'available',
      config,
    })

    storageGet.mockResolvedValue({})
    await expect(environment.readLocalConfigSnapshot()).resolves.toEqual({
      status: 'missing',
    })

    storageGet.mockResolvedValue({
      'lil-tab:local-config': {
        schemaVersion: 99,
      },
    })
    await expect(environment.readLocalConfigSnapshot()).resolves.toEqual({
      status: 'unsupported',
    })

    storageGet.mockRejectedValue(new Error('Storage unavailable'))
    await expect(environment.readLocalConfigSnapshot()).resolves.toEqual({
      status: 'unavailable',
    })
  })

  it('serializes cross-page sync work through one exclusive named Web Lock', async () => {
    const request = vi.fn(async (
      _name: string,
      _options: LockOptions,
      callback: (lock: Lock) => Promise<unknown>,
    ) => {
      return callback({} as Lock)
    })
    vi.stubGlobal('navigator', {
      locks: {
        request,
      },
    })
    const environment = createBrowserEnvironment()

    await expect(
      environment.withWebDavSyncLock(async () => 'checked'),
    ).resolves.toBe('checked')
    expect(request).toHaveBeenCalledWith(
      'lil-tab:webdav-sync',
      { mode: 'exclusive' },
      expect.any(Function),
    )
  })

  it('serializes overlapping fallback sync operations in order without Web Locks', async () => {
    vi.stubGlobal('navigator', {})
    const environment = createBrowserEnvironment()
    const firstStarted = createDeferred<void>()
    const firstRelease = createDeferred<void>()
    const events: string[] = []

    const first = environment.withWebDavSyncLock(async () => {
      events.push('first:start')
      firstStarted.resolve()
      await firstRelease.promise
      events.push('first:end')
      return 'first'
    })
    const second = environment.withWebDavSyncLock(async () => {
      events.push('second:start')
      return 'second'
    })

    await firstStarted.promise
    expect(events).toEqual(['first:start'])
    firstRelease.resolve()

    await expect(Promise.all([first, second])).resolves.toEqual(['first', 'second'])
    expect(events).toEqual([
      'first:start',
      'first:end',
      'second:start',
    ])
  })
})

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve
  })
  return { promise, resolve }
}
