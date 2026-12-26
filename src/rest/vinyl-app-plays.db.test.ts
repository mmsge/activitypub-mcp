import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq, inArray } from 'drizzle-orm'

/**
 * The history, correcting it, and a late scrobble's way into the archive, against a real
 * Postgres (ADR 0097). Tekaren and Last.fm are fakes. See mcp/skiff/posts.db.test.ts for how
 * to run it.
 */
const url = process.env.SKIFF_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

const keys: Record<string, string> = {
  VINYL_APP_KEY: 'app', TEKAREN_READ_KEY: 'les', LASTFM_USERNAME: 'kari',
  LASTFM_API_KEY: 'k', LASTFM_SHARED_SECRET: 's', LASTFM_SESSION_KEY: 'n',
}
vi.mock('../config.js', async () => {
  const real = await vi.importActual<typeof import('../config.js')>('../config.js')
  return { ...real, config: new Proxy(real.config, { get: (t, p) => (p in keys ? keys[p as string] : (t as any)[p]) }) }
})
vi.mock('../lib/msge-webhook.js', () => ({ notifyMsgeDebounced: () => {} }))

describe.skipIf(!url)('the plays in the app', async () => {
  const { getDb, closeDb } = await import('../db/client.js')
  const { convergenceState, scrobbles, vinylPlays, vinylSideQueue } = await import('../db/schema.js')
  const { vinylAppRouter } = await import('./vinyl-app.js')
  const { resetOwnedRecordsCache } = await import('../lib/tekaren.js')
  const { runVinylSideQueue } = await import('../jobs/vinyl-side-queue.js')
  const { syncScrobbles } = await import('../jobs/sync-scrobbles.js')
  const { lockVinylTables } = await import('../db/test-lock.js')
  const db = getDb()
  let release: () => Promise<void>
  beforeAll(async () => { release = await lockVinylTables(url!) }, 60_000)
  const ARTIST = 'Historie-testen'
  const tracks = ['A1', 'A2', 'B1', 'B2'].map((number, i) => ({ position: i + 1, number, title: `Spor ${number}`, length_s: 300 }))
  const shelf = [{ record_copy_id: 7001, title: 'Gløymd', artist: ARTIST, album_title: 'Gløymd', cover_url: 'https://example.org/c.jpg', format: 'lp', tracks }]

  /** What Last.fm holds, as unix seconds, and what it was asked for. */
  const atLastfm: { uts: number; name: string }[] = []
  const asked: URLSearchParams[] = []
  vi.stubGlobal('fetch', async (u: string | URL) => {
    const q = new URL(u)
    if (q.pathname === '/api/records/owned') return Response.json({ records: shelf })
    asked.push(q.searchParams)
    const from = Number(q.searchParams.get('from') ?? 0)
    const to = Number(q.searchParams.get('to') ?? Infinity)
    return Response.json({ recenttracks: {
      track: atLastfm.filter((s) => s.uts >= from && s.uts <= to)
        .map((s) => ({ name: s.name, artist: { '#text': ARTIST }, album: { '#text': 'Gløymd' }, date: { uts: String(s.uts) }, url: 'https://example.org/t' })),
      '@attr': { totalPages: '1' },
    } })
  })

  const ask = async (path: string, body?: unknown): Promise<any> => {
    const res = await vinylAppRouter.request(path, {
      method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer app' }, ...(body ? { body: JSON.stringify(body) } : {}),
    })
    expect(res.status, path).toBe(200)
    return res.json()
  }
  const mine = async () => (await ask('/plays')).plays.filter((p: any) => p.artist === ARTIST)
  const wipe = async () => {
    await db.delete(vinylPlays).where(inArray(vinylPlays.artistName, [ARTIST]))
    await db.delete(scrobbles).where(eq(scrobbles.artistName, ARTIST))
    await db.delete(convergenceState)
  }
  const yesterday = new Date(Math.floor(Date.now() / 60_000) * 60_000 - 26 * 60 * 60_000)
  const past = { tekaren_record_copy_id: 7001, started_at: yesterday.toISOString() }
  const send = () => runVinylSideQueue({
    scrobble: async (list) => {
      atLastfm.push(...list.map((t) => ({ uts: Math.floor(t.startedAt.getTime() / 1000), name: t.track })))
      return { ok: true, outcomes: list.map(() => ({ accepted: true, ignoredCode: null, ignoredMessage: null })) } as any
    },
    nowPlaying: async () => ({ ok: true }) as any,
  })

  beforeEach(async () => { await wipe(); resetOwnedRecordsCache(); atLastfm.length = 0; asked.length = 0 })
  afterAll(async () => { await wipe(); await release(); await closeDb(); vi.unstubAllGlobals() })

  it('logs a forgotten record once, however often it is sent, and refuses one over it', async () => {
    const answer = await ask('/plays', past)
    expect(answer).toMatchObject({ status: 'logged', sides: ['A', 'B'], to_lastfm: true })
    expect((await ask('/plays', past)).play_ids).toEqual(answer.play_ids)
    expect(await mine()).toEqual([
      expect.objectContaining({ play_id: answer.play_ids[1], side: 'B', record_copy_id: 7001, title: 'Gløymd', started_at: new Date(yesterday.getTime() + 12 * 60_000).toISOString(), lastfm_tracks: 0 }),
      expect.objectContaining({ play_id: answer.play_ids[0], side: 'A', started_at: yesterday.toISOString() }),
    ])
    const later = { ...past, started_at: new Date(yesterday.getTime() + 5 * 60_000).toISOString(), sides: ['A'] }
    expect(await ask('/plays', later)).toMatchObject({ status: 'overlaps', other: { side: 'A' } })
    expect(await mine()).toHaveLength(2)
  })

  it('deletes a play and says what Last.fm still has, and where', async () => {
    const { play_ids: [a] } = await ask('/plays', { ...past, sides: ['A'] })
    await send()
    expect((await mine())[0].lastfm_tracks).toBe(2)
    const gone = await ask('/plays/delete', { play_id: a })
    expect(gone).toMatchObject({ status: 'deleted', side: 'A', lastfm_tracks: 2 })
    expect(gone.lastfm_url).toMatch(/^https:\/\/www\.last\.fm\/user\/kari\/library\?from=\d{4}-\d\d-\d\d&to=/)
    expect(await mine()).toEqual([])
    expect(await db.select().from(vinylSideQueue).where(eq(vinylSideQueue.playId, a))).toEqual([])
    expect(await ask('/plays/delete', { play_id: a })).toEqual({ status: 'play_not_found' })
  })

  it('undoes one that has just begun, so the side it cut goes on', async () => {
    const start = (side: string, ago: number) => ask('/sides', { tekaren_record_copy_id: 7001, side, started_at: new Date(Date.now() - ago * 60_000).toISOString() })
    await start('A', 3)
    const { play_id } = await start('B', 0)
    expect(await ask('/plays/delete', { play_id })).toMatchObject({ status: 'deleted', lastfm_tracks: 0, lastfm_url: null, restored: { side: 'A', tracks: 2 } })
  })

  it('keeps an old play out of Last.fm', async () => {
    const old = new Date(Date.now() - 30 * 86_400_000).toISOString()
    const answer = await ask('/plays', { ...past, started_at: old, sides: ['A'] })
    expect(answer).toMatchObject({ status: 'logged', to_lastfm: false })
    expect(await db.select().from(vinylSideQueue).where(eq(vinylSideQueue.playId, answer.play_ids[0]))).toEqual([])
    const [row] = await db.select().from(vinylPlays).where(eq(vinylPlays.id, answer.play_ids[0]))
    expect(row.endedAt!.getTime() - row.startedAt.getTime()).toBe(300_000)
  })

  it('brings late scrobbles into the archive once, and has the convergence watcher start over', async () => {
    // The archive is already past the forgotten record.
    atLastfm.push({ uts: Math.floor(Date.now() / 1000), name: 'Nyare' })
    await syncScrobbles()
    await db.insert(convergenceState).values({ scrobbles: 1, km: 1, watermarkAt: new Date() })
    await ask('/plays', past)
    await send()
    await syncScrobbles()
    const late = asked.at(-1)!
    expect([late.get('from'), late.get('to')]).toEqual([yesterday.getTime() / 1000, yesterday.getTime() / 1000 + 17 * 60 + 1].map(String))
    expect(await db.select().from(scrobbles).where(eq(scrobbles.artistName, ARTIST))).toHaveLength(5)
    expect((await db.select().from(convergenceState))[0].watermarkAt).toBeNull()
    expect((await mine()).map((p: any) => p.lastfm_tracks)).toEqual([2, 2])
    const before = asked.length
    await syncScrobbles()
    expect(asked.length).toBe(before + 1)
  })
})
