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
})
