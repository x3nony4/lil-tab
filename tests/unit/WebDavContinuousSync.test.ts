import type { LocalConfig, LocalConfigSnapshotResult } from '@/entrypoints/newtab/config'
import type { NewTabEnvironment } from '@/entrypoints/newtab/environment'
import type { PortableConfig } from '@/entrypoints/newtab/portable-config'
import type { WebDavFetch } from '@/entrypoints/newtab/webdav-client'
import type { WebDavSyncConfigStore } from '@/entrypoints/newtab/webdav-sync-coordinator'

import { describe, expect, it } from 'vitest'

import { parseLocalConfig } from '@/entrypoints/newtab/config'
import {
  createPortableConfig,
  serializePortableConfig,
} from '@/entrypoints/newtab/portable-config'
import { createWebDavClient } from '@/entrypoints/newtab/webdav-client'
import {
  createWebDavSyncCoordinator,
  WEBDAV_AUTO_CHECK_COALESCE_MS,
} from '@/entrypoints/newtab/webdav-sync-coordinator'
import {
  createDeferred,
  createLocalConfigHub,
  createTestEnvironment,
} from './helpers/new-tab'
import { WebDavContractServer } from './helpers/webdav-contract-server'

const DAV_DIRECTORY = 'https://dav.example/root/'
const DAV_FILE = 'https://dav.example/root/lil-tab.json'
const OTHER_DIRECTORY = 'https://other.example/root/'
const FIVE_MINUTES_MS = 5 * 60 * 1000
const CHECKED_AT = new Date('2026-12-30T08:00:00.000Z')

const EMPTY_PORTABLE = createPortableConfig({
  defaultEngine: 'bing',
  customEngines: [],
  dockItems: [],
})

