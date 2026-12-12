import { describe, it, expect, vi, beforeEach } from 'vitest'

let key = ''
const logged: unknown[] = []

vi.mock('../config.js', async () => {
  const real = await vi.importActual<typeof import('../config.js')>('../config.js')
  return { ...real, config: new Proxy(real.config, { get: (t, p) => (p === 'VINYL_LOG_KEY' ? key : (t as any)[p]) }) }
})

vi.mock('../mcp/tools/vinyl-plays.js', async () => {
  const real = await vi.importActual<typeof import('../mcp/tools/vinyl-plays.js')>('../mcp/tools/vinyl-plays.js')
  return {
    ...real,
    logVinylPlay: async (input: unknown) => { logged.push(input); return { logged: input } },
  }
})

const started: unknown[] = []
vi.mock('../mcp/tools/vinyl-side.js', async () => {
  const real = await vi.importActual<typeof import('../mcp/tools/vinyl-side.js')>('../mcp/tools/vinyl-side.js')
  return {
    ...real,
    startVinylSide: async (input: unknown) => { started.push(input); return { status: 'queued' } },
    stopVinylSide: async (input: unknown) => { started.push({ stop: input }); return { status: 'stopped' } },
  }
})

const { vinylLogRouter } = await import('./vinyl-log.js')

const body = { artist: 'Janove', album: 'Spindelvevriff', started_at: '2026-12-01T15:31:58Z' }
const post = (headers: Record<string, string>, payload: unknown = body) =>
  vinylLogRouter.request('/plays', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(payload),
  })

describe('POST /vinyl/plays', () => {
  beforeEach(() => { key = 'secret-write-key'; logged.length = 0 })

  it('stays closed when no key is configured', async () => {
    key = ''
    const res = await post({ authorization: 'Bearer anything' })
    expect(res.status).toBe(503)
    expect(logged).toHaveLength(0)
  })

  it('refuses a missing or wrong key', async () => {
    expect((await post({})).status).toBe(401)
    expect((await post({ authorization: 'Bearer nope' })).status).toBe(401)
    expect(logged).toHaveLength(0)
  })

  it('logs a play with the key, as an nfc play unless told otherwise', async () => {
    const res = await post({ 'x-api-key': 'secret-write-key' })
    expect(res.status).toBe(200)
    expect(logged).toHaveLength(1)
    expect((logged[0] as { source: string }).source).toBe('nfc')

    await post({ authorization: 'Bearer secret-write-key' }, { ...body, source: 'manual' })
    expect((logged[1] as { source: string }).source).toBe('manual')
  })

  it('answers 400 for a body the tool would refuse', async () => {
    const res = await post({ authorization: 'Bearer secret-write-key' }, { artist: 'Janove' })
    expect(res.status).toBe(400)
    expect(logged).toHaveLength(0)
  })
})

describe('POST /vinyl/sides', () => {
  const side = (headers: Record<string, string>, payload: unknown) =>
    vinylLogRouter.request('/sides', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(payload),
    })
  beforeEach(() => { key = 'secret-write-key'; started.length = 0 })

  it('takes the same key as /plays', async () => {
    key = ''
    expect((await side({ authorization: 'Bearer x' }, { side: 'A' })).status).toBe(503)
    key = 'secret-write-key'
    expect((await side({ authorization: 'Bearer nope' }, { side: 'A' })).status).toBe(401)
    expect(started).toHaveLength(0)
  })

  it('starts a side as a phone play unless told otherwise', async () => {
    const res = await side({ authorization: 'Bearer secret-write-key' }, { tekaren_record_copy_id: 5, side: 'b' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'queued' })
    expect(started[0]).toMatchObject({ tekaren_record_copy_id: 5, side: 'B', source: 'phone' })
  })

  it('refuses a bad side before doing anything', async () => {
    const res = await side({ authorization: 'Bearer secret-write-key' }, { side: 'Z1' })
    expect(res.status).toBe(400)
    expect(started).toHaveLength(0)
  })
})

describe('POST /vinyl/sides/stop', () => {
  beforeEach(() => { key = 'secret-write-key'; started.length = 0 })
  const stop = (headers: Record<string, string>, payload: unknown) =>
    vinylLogRouter.request('/sides/stop', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(payload),
    })

  it('stops with the key', async () => {
    expect((await stop({}, {})).status).toBe(401)
    const res = await stop({ authorization: 'Bearer secret-write-key' }, { minutes_ago: 2 })
    expect(await res.json()).toEqual({ status: 'stopped' })
    expect(started).toEqual([{ stop: { minutes_ago: 2 } }])
  })

  it('refuses a finished side given a start time', async () => {
    const res = await vinylLogRouter.request('/sides', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer secret-write-key' },
      body: JSON.stringify({ side: 'A', finished: true, minutes_ago: 3 }),
    })
    expect(res.status).toBe(400)
  })
})
