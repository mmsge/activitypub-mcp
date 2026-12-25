import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq, inArray } from 'drizzle-orm'

/**
 * A record that is not on the shelf, from the scan to the shelf, against a real Postgres (ADR
 * 0095). Tekaren is a fake. See mcp/skiff/posts.db.test.ts for how to run it.
 */
const url = process.env.SKIFF_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const keys: Record<string, string> = {
  VINYL_APP_KEY: 'app', TEKAREN_READ_KEY: 'les', TEKAREN_PHONE_KEY: 'tlf',
  LASTFM_API_KEY: 'k', LASTFM_SHARED_SECRET: 's', LASTFM_SESSION_KEY: 'n',
}
vi.mock('../config.js', async () => {
  const real = await vi.importActual<typeof import('../config.js')>('../config.js')
  return { ...real, config: new Proxy(real.config, { get: (t, p) => (p in keys ? keys[p as string] : (t as any)[p]) }) }
})
vi.mock('../lib/msge-webhook.js', () => ({ notifyMsgeDebounced: () => {} }))

describe.skipIf(!url)('a record that is not on the shelf', async () => {
  const { getDb, closeDb } = await import('../db/client.js')
  const { vinylLooseRecords, vinylPlays } = await import('../db/schema.js')
  const { vinylAppRouter } = await import('./vinyl-app.js')
  const { getVinylPlays, getVinylPlaysSchema } = await import('../mcp/tools/vinyl-plays.js')
  const { startVinylSide } = await import('../mcp/tools/vinyl-side.js')
  const { resetOwnedRecordsCache } = await import('../lib/tekaren.js')
  const { lockVinylTables } = await import('../db/test-lock.js')
  const db = getDb()
  let release: () => Promise<void>
  beforeAll(async () => { release = await lockVinylTables(url!) }, 60_000)
  const ARTIST = 'Lause-testen'
  const tracks = ['Ein', 'To', 'Tre', 'Fire'].map((title, i) => ({ position: i + 1, number: String(i + 1), title, length_s: 200 }))
  const found = {
    record: { title: 'Lånt', artist: ARTIST, year: 1971, cover_url: 'https://example.org/c.jpg', format: 'lp', tracks },
    add: { release_group_id: '0be282e1-b9d9-49f0-8fd1-2911171bbca5', barcode: '881061549406' },
  }
  const split = { A: [1, 2], B: [3, 4] }

  let shelf: object[] = []
  const toTekaren: [string, unknown][] = []
  vi.stubGlobal('fetch', async (u: string, init: RequestInit) => {
    const path = new URL(u).pathname.replace('/api/records', '')
    if (path === '/owned') return Response.json({ records: shelf })
    toTekaren.push([path, JSON.parse(init.body as string)])
    if (path === '') {
      shelf = [{ record_copy_id: 9001, title: 'Lånt', artist: ARTIST, album_title: 'Lånt', format: 'lp', barcode: '0881061549406', tracks }]
      return Response.json({ status: 'added', record_copy_id: 9001 })
    }
    return Response.json({ status: path === '/lookup' ? 'not_found' : 'saved' })
  })

  const ask = async (path: string, body?: unknown): Promise<any> => {
    const res = await vinylAppRouter.request(path, {
      method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer app' }, ...(body ? { body: JSON.stringify(body) } : {}),
    })
    expect(res.status, path).toBe(200)
    return res.json()
  }
  const wipe = async () => {
    await db.delete(vinylPlays).where(inArray(vinylPlays.artistName, [ARTIST]))
    await db.delete(vinylLooseRecords).where(eq(vinylLooseRecords.artist, ARTIST))
  }

  beforeEach(async () => {
    await wipe(); shelf = [{ record_copy_id: 1, title: 'Anna', artist: 'Anna', album_title: null, format: 'lp', tracks: [] }]
    resetOwnedRecordsCache(); toTekaren.length = 0
  })
  afterAll(async () => { await wipe(); await release(); await closeDb(); vi.unstubAllGlobals() })

  it('is remembered once, found again by its barcode, and stays off the shelf', async () => {
    const kept = await ask('/loose', found)
    expect(kept.record_copy_id).toBeLessThan(0)
    expect(await ask('/loose', { ...found, add: { ...found.add, barcode: '0881061549406' } })).toEqual(kept)
    const read = await ask('/shelf')
    expect(read.records.map((r: any) => r.title)).toEqual(['Anna'])
    expect(read.loose).toMatchObject([{ record_copy_id: kept.record_copy_id, title: 'Lånt', barcode: '00881061549406', sides: null, plays: 0 }])
  })

  it('moves a barcode to the record the owner says it is', async () => {
    const first = await ask('/loose', found)
    const second = await ask('/loose', { ...found, record: { ...found.record, title: 'Rett' } })
    expect(second.record_copy_id).not.toBe(first.record_copy_id)
    const { loose } = await ask('/shelf')
    expect(Object.fromEntries(loose.map((r: any) => [r.title, r.barcode]))).toEqual({ Lånt: null, Rett: '00881061549406' })
  })

  it('asks for the split once, then plays, shows, and flips by "side B" with no name', async () => {
    const { record_copy_id: id } = await ask('/loose', found)
    const asked = await ask('/sides', { side: 'A', tekaren_record_copy_id: id })
    expect(asked).toMatchObject({ status: 'needs_split', proposal: split })
    expect(await ask('/sides', { side: 'A', tekaren_record_copy_id: id, split, track_positions: split.A })).toMatchObject({ status: 'queued' })
    expect(toTekaren, 'nothing to save on the shelf').toEqual([])

    const { now } = await ask('/now')
    expect(now).toMatchObject({ record_copy_id: id, title: 'Lånt', side: 'A', next_side: 'B', cover_url: 'https://example.org/c.jpg' })
    expect((await ask('/shelf')).loose).toMatchObject([{ plays: 1, last_side: 'A', next_side: 'B', sides: [{ side: 'A' }, { side: 'B' }] }])
    const { plays } = await getVinylPlays(getVinylPlaysSchema.parse({ artist: ARTIST }))
    expect(plays).toMatchObject([{ tekaren_record_copy_id: null, not_owned: { title: 'Lånt', cover_url: 'https://example.org/c.jpg' } }])

    expect(await startVinylSide({ side: 'B', source: 'chat', preview: true })).toMatchObject({ status: 'preview', record: { tekaren_record_copy_id: id } })
  })

  it('is added with its split, and what was played becomes plays of the copy', async () => {
    const { record_copy_id: id } = await ask('/loose', found)
    await ask('/sides', { side: 'A', tekaren_record_copy_id: id, split, track_positions: split.A })
    expect(await ask('/records', { record_copy_id: id })).toEqual({ status: 'added', record_copy_id: 9001 })
    expect(toTekaren).toEqual([['', found.add], ['/9001/sides', { sides: split }]])

    const read = await ask('/shelf')
    expect(read.loose).toEqual([])
    expect(read.records).toMatchObject([{ record_copy_id: 9001, plays: 1, last_side: 'A' }])
    expect((await ask('/now')).now.record_copy_id).toBe(9001)
    const { plays } = await getVinylPlays(getVinylPlaysSchema.parse({ artist: ARTIST }))
    expect(plays).toMatchObject([{ tekaren_record_copy_id: 9001, not_owned: null }])
    // A phone that still holds the old id starts the copy on the shelf, and it is a double tap.
    expect(await ask('/sides', { side: 'A', tekaren_record_copy_id: id, track_positions: split.A })).toMatchObject({ status: 'already_started' })
  })

  it('is linked by barcode when it is added from a new lookup', async () => {
    const { record_copy_id: id } = await ask('/loose', found)
    await ask('/sides', { side: 'A', tekaren_record_copy_id: id, split, track_positions: split.A })
    await ask('/records', { add: found.add })
    expect((await ask('/shelf')).loose).toEqual([])
    expect((await ask('/shelf')).records[0].plays).toBe(1)
  })
})