describe('continuous WebDAV sync checks', () => {
  it.each([
    ['just before the boundary', FIVE_MINUTES_MS - 1, false],
    ['exactly at the boundary', FIVE_MINUTES_MS, true],
    ['after the boundary', FIVE_MINUTES_MS + 1, true],
  ])('applies the 5-minute throttle %s', async (_label, elapsed, shouldCheck) => {
    const harness = createHarness({
      now: new Date(CHECKED_AT.getTime() + elapsed),
    })

    const outcome = await harness.coordinator.checkOnOpen()

    expect(harness.server.requests).toHaveLength(shouldCheck ? 1 : 0)
    if (shouldCheck) {
      expect(outcome).toMatchObject({
        status: 'success',
        kind: 'not-modified',
      })
      expect(harness.hub.storedConfig).toMatchObject({
        sync: {
          baseline: {
            checkedAt: harness.now.toISOString(),
            etag: '"etag-1"',
          },
        },
      })
    }
    else {
      expect(outcome).toMatchObject({
        status: 'skipped',
        reason: 'fresh',
      })
      expect(harness.hub.writeCount).toBe(0)
    }
  })

  it('coordinates five concurrent pages through one exclusive lock and one network check', async () => {
    const hub = createLocalConfigHub({
      initialConfig: connectedConfig(),
    })
    const server = new WebDavContractServer({
      fileUrl: DAV_FILE,
      content: serializePortableConfig(EMPTY_PORTABLE),
      etag: '"etag-1"',
    })
    const client = createWebDavClient({ fetch: server.fetch })
    const lock = createSharedExclusiveLock()
    const pages = Array.from({ length: 5 }, () => {
      return createCoordinatorPage({
        hub,
        server,
        client,
        lock,
        now: new Date(CHECKED_AT.getTime() + FIVE_MINUTES_MS),
      })
    })

    const outcomes = await Promise.all(
      pages.map(page => page.coordinator.checkOnOpen()),
    )

    expect(server.requests).toHaveLength(1)
    expect(server.requests[0]?.headers['if-none-match']).toBe('"etag-1"')
    expect(outcomes.filter(outcome => outcome.status === 'success')).toHaveLength(1)
    expect(outcomes.filter((outcome) => {
      return outcome.status === 'skipped' && outcome.reason === 'fresh'
    })).toHaveLength(4)
    expect(hub.storedConfig).toMatchObject({
      sync: {
        baseline: {
          checkedAt: new Date(CHECKED_AT.getTime() + FIVE_MINUTES_MS).toISOString(),
        },
      },
    })
  })

  it.each([
    'network',
    'authentication',
    'invalid remote',
    'conflict',
    'remote missing',
  ] as const)(
    'coalesces five concurrent automatic checks when the first fails with %s',
    async (failureCase) => {
      const local = portableWithDock('local-only', 'Local Only', 'https://local.example/')
      const remote = portableWithDock('remote-only', 'Remote Only', 'https://remote.example/')
      const hadConflict = failureCase === 'conflict'
      const hub = createLocalConfigHub({
        initialConfig: connectedConfig({
          ...(hadConflict
            ? { dirty: true, local }
            : {}),
        }),
      })
      const server = new WebDavContractServer({
        fileUrl: DAV_FILE,
        ...(failureCase === 'remote missing'
          ? {}
          : failureCase === 'invalid remote'
            ? {
                content: '{',
                etag: '"etag-2"',
              }
            : hadConflict
              ? {
                  content: serializePortableConfig(remote),
                  etag: '"etag-2"',
                }
              : {
                  content: serializePortableConfig(EMPTY_PORTABLE),
                  etag: '"etag-1"',
                }),
      })
      if (failureCase === 'network') {
        server.failNext('GET', new TypeError('offline'))
      }
      if (failureCase === 'authentication') {
        server.failNext('GET', 401)
      }
      const client = createWebDavClient({ fetch: server.fetch })
      const lock = createSharedExclusiveLock()
      const now = new Date(CHECKED_AT.getTime() + FIVE_MINUTES_MS)
      const pages = Array.from({ length: 5 }, () => {
        return createCoordinatorPage({
          hub,
          server,
          client,
          lock,
          now,
        })
      })

      const outcomes = await Promise.all(
        pages.map(page => page.coordinator.checkOnOpen()),
      )

      expect(server.requests).toHaveLength(1)
      expect(outcomes[0]?.status).toBe(
        failureCase === 'conflict'
          ? 'conflict'
          : failureCase === 'remote missing'
            ? 'remote-missing'
            : 'failure',
      )
      expect(outcomes.slice(1)).toEqual(
        Array.from({ length: 4 }, () => ({
          status: 'skipped',
          reason: 'coalesced',
        })),
      )
      expect(hub.storedConfig).toMatchObject({
        sync: {
          baseline: {
            autoCheckAttemptedAt: now.toISOString(),
            checkedAt: CHECKED_AT.toISOString(),
          },
        },
      })
    },
  )

  it('expires the automatic check attempt marker after the short coalescing window', async () => {
    const now = new Date(CHECKED_AT.getTime() + FIVE_MINUTES_MS)
    const hub = createLocalConfigHub({
      initialConfig: connectedConfig(),
    })
    const server = new WebDavContractServer({
      fileUrl: DAV_FILE,
      content: serializePortableConfig(EMPTY_PORTABLE),
      etag: '"etag-1"',
    })
    const client = createWebDavClient({ fetch: server.fetch })
    const lock = createSharedExclusiveLock()
    const first = createCoordinatorPage({
      hub,
      server,
      client,
      lock,
      now,
    })
    server.failNext('GET', new TypeError('offline'))

    await expect(first.coordinator.checkOnOpen()).resolves.toMatchObject({
      status: 'failure',
      reason: 'network',
    })

    const stillCoalesced = createCoordinatorPage({
      hub,
      server,
      client,
      lock,
      now: new Date(now.getTime() + WEBDAV_AUTO_CHECK_COALESCE_MS - 1),
    })
    await expect(stillCoalesced.coordinator.checkOnOpen()).resolves.toMatchObject({
      status: 'skipped',
      reason: 'coalesced',
    })
    expect(server.requests).toHaveLength(1)

    const retryAt = new Date(now.getTime() + WEBDAV_AUTO_CHECK_COALESCE_MS)
    const retried = createCoordinatorPage({
      hub,
      server,
      client,
      lock,
      now: retryAt,
    })
    await expect(retried.coordinator.checkOnOpen()).resolves.toMatchObject({
      status: 'success',
      kind: 'not-modified',
    })
    expect(server.requests).toHaveLength(2)
    expect(hub.storedConfig).toMatchObject({
      sync: {
        baseline: {
          checkedAt: retryAt.toISOString(),
        },
      },
    })
  })

  it('returns disabled without a request when sync is disabled before the automatic attempt marker write', async () => {
    const harness = createHarness({
      config: connectedConfig({
        checkedAt: new Date(CHECKED_AT.getTime() - FIVE_MINUTES_MS).toISOString(),
      }),
    })
    const originalReadLatest = harness.store.readLatest
    let firstRead = true
    harness.store.readLatest = async () => {
      const snapshot = await originalReadLatest()
      if (firstRead) {
        firstRead = false
        await setSyncEnabled(harness.hub, false)
      }
      return snapshot
    }

    await expect(harness.coordinator.checkOnOpen()).resolves.toMatchObject({
      status: 'skipped',
      reason: 'disabled',
    })
    expect(harness.server.requests).toEqual([])
    expect((harness.hub.storedConfig as LocalConfig).sync?.baseline.autoCheckAttemptedAt)
      .toBeUndefined()
  })

  it('returns disabled without a request when sync is disabled while checking host permission', async () => {
    const harness = createHarness({
      config: connectedConfig({
        checkedAt: new Date(CHECKED_AT.getTime() - FIVE_MINUTES_MS).toISOString(),
      }),
    })
    harness.environment.hasWebDavOriginPermission = async () => {
      await setSyncEnabled(harness.hub, false)
      return true
    }

    await expect(harness.coordinator.checkOnOpen()).resolves.toMatchObject({
      status: 'skipped',
      reason: 'disabled',
    })
    expect(harness.server.requests).toEqual([])
  })

  it.each([
    ['disconnect', 'remote'],
    ['pause', 'remote'],
    ['reconnect', 'local'],
  ] as const)(
    'revalidates the active generation after permission when another tab performs %s',
    async (mutation, choice) => {
      const local = portableWithDock('local-a', 'Local A', 'https://a.example/')
      const oldRemote = portableWithDock('remote-b', 'Remote B', 'https://b.example/')
      const newRemote = portableWithDock('new-c', 'New C', 'https://c.example/')
      const hub = createLocalConfigHub({
        initialConfig: connectedConfig({
          dirty: true,
          local,
        }),
      })
      const harness = createHarness({
        hub,
        remote: oldRemote,
        remoteEtag: '"etag-2"',
      })
      const detected = await harness.coordinator.syncNow()
      if (detected.status !== 'conflict') {
        throw new Error('Expected an initial conflict')
      }

      const permissionStarted = createDeferred<void>()
      const releasePermission = createDeferred<void>()
      harness.environment.hasWebDavOriginPermission = async () => {
        permissionStarted.resolve()
        await releasePermission.promise
        return true
      }

      const originalRead = harness.environment.readWebDavConfig
      let oldReads = 0
      let newReads = 0
      let oldWrites = 0
      harness.environment.readWebDavConfig = async (connection, options) => {
        if (connection.username === 'alice') {
          oldReads += 1
          return originalRead(connection, options)
        }
        newReads += 1
        return {
          status: 'found',
          document: newRemote,
          etag: '"new-etag"',
        }
      }
      harness.environment.writeWebDavConfig = async () => {
        oldWrites += 1
        throw new Error('Unexpected old-connection write')
      }

      const resolution = choice === 'local'
        ? harness.coordinator.resolveConflictWithLocal(detected.conflict)
        : harness.coordinator.resolveConflictWithRemote(detected.conflict)
      await permissionStarted.promise

      if (mutation === 'disconnect') {
        await removeSyncConnection(hub)
      }
      else if (mutation === 'pause') {
        await setSyncEnabled(hub, false)
      }
      else {
        await switchActiveConnection(hub, 'new-password', '"new-baseline"')
      }
      releasePermission.resolve()

      const outcome = await resolution
      if (mutation === 'disconnect') {
        expect(outcome).toEqual({
          status: 'skipped',
          reason: 'not-configured',
        })
      }
      else if (mutation === 'pause') {
        expect(outcome).toEqual({
          status: 'skipped',
          reason: 'disabled',
        })
      }
      else {
        expect(outcome).toMatchObject({
          status: 'conflict',
          conflict: {
            remote: newRemote,
            remoteEtag: '"new-etag"',
            binding: {
              baselineEtag: '"new-baseline"',
            },
          },
        })
      }

      expect(oldReads).toBe(0)
      expect(oldWrites).toBe(0)
      if (mutation === 'reconnect') {
        expect(newReads).toBe(1)
      }
      else {
        expect(newReads).toBe(0)
      }
      expect(harness.server.requests).toHaveLength(1)
    },
  )

  it('lets a manual sync bypass the throttle while still using conditional GET', async () => {
    const harness = createHarness()

    const outcome = await harness.coordinator.syncNow()

    expect(outcome).toMatchObject({
      status: 'success',
      kind: 'not-modified',
    })
    expect(harness.server.requests).toHaveLength(1)
    expect(harness.server.requests[0]?.headers['if-none-match']).toBe('"etag-1"')
  })

  it('never contacts WebDAV for manual sync while sync is disabled', async () => {
    const harness = createHarness({
      config: connectedConfig({
        enabled: false,
        checkedAt: new Date(CHECKED_AT.getTime() - FIVE_MINUTES_MS).toISOString(),
      }),
    })

    await expect(harness.coordinator.syncNow()).resolves.toMatchObject({
      status: 'skipped',
      reason: 'disabled',
    })
    expect(harness.server.requests).toEqual([])
  })

  it('conditionally pushes a dirty local snapshot after a 304 remote check', async () => {
    const local = portableWithDock('local-only', 'Local Only', 'https://local.example/')
    const harness = createHarness({
      config: connectedConfig({
        dirty: true,
        local,
      }),
    })

    await expect(harness.coordinator.syncNow()).resolves.toMatchObject({
      status: 'success',
      kind: 'pushed',
    })

    expect(harness.server.requests.map(request => request.method)).toEqual(['GET', 'PUT'])
    expect(harness.server.requests[1]?.headers['if-match']).toBe('"etag-1"')
    expect(JSON.parse(harness.server.content ?? '')).toEqual(local)
    expect(harness.hub.storedConfig).toMatchObject({
      sync: {
        baseline: {
          checkedAt: harness.now.toISOString(),
          etag: '"etag-2"',
        },
      },
    })
    expect(portableFromStored(harness.hub.storedConfig)).toEqual(local)
    expect((harness.hub.storedConfig as LocalConfig).sync?.baseline.dirty).toBe(false)
  })

  it('uses the validated strong ETag returned by a 304 as the dirty push precondition', async () => {
    const local = portableWithDock('local-only', 'Local Only', 'https://local.example/')
    const rotatedEtag = '"etag-rotated"'
    let server: WebDavContractServer | undefined
    const harness = createHarness({
      config: connectedConfig({
        dirty: true,
        local,
      }),
      wrapFetch: baseFetch => async (input, init) => {
        const method = (init.method ?? 'GET').toUpperCase()
        if (method === 'GET') {
          await baseFetch(input, init)
          return new Response(null, {
            status: 304,
            headers: {
              etag: rotatedEtag,
            },
          })
        }
        if (new Headers(init.headers).get('if-match') !== rotatedEtag) {
          return new Response(null, { status: 412 })
        }
        if (server) {
          server.etag = rotatedEtag
        }
        return baseFetch(input, init)
      },
    })
    server = harness.server

    await expect(harness.coordinator.syncNow()).resolves.toMatchObject({
      status: 'success',
      kind: 'pushed',
    })

    expect(harness.server.requests.map(request => request.method)).toEqual(['GET', 'PUT'])
    expect(harness.server.requests[1]?.headers['if-match']).toBe(rotatedEtag)
    expect(JSON.parse(harness.server.content ?? '')).toEqual(local)
    expect((harness.hub.storedConfig as LocalConfig).sync?.baseline.etag).toBe('"etag-2"')
  })

  it('applies a changed remote document when the local portable snapshot is clean', async () => {
    const remote = portableWithDock('remote-only', 'Remote Only', 'https://remote.example/')
    const harness = createHarness({
      remote,
      remoteEtag: '"etag-2"',
    })

    await expect(harness.coordinator.syncNow()).resolves.toMatchObject({
      status: 'success',
      kind: 'applied',
    })

    expect(harness.server.requests.map(request => request.method)).toEqual(['GET'])
    expect(portableFromStored(harness.hub.storedConfig)).toEqual(remote)
    expect((harness.hub.storedConfig as LocalConfig).appearance.theme).toBe('light')
    expect((harness.hub.storedConfig as LocalConfig).sync?.baseline).toEqual({
      etag: '"etag-2"',
      checkedAt: harness.now.toISOString(),
      dirty: false,
    })
  })

  it('enters conflict without overwriting when both remote and local portable data changed', async () => {
    const local = portableWithDock('local-only', 'Local Only', 'https://local.example/')
    const remote = portableWithDock('remote-only', 'Remote Only', 'https://remote.example/')
    const harness = createHarness({
      config: connectedConfig({
        dirty: true,
        local,
      }),
      remote,
      remoteEtag: '"etag-2"',
    })

    await expect(harness.coordinator.syncNow()).resolves.toMatchObject({
      status: 'conflict',
      conflict: {
        local,
        remote,
        remoteEtag: '"etag-2"',
      },
    })

    expect(harness.server.requests.map(request => request.method)).toEqual(['GET'])
    expect(JSON.parse(harness.server.content ?? '')).toEqual(remote)
    expect(portableFromStored(harness.hub.storedConfig)).toEqual(local)
    expect((harness.hub.storedConfig as LocalConfig).sync?.baseline.dirty).toBe(true)
  })

  it('keeps newer local edits dirty when local data changes while a conditional PUT is in flight', async () => {
    const uploaded = portableWithDock('first', 'First', 'https://first.example/')
    const newer = portableWithDock('second', 'Second', 'https://second.example/')
    const putStarted = createDeferred<void>()
    const releasePut = createDeferred<void>()
    const harness = createHarness({
      config: connectedConfig({
        dirty: true,
        local: uploaded,
      }),
      wrapFetch: baseFetch => async (input, init) => {
        if ((init.method ?? 'GET').toUpperCase() === 'PUT') {
          putStarted.resolve()
          await releasePut.promise
        }
        return baseFetch(input, init)
      },
    })

    const result = harness.coordinator.syncNow()
    await putStarted.promise
    await harness.hub.updateLocalConfig((current) => {
      const config = current as LocalConfig
      return {
        status: 'written',
        config: {
          ...config,
          search: {
            defaultEngine: newer.search.defaultEngine,
            customEngines: newer.search.customEngines,
          },
          dock: {
            items: newer.dock.items,
          },
          ...(config.sync
            ? {
                sync: {
                  ...config.sync,
                  baseline: {
                    ...config.sync.baseline,
                    dirty: true,
                  },
                },
              }
            : {}),
        },
      }
    })
    releasePut.resolve()

    await expect(result).resolves.toMatchObject({
      status: 'success',
      kind: 'pushed',
    })
    expect(JSON.parse(harness.server.content ?? '')).toEqual(uploaded)
    expect(portableFromStored(harness.hub.storedConfig)).toEqual(newer)
    expect((harness.hub.storedConfig as LocalConfig).sync?.baseline).toEqual({
      etag: '"etag-2"',
      checkedAt: harness.now.toISOString(),
      dirty: true,
    })
  })

  it('turns a 412 conditional PUT race into conflict without overwriting remote data', async () => {
    const local = portableWithDock('local-only', 'Local Only', 'https://local.example/')
    const racingRemote = portableWithDock('racing', 'Racing', 'https://racing.example/')
    const harness = createHarness({
      config: connectedConfig({
        dirty: true,
        local,
      }),
      wrapFetch: baseFetch => async (input, init) => {
        if ((init.method ?? 'GET').toUpperCase() === 'PUT') {
          harness.server.setDocument(
            serializePortableConfig(racingRemote),
            '"etag-racing"',
          )
        }
        return baseFetch(input, init)
      },
    })

    await expect(harness.coordinator.syncNow()).resolves.toMatchObject({
      status: 'conflict',
      conflict: {
        local,
        remote: racingRemote,
        remoteEtag: '"etag-racing"',
      },
    })

    expect(harness.server.requests.map(request => request.method)).toEqual(['GET', 'PUT', 'GET'])
    expect(harness.server.requests[1]?.headers['if-match']).toBe('"etag-1"')
    expect(JSON.parse(harness.server.content ?? '')).toEqual(racingRemote)
    expect(portableFromStored(harness.hub.storedConfig)).toEqual(local)
    expect((harness.hub.storedConfig as LocalConfig).sync?.baseline.dirty).toBe(true)
  })

  it('keeps dirty local data after a failed push and recovers safely on the next check', async () => {
    const local = portableWithDock('local-only', 'Local Only', 'https://local.example/')
    const harness = createHarness({
      config: connectedConfig({
        dirty: true,
        local,
      }),
    })
    harness.server.failNext('PUT', new TypeError('offline'))

    await expect(harness.coordinator.syncNow()).resolves.toMatchObject({
      status: 'failure',
      reason: 'network',
    })
    expect(portableFromStored(harness.hub.storedConfig)).toEqual(local)
    expect((harness.hub.storedConfig as LocalConfig).sync?.baseline.dirty).toBe(true)
    expect(JSON.parse(harness.server.content ?? '')).toEqual(EMPTY_PORTABLE)

    await expect(harness.coordinator.syncNow()).resolves.toMatchObject({
      status: 'success',
      kind: 'pushed',
    })
    expect(JSON.parse(harness.server.content ?? '')).toEqual(local)
    expect((harness.hub.storedConfig as LocalConfig).sync?.baseline.dirty).toBe(false)
  })

  it('resolves a conflict locally with a conditional PUT against the conflict remote ETag', async () => {
    const local = portableWithDock('local-only', 'Local Only', 'https://local.example/')
    const remote = portableWithDock('remote-only', 'Remote Only', 'https://remote.example/')
    const harness = createHarness({
      config: connectedConfig({
        dirty: true,
        local,
      }),
      remote,
      remoteEtag: '"etag-2"',
    })
    const detected = await harness.coordinator.syncNow()
    if (detected.status !== 'conflict') {
      throw new Error('Expected a conflict before resolving it locally')
    }

    await expect(
      harness.coordinator.resolveConflictWithLocal(detected.conflict),
    ).resolves.toMatchObject({
      status: 'success',
      kind: 'pushed',
    })

    expect(harness.server.requests.map(request => request.method)).toEqual(['GET', 'PUT'])
    expect(harness.server.requests[1]?.headers['if-match']).toBe('"etag-2"')
    expect(JSON.parse(harness.server.content ?? '')).toEqual(local)
    expect(portableFromStored(harness.hub.storedConfig)).toEqual(local)
    expect((harness.hub.storedConfig as LocalConfig).sync?.baseline).toEqual({
      etag: '"etag-3"',
      checkedAt: harness.now.toISOString(),
      dirty: false,
    })
  })

  it('resolves a conflict remotely only after revalidating its ETag and applies the confirmed remote snapshot', async () => {
    const local = connectedConfig({
      dirty: true,
      local: portableWithDock('local-only', 'Local Only', 'https://local.example/'),
    })
    const remote = portableWithDock('remote-only', 'Remote Only', 'https://remote.example/')
    const harness = createHarness({
      config: local,
      remote,
      remoteEtag: '"etag-2"',
    })
    const detected = await harness.coordinator.syncNow()
    if (detected.status !== 'conflict') {
      throw new Error('Expected a conflict before resolving it remotely')
    }

    await expect(
      harness.coordinator.resolveConflictWithRemote(detected.conflict),
    ).resolves.toMatchObject({
      status: 'success',
      kind: 'applied',
    })

    expect(harness.server.requests.map(request => request.method)).toEqual(['GET', 'GET'])
    expect(harness.server.requests[1]?.headers['if-none-match']).toBe('"etag-2"')
    expect(portableFromStored(harness.hub.storedConfig)).toEqual(remote)
    expect((harness.hub.storedConfig as LocalConfig).appearance.theme).toBe('light')
    expect((harness.hub.storedConfig as LocalConfig).sync?.baseline).toEqual({
      etag: '"etag-2"',
      checkedAt: harness.now.toISOString(),
      dirty: false,
    })
  })

  it('refreshes a remote conflict instead of overwriting local data changed after confirmation', async () => {
    const local = portableWithDock('local-a', 'Local A', 'https://a.example/')
    const remote = portableWithDock('remote-b', 'Remote B', 'https://b.example/')
    const newerLocal = portableWithDock('local-c', 'Local C', 'https://c.example/')
    const harness = createHarness({
      config: connectedConfig({
        dirty: true,
        local,
      }),
      remote,
      remoteEtag: '"etag-2"',
    })
    const detected = await harness.coordinator.syncNow()
    if (detected.status !== 'conflict') {
      throw new Error('Expected a conflict before changing local data')
    }
    await harness.hub.updateLocalConfig((current) => {
      const config = current as LocalConfig
      return {
        status: 'written',
        config: {
          ...config,
          dock: {
            items: newerLocal.dock.items,
          },
        },
      }
    })

    await expect(
      harness.coordinator.resolveConflictWithRemote(detected.conflict),
    ).resolves.toMatchObject({
      status: 'conflict',
      conflict: {
        local: newerLocal,
        remote,
        remoteEtag: '"etag-2"',
      },
    })
    expect(portableFromStored(harness.hub.storedConfig)).toEqual(newerLocal)
    expect(harness.server.requests.map(request => request.method)).toEqual(['GET', 'GET'])
  })

  it('refreshes a remote conflict when the remote changes before the user confirms using it', async () => {
    const local = portableWithDock('local-a', 'Local A', 'https://a.example/')
    const firstRemote = portableWithDock('remote-b', 'Remote B', 'https://b.example/')
    const newerRemote = portableWithDock('remote-c', 'Remote C', 'https://c.example/')
    const harness = createHarness({
      config: connectedConfig({
        dirty: true,
        local,
      }),
      remote: firstRemote,
      remoteEtag: '"etag-2"',
    })
    const detected = await harness.coordinator.syncNow()
    if (detected.status !== 'conflict') {
      throw new Error('Expected a conflict before changing remote data')
    }
    harness.server.setDocument(
      serializePortableConfig(newerRemote),
      '"etag-3"',
    )

    const refreshed = await harness.coordinator.resolveConflictWithRemote(detected.conflict)
    expect(refreshed).toMatchObject({
      status: 'conflict',
      conflict: {
        local,
        remote: newerRemote,
        remoteEtag: '"etag-3"',
      },
    })
    expect(portableFromStored(harness.hub.storedConfig)).toEqual(local)

    if (refreshed.status !== 'conflict') {
      throw new Error('Expected a refreshed conflict')
    }
    await expect(
      harness.coordinator.resolveConflictWithRemote(refreshed.conflict),
    ).resolves.toMatchObject({
      status: 'success',
      kind: 'applied',
    })
    expect(portableFromStored(harness.hub.storedConfig)).toEqual(newerRemote)
  })

  it.each(['local', 'remote'] as const)(
    'discards a stale conflict after disconnecting and reconnecting to another target before the %s choice',
    async (choice) => {
      const local = portableWithDock('local-a', 'Local A', 'https://a.example/')
      const firstRemote = portableWithDock('remote-b', 'Remote B', 'https://b.example/')
      const otherRemote = portableWithDock('other-c', 'Other C', 'https://c.example/')
      const harness = createHarness({
        config: connectedConfig({
          dirty: true,
          local,
        }),
        remote: firstRemote,
        remoteEtag: '"etag-2"',
      })
      const detected = await harness.coordinator.syncNow()
      if (detected.status !== 'conflict') {
        throw new Error('Expected an initial conflict')
      }

      const disconnected = connectedConfig({
        dirty: true,
        local,
      })
      delete disconnected.sync
      await harness.hub.updateLocalConfig(() => ({
        status: 'written',
        config: disconnected,
      }))
      const reconnected: LocalConfig = {
        ...disconnected,
        sync: {
          connection: {
            directoryUrl: OTHER_DIRECTORY,
            username: 'bob',
            password: 'other-secret',
            enabled: true,
          },
          baseline: {
            etag: '"other-baseline"',
            checkedAt: '2026-12-30T09:00:00.000Z',
            dirty: true,
          },
        },
      }
      await harness.hub.updateLocalConfig(() => ({
        status: 'written',
        config: reconnected,
      }))

      const originalRead = harness.environment.readWebDavConfig
      let otherTargetReads = 0
      harness.environment.readWebDavConfig = async (connection, options) => {
        if (connection.directoryUrl === OTHER_DIRECTORY) {
          otherTargetReads += 1
          return {
            status: 'found',
            document: otherRemote,
            etag: '"other-etag"',
          }
        }
        return originalRead(connection, options)
      }

      const outcome = choice === 'local'
        ? await harness.coordinator.resolveConflictWithLocal(detected.conflict)
        : await harness.coordinator.resolveConflictWithRemote(detected.conflict)

      expect(outcome).toMatchObject({
        status: 'conflict',
        conflict: {
          local,
          remote: otherRemote,
          remoteEtag: '"other-etag"',
          binding: {
            baselineEtag: '"other-baseline"',
            checkedAt: '2026-12-30T09:00:00.000Z',
          },
        },
      })
      if (outcome.status !== 'conflict') {
        throw new Error('Expected a refreshed conflict')
      }
      expect(outcome.conflict.binding.connectionId).not.toBe(
        detected.conflict.binding.connectionId,
      )
      expect(outcome.conflict.binding.connectionId).not.toContain('other-secret')
      expect(outcome.conflict.binding.connectionId).not.toContain('app-password')
      expect(otherTargetReads).toBe(1)
      expect(harness.server.requests.map(request => request.method)).toEqual(['GET'])
      expect(portableFromStored(harness.hub.storedConfig)).toEqual(local)
    },
  )

  it.each(['local', 'remote'] as const)(
    'discards a conflict whose baseline generation changed before the %s choice',
    async (choice) => {
      const local = portableWithDock('local-a', 'Local A', 'https://a.example/')
      const remote = portableWithDock('remote-b', 'Remote B', 'https://b.example/')
      const harness = createHarness({
        config: connectedConfig({
          dirty: true,
          local,
        }),
        remote,
        remoteEtag: '"etag-2"',
      })
      const detected = await harness.coordinator.syncNow()
      if (detected.status !== 'conflict') {
        throw new Error('Expected an initial conflict')
      }
      await harness.hub.updateLocalConfig((current) => {
        const config = current as LocalConfig
        if (!config.sync) {
          return {
            status: 'unchanged',
            config,
          }
        }
        return {
          status: 'written',
          config: {
            ...config,
            sync: {
              ...config.sync,
              baseline: {
                ...config.sync.baseline,
                etag: '"etag-generation-2"',
                checkedAt: '2026-12-30T09:05:00.000Z',
              },
            },
          },
        }
      })

      const outcome = choice === 'local'
        ? await harness.coordinator.resolveConflictWithLocal(detected.conflict)
        : await harness.coordinator.resolveConflictWithRemote(detected.conflict)

      expect(outcome).toMatchObject({
        status: 'conflict',
        conflict: {
          local,
          remote,
          remoteEtag: '"etag-2"',
          binding: {
            baselineEtag: '"etag-generation-2"',
            checkedAt: '2026-12-30T09:05:00.000Z',
          },
        },
      })
      expect(harness.server.requests.map(request => request.method)).toEqual(['GET', 'GET'])
      expect(portableFromStored(harness.hub.storedConfig)).toEqual(local)
    },
  )

  it.each(['found', 'not-modified', 'missing'] as const)(
    'discards a conditional GET result fetched for old credentials when credentials reconnect in flight (%s)',
    async (oldResponseKind) => {
      const oldRemote = portableWithDock('old', 'Old', 'https://old.example/')
      const newRemote = portableWithDock('new', 'New', 'https://new.example/')
      const hub = createLocalConfigHub({
        initialConfig: connectedConfig(),
      })
      let switched = false
      const harness = createHarness({
        hub,
        remote: oldResponseKind === 'found'
          ? oldRemote
          : oldResponseKind === 'missing'
            ? null
            : EMPTY_PORTABLE,
        remoteEtag: oldResponseKind === 'found'
          ? '"etag-2"'
          : '"etag-1"',
        wrapFetch: baseFetch => async (input, init) => {
          if (isNewCredentialRequest(init)) {
            return remoteDocumentResponse(newRemote, '"etag-new"')
          }
          const response = await baseFetch(input, init)
          if (!switched) {
            switched = true
            await switchActiveConnection(hub, 'new-password')
          }
          return response
        },
      })

      await expect(harness.coordinator.syncNow()).resolves.toMatchObject({
        status: 'success',
        kind: 'applied',
      })

      expect(portableFromStored(hub.storedConfig)).toEqual(newRemote)
      expect((hub.storedConfig as LocalConfig).sync).toMatchObject({
        connection: {
          username: 'bob',
          password: 'new-password',
        },
        baseline: {
          etag: '"etag-new"',
          dirty: false,
        },
      })
    },
  )

  it('re-evaluates the new connection when a PUT confirmation GET reports remote-missing after credentials change', async () => {
    const local = portableWithDock('local-a', 'Local A', 'https://a.example/')
    const hub = createLocalConfigHub({
      initialConfig: connectedConfig({
        dirty: true,
        local,
      }),
    })
    const harness = createHarness({
      hub,
    })
    const originalRead = harness.environment.readWebDavConfig
    let writeCount = 0
    harness.environment.readWebDavConfig = async (connection, options) => {
      if (connection.username === 'bob') {
        return {
          status: 'not-modified',
          etag: '"new-baseline"',
        }
      }
      return originalRead(connection, options)
    }
    harness.environment.writeWebDavConfig = async (_request) => {
      writeCount += 1
      if (writeCount === 1) {
        await switchActiveConnection(hub, 'new-password', '"new-baseline"')
        return {
          status: 'failure',
          reason: 'remote-missing',
        }
      }
      return {
        status: 'written',
        etag: '"new-etag"',
      }
    }

    const outcome = await harness.coordinator.syncNow()

    expect(outcome).toMatchObject({
      status: 'success',
      kind: 'pushed',
      binding: {
        baselineEtag: '"new-etag"',
      },
    })
    expect(writeCount).toBe(2)
    expect(hub.storedConfig).toMatchObject({
      sync: {
        connection: {
          username: 'bob',
          password: 'new-password',
        },
        baseline: {
          etag: '"new-etag"',
          dirty: false,
        },
      },
    })
    expect(portableFromStored(hub.storedConfig)).toEqual(local)
  })

  it('re-evaluates the active connection when credentials change during the 412 refresh GET', async () => {
    const local = portableWithDock('local-a', 'Local A', 'https://a.example/')
    const newRemote = portableWithDock('new-c', 'New C', 'https://c.example/')
    const hub = createLocalConfigHub({
      initialConfig: connectedConfig({
        dirty: true,
        local,
      }),
    })
    let baseGetCount = 0
    let switched = false
    const harness = createHarness({
      hub,
      wrapFetch: baseFetch => async (input, init) => {
        const method = (init.method ?? 'GET').toUpperCase()
        if (isNewCredentialRequest(init)) {
          return remoteDocumentResponse(newRemote, '"etag-new"')
        }
        if (method === 'PUT') {
          return new Response(null, { status: 412 })
        }
        const response = await baseFetch(input, init)
        baseGetCount += 1
        if (baseGetCount === 2 && !switched) {
          switched = true
          await switchActiveConnection(hub, 'new-password', '"etag-new-baseline"')
        }
        return response
      },
    })

    const outcome = await harness.coordinator.syncNow()
    expect(outcome).toMatchObject({
      status: 'conflict',
      conflict: {
        local,
        remote: newRemote,
        remoteEtag: '"etag-new"',
        binding: {
          baselineEtag: '"etag-new-baseline"',
        },
      },
    })
    expect(harness.server.requests.map(request => request.method)).toEqual(['GET', 'GET'])
    expect(hub.storedConfig).toMatchObject({
      sync: {
        connection: {
          username: 'bob',
          password: 'new-password',
        },
        baseline: {
          dirty: true,
        },
      },
    })
    expect(portableFromStored(hub.storedConfig)).toEqual(local)
  })

  it('discards a conflict remote-choice validation fetched before credentials change in flight', async () => {
    const local = portableWithDock('local-a', 'Local A', 'https://a.example/')
    const firstRemote = portableWithDock('remote-b', 'Remote B', 'https://b.example/')
    const newRemote = portableWithDock('new-c', 'New C', 'https://c.example/')
    const hub = createLocalConfigHub({
      initialConfig: connectedConfig({
        dirty: true,
        local,
      }),
    })
    let interceptChoiceGet = false
    let switched = false
    const harness = createHarness({
      hub,
      remote: firstRemote,
      remoteEtag: '"etag-2"',
      wrapFetch: baseFetch => async (input, init) => {
        if (isNewCredentialRequest(init)) {
          return remoteDocumentResponse(newRemote, '"etag-new"')
        }
        const response = await baseFetch(input, init)
        if (interceptChoiceGet && !switched) {
          switched = true
          interceptChoiceGet = false
          await switchActiveConnection(hub, 'new-password', '"etag-new-baseline"')
        }
        return response
      },
    })
    const detected = await harness.coordinator.syncNow()
    if (detected.status !== 'conflict') {
      throw new Error('Expected an initial conflict')
    }
    interceptChoiceGet = true

    const outcome = await harness.coordinator.resolveConflictWithRemote(detected.conflict)

    expect(outcome).toMatchObject({
      status: 'conflict',
      conflict: {
        local,
        remote: newRemote,
        remoteEtag: '"etag-new"',
        binding: {
          baselineEtag: '"etag-new-baseline"',
        },
      },
    })
    expect(harness.server.requests.map(request => request.method)).toEqual(['GET', 'GET'])
    expect(hub.storedConfig).toMatchObject({
      sync: {
        connection: {
          username: 'bob',
          password: 'new-password',
        },
        baseline: {
          dirty: true,
        },
      },
    })
    expect(portableFromStored(hub.storedConfig)).toEqual(local)
  })

  it('treats a previously synced remote 404 as missing and recreates it only through conditional create', async () => {
    const local = portableWithDock('local-only', 'Local Only', 'https://local.example/')
    const harness = createHarness({
      config: connectedConfig({
        dirty: true,
        local,
      }),
      remote: null,
    })

    const missing = await harness.coordinator.syncNow()
    expect(missing).toMatchObject({
      status: 'remote-missing',
    })
    if (missing.status !== 'remote-missing') {
      throw new Error('Expected a remote-missing state')
    }
    expect(portableFromStored(harness.hub.storedConfig)).toEqual(local)
    expect(harness.server.requests.map(request => request.method)).toEqual(['GET'])
    expect(harness.server.content).toBeUndefined()

    await expect(
      harness.coordinator.recreateRemote(missing.binding),
    ).resolves.toMatchObject({
      status: 'success',
      kind: 'recreated',
    })
    expect(harness.server.requests.map(request => request.method)).toEqual(['GET', 'PUT'])
    expect(harness.server.requests[1]?.headers['if-none-match']).toBe('*')
    expect(JSON.parse(harness.server.content ?? '')).toEqual(local)
    expect((harness.hub.storedConfig as LocalConfig).sync?.baseline).toEqual({
      etag: '"etag-2"',
      checkedAt: harness.now.toISOString(),
      dirty: false,
    })
  })

  it('revalidates the displayed remote-missing binding after acquiring the sync lock before recreating', async () => {
    const local = portableWithDock('local-only', 'Local Only', 'https://local.example/')
    const hub = createLocalConfigHub({
      initialConfig: connectedConfig({
        dirty: true,
        local,
      }),
    })
    const harness = createHarness({
      hub,
      remote: null,
    })
    const missing = await harness.coordinator.syncNow()
    if (missing.status !== 'remote-missing') {
      throw new Error('Expected an initial remote-missing state')
    }

    const lockEntered = createDeferred<void>()
    const releaseLock = createDeferred<void>()
    let gateLock = true
    harness.environment.withWebDavSyncLock = async (operation) => {
      if (gateLock) {
        gateLock = false
        lockEntered.resolve()
        await releaseLock.promise
      }
      return operation()
    }

    const originalRead = harness.environment.readWebDavConfig
    let newReads = 0
    let writes = 0
    harness.environment.readWebDavConfig = async (connection, options) => {
      if (connection.username === 'bob') {
        newReads += 1
        return { status: 'missing' }
      }
      return originalRead(connection, options)
    }
    harness.environment.writeWebDavConfig = async () => {
      writes += 1
      return {
        status: 'written',
        etag: '"unexpected-create"',
      }
    }

    const recreation = harness.coordinator.recreateRemote(missing.binding)
    await lockEntered.promise
    await switchActiveConnection(hub, 'new-password', '"new-baseline"')
    releaseLock.resolve()

    const outcome = await recreation
    expect(outcome).toMatchObject({
      status: 'remote-missing',
      binding: {
        baselineEtag: '"new-baseline"',
      },
    })
    if (outcome.status !== 'remote-missing') {
      throw new Error('Expected a refreshed remote-missing outcome')
    }
    expect(outcome.binding.connectionId).not.toBe(missing.binding.connectionId)
    expect(newReads).toBe(1)
    expect(writes).toBe(0)
    expect(hub.storedConfig).toMatchObject({
      sync: {
        connection: {
          username: 'bob',
          password: 'new-password',
        },
        baseline: {
          etag: '"new-baseline"',
        },
      },
    })
  })

  it('stops without overwriting invalid remote content and preserves dirty local data', async () => {
    const local = portableWithDock('local-only', 'Local Only', 'https://local.example/')
    const harness = createHarness({
      config: connectedConfig({
        dirty: true,
        local,
      }),
      remoteContent: '{',
      remoteEtag: '"etag-2"',
    })

    await expect(harness.coordinator.syncNow()).resolves.toMatchObject({
      status: 'failure',
      reason: 'invalid-json',
    })
    expect(portableFromStored(harness.hub.storedConfig)).toEqual(local)
    expect((harness.hub.storedConfig as LocalConfig).sync?.baseline.dirty).toBe(true)
    expect(harness.server.content).toBe('{')
    expect(harness.server.requests.map(request => request.method)).toEqual(['GET'])
  })

  it('reports revoked optional host permission without contacting WebDAV', async () => {
    const harness = createHarness({
      hasPermission: false,
    })

    await expect(harness.coordinator.syncNow()).resolves.toMatchObject({
      status: 'failure',
      reason: 'permission-denied',
    })
    expect(harness.server.requests).toEqual([])
  })

  it.each(['read', 'write'] as const)(
    'reports a storage failure when a clean 304 baseline refresh cannot %s local state',
    async (failure) => {
      const initialConfig = connectedConfig()
      const hub = createLocalConfigHub({
        initialConfig,
      })
      const harness = createHarness({
        hub,
        wrapFetch: baseFetch => async (input, init) => {
          const response = await baseFetch(input, init)
          failLocalStorage(hub, failure)
          return response
        },
      })

      await expect(harness.coordinator.syncNow()).resolves.toMatchObject({
        status: 'failure',
        reason: 'storage-failed',
      })

      expect(harness.server.requests.map(request => request.method)).toEqual(['GET'])
      expect(harness.hub.storedConfig).toEqual(initialConfig)
      expect(portableFromStored(harness.hub.storedConfig)).toEqual(EMPTY_PORTABLE)
    },
  )

  it.each(['read', 'write'] as const)(
    'reports a storage failure when a changed remote config cannot %s local state',
    async (failure) => {
      const remote = portableWithDock('remote-only', 'Remote Only', 'https://remote.example/')
      const initialConfig = connectedConfig()
      const hub = createLocalConfigHub({
        initialConfig,
      })
      const harness = createHarness({
        hub,
        remote,
        remoteEtag: '"etag-2"',
        wrapFetch: baseFetch => async (input, init) => {
          const response = await baseFetch(input, init)
          failLocalStorage(hub, failure)
          return response
        },
      })

      await expect(harness.coordinator.syncNow()).resolves.toMatchObject({
        status: 'failure',
        reason: 'storage-failed',
      })

      expect(harness.server.requests.map(request => request.method)).toEqual(['GET'])
      expect(JSON.parse(harness.server.content ?? '')).toEqual(remote)
      expect(harness.hub.storedConfig).toEqual(initialConfig)
      expect(portableFromStored(harness.hub.storedConfig)).toEqual(EMPTY_PORTABLE)
    },
  )

  it.each(['read', 'write'] as const)(
    'retains dirty non-success state when a completed PUT baseline cannot %s local state',
    async (failure) => {
      const local = portableWithDock('local-only', 'Local Only', 'https://local.example/')
      const initialConfig = connectedConfig({
        dirty: true,
        local,
      })
      const hub = createLocalConfigHub({
        initialConfig,
      })
      const harness = createHarness({
        hub,
        wrapFetch: baseFetch => async (input, init) => {
          const response = await baseFetch(input, init)
          if ((init.method ?? 'GET').toUpperCase() === 'PUT') {
            failLocalStorage(hub, failure)
          }
          return response
        },
      })

      await expect(harness.coordinator.syncNow()).resolves.toMatchObject({
        status: 'failure',
        reason: 'storage-failed',
      })

      expect(harness.server.requests.map(request => request.method)).toEqual(['GET', 'PUT'])
      expect(JSON.parse(harness.server.content ?? '')).toEqual(local)
      expect(harness.hub.storedConfig).toEqual(initialConfig)
      const stored = harness.hub.storedConfig as LocalConfig
      expect(stored.sync?.baseline.dirty).toBe(true)
      expect(stored.sync?.baseline.checkedAt).toBe(CHECKED_AT.toISOString())
      expect(portableFromStored(stored)).toEqual(local)
    },
  )

  it.each(['automatic', 'manual'] as const)(
    'reports storage failure when the initial snapshot cannot be read for %s sync',
    async (mode) => {
      const initialConfig = connectedConfig({
        checkedAt: new Date(CHECKED_AT.getTime() - FIVE_MINUTES_MS).toISOString(),
      })
      const harness = createHarness({
        config: initialConfig,
      })
      harness.hub.setFailRead(true)

      await expect(
        mode === 'automatic'
          ? harness.coordinator.checkOnOpen()
          : harness.coordinator.syncNow(),
      ).resolves.toMatchObject({
        status: 'failure',
        reason: 'storage-failed',
      })

      expect(harness.server.requests).toEqual([])
      expect(harness.hub.storedConfig).toEqual(initialConfig)
    },
  )

  it.each(['local', 'remote'] as const)(
    'reports storage failure when conflict %s choice cannot read the latest snapshot',
    async (choice) => {
      const local = portableWithDock('local-a', 'Local A', 'https://a.example/')
      const remote = portableWithDock('remote-b', 'Remote B', 'https://b.example/')
      const harness = createHarness({
        config: connectedConfig({
          dirty: true,
          local,
        }),
        remote,
        remoteEtag: '"etag-2"',
      })
      const detected = await harness.coordinator.syncNow()
      if (detected.status !== 'conflict') {
        throw new Error('Expected an initial conflict')
      }
      const requestCount = harness.server.requests.length
      harness.hub.setFailRead(true)

      await expect(
        choice === 'local'
          ? harness.coordinator.resolveConflictWithLocal(detected.conflict)
          : harness.coordinator.resolveConflictWithRemote(detected.conflict),
      ).resolves.toMatchObject({
        status: 'failure',
        reason: 'storage-failed',
      })

      expect(harness.server.requests).toHaveLength(requestCount)
      expect(harness.hub.storedConfig).toMatchObject({
        sync: {
          baseline: {
            dirty: true,
          },
        },
      })
    },
  )

  it('reports storage failure when constructing a conflict snapshot cannot read local state after GET', async () => {
    const local = portableWithDock('local-a', 'Local A', 'https://a.example/')
    const remote = portableWithDock('remote-b', 'Remote B', 'https://b.example/')
    const hub = createLocalConfigHub({
      initialConfig: connectedConfig({
        dirty: true,
        local,
      }),
    })
    const harness = createHarness({
      hub,
      remote,
      remoteEtag: '"etag-2"',
      wrapFetch: baseFetch => async (input, init) => {
        const response = await baseFetch(input, init)
        hub.setFailRead(true)
        return response
      },
    })

    await expect(harness.coordinator.syncNow()).resolves.toMatchObject({
      status: 'failure',
      reason: 'storage-failed',
    })

    expect(harness.server.requests.map(request => request.method)).toEqual(['GET'])
    expect(harness.hub.storedConfig).toMatchObject({
      sync: {
        baseline: {
          dirty: true,
        },
      },
    })
  })
})

