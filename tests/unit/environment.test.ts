import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createBrowserEnvironment } from '@/entrypoints/newtab/environment'

const { permissionsRequest } = vi.hoisted(() => ({
  permissionsRequest: vi.fn(),
}))

vi.mock('wxt/browser', () => ({
  browser: {
    permissions: {
      request: permissionsRequest,
    },
  },
}))

describe('browser environment Dock permissions', () => {
  beforeEach(() => {
    permissionsRequest.mockReset()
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
})
