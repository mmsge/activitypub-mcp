import { beforeEach, describe, expect, it, vi } from 'vitest'

const keys: Record<string, string> = {}
vi.mock('../config.js', async () => {
  const real = await vi.importActual<typeof import('../config.js')>('../config.js')
  return { ...real, config: new Proxy(real.config, { get: (t, p) => (p in keys ? keys[p as string] : (t as any)[p]) }) }
})
vi.mock('../lib/tekaren.js', () => ({ fetchOwnedRecords: async () => ({ records: [], error: 'nede' }), resetOwnedRecordsCache: () => forget(), tekarenPhone: async (p: string, b?: unknown) => ({ status: 'found', path: p, body: b }) }))
vi.mock('../mcp/tools/vinyl-shelf.js', async () => ({
  ...await vi.importActual<object>('../mcp/tools/vinyl-shelf.js'), allPlays: async () => [],
}))
vi.mock('../lib/vinyl-loose.js', async () => ({
  ...await vi.importActual<object>('../lib/vinyl-loose.js'), looseRecords: async () => [],
}))
vi.mock('../lib/vinyl-stylus.js', async () => ({
  ...await vi.importActual<object>('../lib/vinyl-stylus.js'), currentStylus: async () => ({ seconds: 60 }),
}))
const undo = vi.fn()
const forget = vi.fn()
const resume = vi.fn()
vi.mock('../lib/vinyl-side-store.js', async () => ({
  ...await vi.importActual<object>('../lib/vinyl-side-store.js'), latestSide: async () => null, undoSide: (id: string) => undo(id),
  resumeSide: (id: string) => resume(id),
}))
const calls: unknown[] = []
vi.mock('../mcp/tools/vinyl-side.js', async () => ({
  ...await vi.importActual<object>('../mcp/tools/vinyl-side.js'),
  startVinylSide: async (i: unknown) => { calls.push(i); return { status: 'queued' } },
  stopVinylSide: async (i: unknown) => { calls.push(i); return { status: 'stopped' } },
}))
const notify = vi.fn()
vi.mock('../lib/msge-webhook.js', () => ({ notifyMsgeDebounced: (t: string) => notify(t) }))

const { vinylAppRouter } = await import('./vinyl-app.js')
const ask = (method: string, path: string, key: string | null = 'app', body?: unknown) => vinylAppRouter.request(path, {
  method, headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})
const ID = '0be282e1-b9d9-49f0-8fd1-2911171bbca5'
const routes = [['GET', '/shelf'], ['GET', '/now'], ['POST', '/sides'], ['POST', '/sides/stop'], ['POST', '/sides/undo'], ['POST', '/sides/resume'],
  ['POST', '/lookup'], ['POST', '/loose'], ['POST', '/records'], ['POST', '/records/barcode'], ['GET', '/wishes'], ['POST', '/wishes'],
  ['GET', '/plays'], ['POST', '/plays'], ['POST', '/plays/delete'],
  ['POST', '/stylus'], ['POST', '/stylus/delete']] as const

beforeEach(() => {
  Object.assign(keys, { REST_API_KEY: 'rest', MCP_API_KEY: 'mcp', SKIFF_MCP_KEY: 'skiff', VINYL_LOG_KEY: 'vinyl', VINYL_APP_KEY: 'app' })
  calls.length = 0
  undo.mockReset(); resume.mockReset(); notify.mockReset(); forget.mockReset()
})

describe('the key for /vinyl/app', () => {
  it('is the only one let in, on every route', async () => {
    for (const [m, p] of routes) {
      for (const k of [null, 'nope', 'rest', 'mcp', 'skiff', 'vinyl']) expect((await ask(m, p, k)).status, `${p} ${k}`).toBe(401)
    }
    expect(calls).toEqual([])
  })

  it('closes every route when empty or equal to another key', async () => {
    for (const k of ['', 'rest', 'mcp', 'skiff', 'vinyl']) {
      keys.VINYL_APP_KEY = k
      for (const [m, p] of routes) expect((await ask(m, p, k || 'x')).status, `${p} ${k}`).toBe(503)
    }
  })
})