interface HarnessOptions {
  config?: LocalConfig
  hasPermission?: boolean
  hub?: ReturnType<typeof createLocalConfigHub>
  now?: Date
  remote?: PortableConfig | null
  remoteContent?: string
  remoteEtag?: string
  wrapFetch?: (baseFetch: WebDavFetch) => WebDavFetch
}

function createHarness(options: HarnessOptions = {}) {
  const now = options.now ?? CHECKED_AT
  const remote = options.remote === undefined
    ? EMPTY_PORTABLE
    : options.remote
  const initialConfig = options.config ?? connectedConfig()
  const hub = options.hub ?? createLocalConfigHub({
    initialConfig,
  })
  const server = new WebDavContractServer({
    fileUrl: DAV_FILE,
    ...(options.remoteContent !== undefined
      ? { content: options.remoteContent }
      : remote === null
        ? {}
        : {
            content: serializePortableConfig(remote),
          }),
    etag: options.remoteEtag ?? '"etag-1"',
  })
  const client = createWebDavClient({
    fetch: options.wrapFetch
      ? options.wrapFetch(server.fetch)
      : server.fetch,
  })
  return createCoordinatorPage({
    hub,
    server,
    client,
    lock: operation => operation(),
    now,
    hasPermission: options.hasPermission ?? true,
  })
}

