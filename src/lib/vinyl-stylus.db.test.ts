import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

/** How long the stylus has played, against a real Postgres (ADR 0098). */
const url = process.env.SKIFF_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

describe.skipIf(!url)('the stylus', async () => {
  const { getDb, closeDb } = await import('../db/client.js')
  const { vinylPlays, vinylSideQueue, vinylStyli } = await import('../db/schema.js')
  const { currentStylus, fitStylus, removeStylus } = await import('./vinyl-stylus.js')
  const { lockVinylTables } = await import('../db/test-lock.js')
  const db = getDb()
  let release: () => Promise<void>
  beforeAll(async () => { release = await lockVinylTables(url!) }, 60_000)
  const wipe = async () => { await db.delete(vinylPlays); await db.delete(vinylStyli) }
  beforeEach(wipe)
  afterAll(async () => { await wipe(); await release(); await closeDb() })

  const at = (minute: number) => new Date(Date.UTC(2026, 11, 20, 12) + minute * 60_000)
  /** A play from `minute`, with its tracks as minutes and whether they were cut away. */
  async function play(minute: number, over: Partial<typeof vinylPlays.$inferInsert> = {}, tracks: [number, string?][] = []) {
    const [{ id }] = await db.insert(vinylPlays).values({
      artistName: 'Stift', albumName: 'Stift', startedAt: at(minute), source: 'phone', side: 'A', ...over,
    }).returning()
    let start = minute
    for (const [i, [length, status = 'sent']] of tracks.entries()) {
      await db.insert(vinylSideQueue).values({
        playId: id, position: i + 1, artistName: 'Stift', trackName: `${i}`, startedAt: at(start), durationS: length * 60, lengthSource: 'tekaren', status,
      })
      start += length
    }
  }
  const minutes = async (now: number) => (await currentStylus(at(now))).seconds / 60

  it('is new with nothing played', async () => {
    expect(await currentStylus(at(0))).toEqual({ stylus_id: null, since: null, plays: 0, seconds: 0 })
  })

  it('adds up each kind of play', async () => {
    await play(0, {}, [[5], [4, 'ignored']])
    expect(await minutes(999)).toBe(9)
    await play(20, {}, [[5], [1], [6, 'dropped']]) // stopped early
    expect(await minutes(999)).toBe(15)
    await play(40, {}, [[5, 'dropped']]) // cut at once, also when the play has an end
    expect(await minutes(999)).toBe(15)
    await play(60, { endedAt: at(80) }) // logged afterwards, older than Last.fm takes
    expect(await minutes(999)).toBe(35)
    await play(100, { source: 'scrobble_match', side: null, endedAt: at(110) }) // 3:30 for its last track
    expect(await minutes(999)).toBe(48.5)
    await play(200, { source: 'nfc', side: null }) // no end at all
    expect(await minutes(999)).toBe(88.5)
    expect(await currentStylus(at(999))).toMatchObject({ stylus_id: null, plays: 6, since: at(0).toISOString() })
  })

  it('counts a side that is on up to now', async () => {
    await play(0, {}, [[5, 'queued'], [5, 'queued']])
    expect(await minutes(7)).toBe(7)
    expect(await minutes(30)).toBe(10)
  })

  it('starts over with a new one, and goes back when that is taken away', async () => {
    await play(0, {}, [[10]])
    await play(60, {}, [[8]])
    expect(await fitStylus(at(30), at(100))).toEqual({ status: 'stylus_fitted' })
    expect(await fitStylus(at(30), at(100))).toEqual({ status: 'stylus_fitted' })
    expect(await db.select().from(vinylStyli)).toHaveLength(1)
    const on = await currentStylus(at(100))
    expect(on).toMatchObject({ since: at(30).toISOString(), plays: 1, seconds: 480 })
    expect(await fitStylus(at(20), at(100))).toEqual({ status: 'stylus_too_early', since: at(30).toISOString() })
    expect(await fitStylus(at(110), at(100))).toEqual({ status: 'stylus_in_future' })
    expect(await removeStylus(on.stylus_id!)).toEqual({ status: 'stylus_removed' })
    expect(await removeStylus(on.stylus_id!)).toEqual({ status: 'stylus_not_found' })
    expect(await minutes(100)).toBe(18)
  })
})
