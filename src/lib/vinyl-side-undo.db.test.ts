import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq, inArray } from 'drizzle-orm'

/** Undo against a real Postgres (ADR 0094). See mcp/skiff/posts.db.test.ts for how to run it. */
const url = process.env.SKIFF_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

describe.skipIf(!url)('undoSide and resumeSide in Postgres', async () => {
  const { getDb, closeDb } = await import('../db/client.js')
  const { vinylPlays, vinylSideQueue } = await import('../db/schema.js')
  const { activeSide, applyCut, dbVinylSideStore, queueSide, resumeSide, undoSide } = await import('./vinyl-side-store.js')
  const { cutPlan } = await import('./vinyl-side.js')
  const { lockVinylTables } = await import('../db/test-lock.js')
  const db = getDb()
  let release: () => Promise<void>
  beforeAll(async () => { release = await lockVinylTables(url!) }, 60_000)
  const ARTIST = 'Undo-testen'
  // Far ahead of the other suites' rows, which share the database.
  const T0 = Date.parse('2031-01-01T12:00:00Z')
  const at = (min: number) => new Date(T0 + min * 60_000)

  const start = async (album: string, side: string, min: number) => {
    const [p] = await db.insert(vinylPlays).values({ artistName: ARTIST, albumName: album, startedAt: at(min), source: 'phone', side }).returning()
    await queueSide(p.id, [0, 1, 2].map((i) => ({
      position: i + 1, trackNumber: null, artistName: ARTIST, trackName: `${side}${i + 1}`, albumName: album,
      startedAt: at(min + i * 4), durationS: 240, lengthSource: 'tekaren' as const,
    })))
    return p.id
  }
  const cut = async (playId: string, min: number) => applyCut(cutPlan((await activeSide(playId))!.queued, at(min)), at(min))
  const rows = async (playId: string) => (await db.select().from(vinylSideQueue).where(eq(vinylSideQueue.playId, playId)).orderBy(vinylSideQueue.position))
    .map((r) => [r.status, r.durationS])
  const wipe = () => db.delete(vinylPlays).where(inArray(vinylPlays.artistName, [ARTIST]))

  beforeEach(async () => { await wipe() })
  afterAll(async () => { await wipe(); await release(); await closeDb() })

  it('puts back the dropped and the shortened tracks of the side it cut, and reopens it', async () => {
    const a = await start('Rett', 'A', 0)
    await cut(a, 7) // track 2 is three minutes in: shortened. Track 3 dropped.
    const b = await start('Feil', 'B', 7)
    expect(await rows(a)).toEqual([['queued', 240], ['queued', 180], ['dropped', 240]])
    expect(await undoSide(b, at(8))).toMatchObject({ status: 'undone', side: 'B', restored: { play_id: a, tracks: 2 } })
    expect(await rows(a)).toEqual([['queued', 240], ['queued', 240], ['queued', 240]])
    expect(await rows(b)).toEqual([])
  })

  it('reopens a side the worker already closed, and leaves a sent track sent', async () => {
    const a = await start('Rett', 'A', 0)
    await cut(a, 7)
    await db.update(vinylSideQueue).set({ status: 'sent' }).where(inArray(vinylSideQueue.trackName, ['A1', 'A2']))
    await dbVinylSideStore.finishPlays()
    const b = await start('Feil', 'B', 7)
    expect(await undoSide(b, at(8))).toMatchObject({ restored: { tracks: 1 } })
    expect(await rows(a)).toEqual([['sent', 240], ['sent', 180], ['queued', 240]])
    const [p] = await db.select().from(vinylPlays).where(eq(vinylPlays.id, a))
    expect(p.endedAt).toBeNull()
  })

  it('does not bring back a side stopped by hand at another time', async () => {
    const a = await start('Rett', 'A', 0)
    await cut(a, 5)
    const b = await start('Feil', 'B', 7)
    expect(await undoSide(b, at(8))).toMatchObject({ status: 'undone', restored: null })
    expect((await rows(a)).map((r) => r[0])).toEqual(['queued', 'dropped', 'dropped'])
  })

  it('refuses once the first track has ended, and an unknown play', async () => {
    const a = await start('Rett', 'A', 0)
    expect(await undoSide(a, at(4))).toEqual({ status: 'too_late' })
    expect((await rows(a)).length).toBe(3)
    expect(await undoSide('0be282e1-b9d9-49f0-8fd1-2911171bbca5', at(1))).toEqual({ status: 'not_found' })
  })

  it('takes back a stop: every track as first timed, and the play open again', async () => {
    const a = await start('Rett', 'A', 0)
    await cut(a, 7)
    await db.update(vinylSideQueue).set({ status: 'sent' }).where(inArray(vinylSideQueue.trackName, ['A1', 'A2']))
    await dbVinylSideStore.finishPlays()
    expect(await resumeSide(a, at(8))).toEqual({ status: 'resumed', album: 'Rett', side: 'A', tracks: 1 })
    expect(await rows(a)).toEqual([['sent', 240], ['sent', 180], ['queued', 240]])
    const [p] = await db.select().from(vinylPlays).where(eq(vinylPlays.id, a))
    expect(p.endedAt).toBeNull()
  })

  it('puts back a shortened track that has not gone out, once', async () => {
    const a = await start('Rett', 'A', 0)
    await cut(a, 7)
    expect(await resumeSide(a, at(8))).toMatchObject({ status: 'resumed', tracks: 2 })
    expect(await rows(a)).toEqual([['queued', 240], ['queued', 240], ['queued', 240]])
    expect(await resumeSide(a, at(8))).toEqual({ status: 'not_stopped' })
  })

  it('leaves a stop alone once the side would have ended, or another side is on', async () => {
    const a = await start('Rett', 'A', 0)
    await cut(a, 7)
    const before = await rows(a)
    expect(await resumeSide(a, at(12))).toEqual({ status: 'resume_too_late' })
    await start('Ny', 'B', 9)
    expect(await resumeSide(a, at(10))).toEqual({ status: 'resume_too_late' })
    expect(await rows(a)).toEqual(before)
    expect(await resumeSide('0be282e1-b9d9-49f0-8fd1-2911171bbca5', at(1))).toEqual({ status: 'not_found' })
  })
})