function createCoordinatorPage(options: {
  client: ReturnType<typeof createWebDavClient>
  hub: ReturnType<typeof createLocalConfigHub>
  lock: <Result>(operation: () => Promise<Result>) => Promise<Result>
  hasPermission?: boolean
  now: Date
  server: WebDavContractServer
}) {
  const { client, hub, lock, now, server } = options
  const { environment } = createTestEnvironment(hub, 'light', {
    hasWebDavOriginPermission: async () => options.hasPermission ?? true,
    now: () => new Date(now),
    readWebDavConfig: (connection, readOptions) => {
      return client.readConfig(connection, readOptions)
    },
    writeWebDavConfig: request => client.writeConfig(request),
    withWebDavSyncLock: lock,
  })
  const store = createConfigStore(hub, environment)
  const coordinator = createWebDavSyncCoordinator({
    environment,
    store,
  })

  return {
    coordinator,
    environment,
    hub,
    now,
    server,
    store,
  }
}

function createSharedExclusiveLock() {
  let tail = Promise.resolve()

  return async <Result>(operation: () => Promise<Result>): Promise<Result> => {
    const previous = tail
    let release!: () => void
    tail = new Promise<void>((resolve) => {
      release = resolve
    })
    await previous
    try {
      return await operation()
    }
    finally {
      release()
    }
  }
}

