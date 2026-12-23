import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

const keys: Record<string, string> = {}
vi.mock('../../config.js', async () => {
  const real = await vi.importActual<typeof import('../../config.js')>('../../config.js')
  return {
    ...real,
    config: new Proxy(real.config, { get: (t, p) => (p in keys ? keys[p as string] : (t as any)[p]) }),
  }
})
vi.mock('../../oauth/store.js', async () => ({
  ...await vi.importActual<typeof import('../../oauth/store.js')>('../../oauth/store.js'),
  verifyAccessToken: async (token: string) => (token === 'oauth-token' ? { clientId: 'claude' } : null),
}))
// No database: a tool that reaches for one shows how an unexpected failure is answered.
vi.mock('../../db/client.js', () => ({ getDb: () => { throw new Error('secret connection string') } }))

const { mcpRouter } = await import('../router.js')
const { createSkiffServer } = await import('./server.js')

const post = (path: string, headers: Record<string, string>, method = 'tools/list', params: unknown = {}) =>
  mcpRouter.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
const bearer = (key: string) => ({ authorization: `Bearer ${key}` })

beforeEach(() => {
  Object.assign(keys, { REST_API_KEY: 'rest', MCP_API_KEY: 'mcp', VINYL_LOG_KEY: 'vinyl', SKIFF_MCP_KEY: 'skiff' })
})

describe('the key for /mcp/skiff', () => {
  it('is let in, and lists only the Skiff tools', async () => {
    const res = await post('/mcp/skiff', bearer('skiff'))
    expect(res.status).toBe(200)
    const body = await res.text()
    expect(body).toContain('find_posts')
    expect(body).not.toContain('log_vinyl_play')
  })

  it('refuses no key, a wrong one, every other key and OAuth', async () => {
    expect((await post('/mcp/skiff', {})).status).toBe(401)
    for (const k of ['nope', 'rest', 'mcp', 'vinyl', 'oauth-token']) {
      expect((await post('/mcp/skiff', bearer(k))).status, k).toBe(401)
    }
  })

  it('does not open /mcp', async () => {
    expect((await post('/mcp', bearer('skiff'))).status).toBe(401)
    expect((await post('/mcp', { 'x-api-key': 'skiff' })).status).toBe(401)
  })

  it('closes the endpoint when empty or equal to another key', async () => {
    for (const k of ['', 'rest', 'mcp', 'vinyl']) {
      keys.SKIFF_MCP_KEY = k
      expect((await post('/mcp/skiff', bearer(k || 'x'))).status, k).toBe(503)
    }
  })
})

describe('the Skiff tools', async () => {
  const [a, b] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '1' })
  await Promise.all([createSkiffServer().connect(a), client.connect(b)])
  const { tools } = await client.listTools()
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args })
    return { isError: r.isError, text: (r.content as { text: string }[])[0].text }
  }

  it('are exactly these', () => {
    // A tool that writes must never be added here (ADR 0093).
    expect(tools.map((t) => t.name)).toEqual(['find_posts', 'get_top_posts', 'get_hashtags', 'find_gigs', 'get_gig', 'find_theatre',
      'get_listening', 'get_artist_plays', 'get_records', 'get_music_races',
      'find_train_trips', 'get_train_totals'])
    expect(client.getServerVersion()?.name).toBe('ActivityPub')
  })

  it.each(tools)('$name fits the compact profile', (tool) => {
    expect(tool.annotations?.readOnlyHint).toBe(true)
    expect(tool._meta).toMatchObject({ 'skiff/profile': 'cp/1' })
    expect(tool.description!.length).toBeLessThanOrEqual(100)
    const props = Object.entries(tool.inputSchema.properties ?? {}) as [string, Record<string, unknown>][]
    expect(props.length).toBeLessThanOrEqual(4)
    for (const [name, p] of props) {
      expect(p.description, name).toBeTruthy()
      expect(['string', 'integer'], name).toContain(p.type)
    }
    // Skiff skips a tool whose schema uses any of these.
    expect(JSON.stringify(tool.inputSchema)).not.toMatch(/"(allOf|anyOf|oneOf|not|if|const|patternProperties|\$ref)"/)
  })

  it('answer a time they do not know with what works', async () => {
    const r = await call('find_posts', { when: 'soonish' })
    expect(r.isError).toBe(true)
    expect(r.text).toContain('Use today, this week')
  })

  it('answer an unexpected failure without its details', async () => {
    const r = await call('find_posts', {})
    expect(r.isError).toBe(true)
    expect(r.text).toContain("didn't answer")
    expect(r.text).not.toContain('secret')
  })

  it('explain that only TikTok counts views', async () => {
    expect((await call('get_top_posts', { by: 'views', account: 'mastodon' })).text).toContain('Only TikTok')
  })
})
