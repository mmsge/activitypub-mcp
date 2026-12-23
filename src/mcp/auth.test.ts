import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'

const keys: Record<string, string> = {}

vi.mock('../config.js', async () => {
  const real = await vi.importActual<typeof import('../config.js')>('../config.js')
  return {
    ...real,
    config: new Proxy(real.config, { get: (t, p) => (p in keys ? keys[p as string] : (t as any)[p]) }),
  }
})

vi.mock('../oauth/store.js', () => ({
  verifyAccessToken: async (token: string) => (token === 'oauth-token' ? { clientId: 'claude' } : null),
}))

const { requireMcpAuth } = await import('./auth.js')

const app = new Hono()
app.use('/mcp', requireMcpAuth)
app.all('/mcp', (c) => c.text('in'))
const status = async (headers: Record<string, string> = {}) =>
  (await app.request('/mcp', { method: 'POST', headers })).status

describe('requireMcpAuth', () => {
  beforeEach(() => {
    keys.REST_API_KEY = 'rest-key'
    keys.MCP_API_KEY = 'mcp-key'
  })

  it('refuses REST_API_KEY, which other sites hold, in either header', async () => {
    expect(await status({ authorization: 'Bearer rest-key' })).toBe(401)
    expect(await status({ 'x-api-key': 'rest-key' })).toBe(401)
  })

  it('refuses REST_API_KEY when no MCP key is set', async () => {
    keys.MCP_API_KEY = ''
    expect(await status({ authorization: 'Bearer rest-key' })).toBe(401)
  })

  it('ignores an MCP key equal to the REST key', async () => {
    keys.MCP_API_KEY = 'rest-key'
    expect(await status({ authorization: 'Bearer rest-key' })).toBe(401)
    expect(await status({ 'x-api-key': 'rest-key' })).toBe(401)
  })

  it('accepts MCP_API_KEY in either header', async () => {
    expect(await status({ authorization: 'Bearer mcp-key' })).toBe(200)
    expect(await status({ 'x-api-key': 'mcp-key' })).toBe(200)
  })

  it('accepts MCP_API_KEY when the REST API is off', async () => {
    keys.REST_API_KEY = ''
    expect(await status({ authorization: 'Bearer mcp-key' })).toBe(200)
  })

  it('accepts an OAuth token with no static key set', async () => {
    keys.MCP_API_KEY = ''
    expect(await status({ authorization: 'Bearer oauth-token' })).toBe(200)
  })

  it('refuses a missing, empty or wrong key, and points at OAuth', async () => {
    keys.MCP_API_KEY = ''
    expect(await status()).toBe(401)
    expect(await status({ 'x-api-key': '' })).toBe(401)
    const res = await app.request('/mcp', { method: 'POST', headers: { authorization: 'Bearer nope' } })
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toContain('resource_metadata=')
  })
})