function connectedConfig(options: {
  checkedAt?: string
  dirty?: boolean
  enabled?: boolean
  local?: PortableConfig
} = {}): LocalConfig {
  const local = options.local ?? EMPTY_PORTABLE
  return {
    schemaVersion: 2,
    appearance: {
      theme: 'light',
    },
    search: {
      defaultEngine: local.search.defaultEngine,
      customEngines: local.search.customEngines,
    },
    browser: {
      dockEnabled: false,
    },
    dock: {
      items: local.dock.items,
    },
    sync: {
      connection: {
        directoryUrl: DAV_DIRECTORY,
        username: 'alice',
        password: 'app-password',
        enabled: options.enabled ?? true,
      },
      baseline: {
        etag: '"etag-1"',
        checkedAt: options.checkedAt ?? CHECKED_AT.toISOString(),
        dirty: options.dirty ?? false,
      },
    },
  }
}

function portableWithDock(id: string, name: string, url: string): PortableConfig {
  return createPortableConfig({
    defaultEngine: 'bing',
    customEngines: [],
    dockItems: [
      {
        id,
        name,
        url,
      },
    ],
  })
}

function portableFromStored(stored: unknown): PortableConfig {
  const parsed = parseLocalConfig(stored)
  if (parsed.status !== 'valid') {
    throw new Error('Expected stored local config to be valid')
  }
  return createPortableConfig({
    defaultEngine: parsed.config.search.defaultEngine,
    customEngines: parsed.config.search.customEngines,
    dockItems: parsed.config.dock.items,
  })
}

