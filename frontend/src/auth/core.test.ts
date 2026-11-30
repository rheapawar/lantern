import { afterEach, describe, expect, it, vi } from 'vitest'

// AUTH_MODE is read once at import, so each test loads a fresh copy of the module in oidc mode.
async function oidcCore() {
  vi.resetModules()
  vi.stubEnv('VITE_AUTH_MODE', 'oidc')
  return import('./core')
}

afterEach(() => vi.unstubAllEnvs())

describe('getToken in oidc mode', () => {
  it('returns the token from the source the Auth0 bridge set', async () => {
    const core = await oidcCore()
    core.setTokenSource(async () => 'tok-123')
    await expect(core.getToken()).resolves.toBe('tok-123')
  })

  it('no source yet (signed out): no token, straight away', async () => {
    const core = await oidcCore()
    await expect(core.getToken()).resolves.toBeNull()
  })

  it('a provider error becomes no token, and is logged without the token', async () => {
    const core = await oidcCore()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    core.setTokenSource(async () => { throw new Error('Missing Refresh Token') })
    await expect(core.getToken()).resolves.toBeNull()
    expect(warn.mock.calls[0].join(' ')).toContain('Missing Refresh Token')
    warn.mockRestore()
  })
})