describe('the routes', () => {
  it('says the shelf could not be read rather than showing an empty one', async () => {
    expect(await (await ask('GET', '/shelf')).json()).toEqual({ tekaren_error: 'nede', records: [], loose: [], stylus: { seconds: 60 } })
  })

  it('answers what is on with the server clock', async () => {
    const body = await (await ask('GET', '/now')).json() as { now: unknown; server_time: string }
    expect(body.now).toBeNull()
    expect(Date.parse(body.server_time)).not.toBeNaN()
  })

  it('starts as the phone, whatever the body says, and stops', async () => {
    expect((await ask('POST', '/sides', 'app', { side: 'b', tekaren_record_copy_id: 3, source: 'chat' })).status).toBe(200)
    expect(calls[0]).toMatchObject({ side: 'B', tekaren_record_copy_id: 3, source: 'phone' })
    expect(await (await ask('POST', '/sides/stop', 'app', {})).json()).toEqual({ status: 'stopped' })
    expect((await ask('POST', '/sides', 'app', { side: 'nei' })).status).toBe(400)
    expect((await ask('POST', '/sides', 'app', [])).status).toBe(400)
  })

  it('wakes msge.no only when an undo changed something', async () => {
    undo.mockResolvedValueOnce({ status: 'too_late' }).mockResolvedValueOnce({ status: 'undone' })
    await ask('POST', '/sides/undo', 'app', { play_id: ID })
    expect(notify).not.toHaveBeenCalled()
    await ask('POST', '/sides/undo', 'app', { play_id: ID })
    expect(notify).toHaveBeenCalledWith('plate')
    expect((await ask('POST', '/sides/undo', 'app', { play_id: '1' })).status).toBe(400)
  })

  it('takes back a stop, and wakes msge.no only when that changed something', async () => {
    resume.mockResolvedValueOnce({ status: 'resume_too_late' }).mockResolvedValueOnce({ status: 'resumed', side: 'A' })
    expect(await (await ask('POST', '/sides/resume', 'app', { play_id: ID })).json()).toEqual({ status: 'resume_too_late' })
    expect(notify).not.toHaveBeenCalled()
    expect(await (await ask('POST', '/sides/resume', 'app', { play_id: ID })).json()).toEqual({ status: 'resumed', side: 'A' })
    expect(resume).toHaveBeenLastCalledWith(ID)
    expect(notify).toHaveBeenCalledWith('plate')
    expect((await ask('POST', '/sides/resume', 'app', {})).status).toBe(400)
  })

  it('passes a lookup on, and refuses one that names nothing', async () => {
    expect(await (await ask('POST', '/lookup', 'app', { barcode: '0881061549406', price: 1 })).json())
      .toEqual({ status: 'found', path: 'lookup', body: { barcode: '0881061549406' } })
    for (const body of [{}, { artist: 'Joni Mitchell' }, { release_id: 'x' }]) {
      expect((await ask('POST', '/lookup', 'app', body)).status, JSON.stringify(body)).toBe(400)
    }
    expect((await ask('POST', '/records', 'app', { record_copy_id: 3 })).status).toBe(400)
  })

  it('passes a barcode on, and reads the shelf anew after it', async () => {
    const body = { barcode: '0881061549406', replaces: '7090054830039' }
    expect(await (await ask('POST', '/records/barcode', 'app', { record_copy_id: 3, ...body, title: 'X' })).json())
      .toEqual({ status: 'found', path: '3/barcode', body })
    expect(forget).toHaveBeenCalledTimes(1)
    // A record off the shelf has a negative id and is remembered by its own barcode.
    for (const bad of [{ record_copy_id: -3, barcode: '0881061549406' }, { record_copy_id: 3 }, { record_copy_id: 3, barcode: '1' }]) {
      expect((await ask('POST', '/records/barcode', 'app', bad)).status, JSON.stringify(bad)).toBe(400)
    }
    expect(forget).toHaveBeenCalledTimes(1)
  })

  it('reads the wishes, and passes a new one on with the format wanted', async () => {
    expect(await (await ask('GET', '/wishes')).json()).toEqual({ status: 'found', path: 'wishes' })
    const add = { release_group_id: ID, barcode: '0881061549406' }
    expect(await (await ask('POST', '/wishes', 'app', { add, wanted_format: 'lp' })).json())
      .toEqual({ status: 'found', path: 'wishes', body: { ...add, wanted_format: 'lp' } })
    expect(await (await ask('POST', '/wishes', 'app', { add })).json()).toEqual({ status: 'found', path: 'wishes', body: add })
    for (const bad of [{}, { add, wanted_format: 'cd' }]) {
      expect((await ask('POST', '/wishes', 'app', bad)).status, JSON.stringify(bad)).toBe(400)
    }
    // The shelf is not changed by a wish.
    expect(forget).not.toHaveBeenCalled()
  })
})