function createConfigStore(
  hub: ReturnType<typeof createLocalConfigHub>,
  environment: NewTabEnvironment,
): WebDavSyncConfigStore {
  return {
    async readLatest(): Promise<LocalConfigSnapshotResult> {
      return environment.readLocalConfigSnapshot()
    },
    async update(update) {
      const result = await hub.updateLocalConfig((current) => {
        const parsed = parseLocalConfig(current)
        if (parsed.status === 'missing') {
          return {
            status: 'blocked',
            reason: 'invalid',
          }
        }
        if (parsed.status !== 'valid') {
          return {
            status: 'blocked',
            reason: parsed.status,
          }
        }

        const next = update(parsed.config)
        return next
          ? {
              status: 'written',
              config: next,
            }
          : {
              status: 'unchanged',
              config: parsed.config,
            }
      })
      if (result.status === 'written' || result.status === 'unchanged') {
        return result.status
      }
      return result.status === 'blocked'
        ? 'blocked'
        : 'unavailable'
    },
  }
}

function failLocalStorage(
  hub: ReturnType<typeof createLocalConfigHub>,
  failure: 'read' | 'write',
) {
  if (failure === 'read') {
    hub.setFailRead(true)
    return
  }
  hub.setFailWrite(true)
}

async function setSyncEnabled(
  hub: ReturnType<typeof createLocalConfigHub>,
  enabled: boolean,
) {
  await hub.updateLocalConfig((current) => {
    const config = current as LocalConfig
    if (!config.sync) {
      return {
        status: 'unchanged',
        config,
      }
    }
    return {
      status: 'written',
      config: {
        ...config,
        sync: {
          ...config.sync,
          connection: {
            ...config.sync.connection,
            enabled,
          },
        },
      },
    }
  })
}

async function removeSyncConnection(
  hub: ReturnType<typeof createLocalConfigHub>,
) {
  await hub.updateLocalConfig((current) => {
    const config = current as LocalConfig
    if (!config.sync) {
      return {
        status: 'unchanged',
        config,
      }
    }
    const next = { ...config }
    delete next.sync
    return {
      status: 'written',
      config: next,
    }
  })
}

function isNewCredentialRequest(init: RequestInit) {
  return new Headers(init.headers).get('authorization')
    === `Basic ${btoa('bob:new-password')}`
}

function remoteDocumentResponse(
  document: PortableConfig,
  etag: string,
): Response {
  return new Response(serializePortableConfig(document), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      etag,
    },
  })
}

async function switchActiveConnection(
  hub: ReturnType<typeof createLocalConfigHub>,
  password: string,
  baselineEtag = '"etag-1"',
) {
  await hub.updateLocalConfig((current) => {
    const config = current as LocalConfig
    if (!config.sync) {
      return {
        status: 'unchanged',
        config,
      }
    }
    return {
      status: 'written',
      config: {
        ...config,
        sync: {
          connection: {
            ...config.sync.connection,
            username: 'bob',
            password,
          },
          baseline: {
            ...config.sync.baseline,
            etag: baselineEtag,
          },
        },
      },
    }
  })
}
