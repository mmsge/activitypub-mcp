import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { sql } from 'drizzle-orm'

/** The music tools against a real Postgres. See posts.db.test.ts for how to run it. */
const url = process.env.SKIFF_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

vi.mock('../tools/now-playing.js', () => ({ getNowPlaying: async () => ({ nowPlaying: false }) }))
const shelf = { records: [] as unknown[], error: null as string | null }
vi.mock('../../lib/tekaren.js', () => ({ fetchOwnedRecords: async () => shelf }))

describe.skipIf(!url)('the music tools in Postgres', async () => {
  const { getDb, closeDb } = await import('../../db/client.js')
  const { getArtistPlays, getListening, getMusicRaces, getRecords } = await import('./music.js')
  const { getRaces } = await import('../../lib/races-config.js')
  const { lockVinylTables } = await import('../../db/test-lock.js')
  const db = getDb()
  let release: () => Promise<void>
  beforeAll(async () => { release = await lockVinylTables(url!) }, 60_000)
  const NOW = new Date('2026-12-23T16:00:00Z')

  const play = (at: string, artist: string, album: string | null, track: string) => db.execute(sql`
    INSERT INTO scrobbles (track_name, artist_name, album_name, played_at, uts, raw)
    VALUES (${track}, ${artist}, ${album}, ${at}::timestamptz, ${Math.floor(Date.parse(at) / 1000)}, '{}'::jsonb)`)

  beforeAll(async () => {
    const [{ c }] = [...await db.execute<{ c: string }>(sql`SELECT (SELECT count(*) FROM scrobbles) + (SELECT count(*) FROM vinyl_plays) AS c`)]
    if (Number(c) > 0) throw new Error('SKIFF_TEST_DATABASE_URL must be an empty throwaway database')
    await play('2026-12-22T22:59:00Z', 'Sigrid', 'Sucker Punch', 'Strangers') // 23:59 on the 22nd in Oslo
    await play('2026-12-22T23:01:00Z', 'Sigrid', 'Sucker Punch', 'Strangers') // 00:01 on the 23rd
    await play('2026-12-23T10:00:00Z', 'Sigrid', 'Sucker Punch', 'Basic')
    await play('2019-05-01T10:00:00Z', 'Lorde', null, 'Royals')
    const [{ id }] = [...await db.execute<{ id: string }>(sql`INSERT INTO vinyl_plays (artist_name, album_name, started_at, source, side)
      VALUES ('Sigrid', 'Sucker Punch', '2026-12-23T15:50:00Z', 'phone', 'A') RETURNING id`)]
    await db.execute(sql`INSERT INTO vinyl_side_queue (play_id, position, artist_name, track_name, started_at, duration_s, length_source)
      VALUES (${id}, 1, 'Sigrid', 'Mine Right Now', '2026-12-23T15:58:00Z', 200, 'tekaren')`)
  })
  afterAll(async () => {
    await db.execute(sql`TRUNCATE scrobbles, vinyl_plays, vinyl_side_queue CASCADE`)
    await release(); await closeDb()
  })

  it('splits the days at midnight in Oslo', async () => {
    expect(await getListening({ when: 'today' }, NOW)).toMatch(/^You have played 2 songs, today \(2026-12-23\), mostly Sigrid\.\nArtists: Sigrid \(2\)/)
    expect(await getListening({ when: 'i går' }, NOW)).toMatch(/^You have played 1 song, yesterday/)
  })

  it('knows what the needle is on', async () => {
    const text = await getListening({}, NOW)
    expect(text).toMatch(/^Playing now, on the turntable: Mine Right Now by Sigrid, from the record Sucker Punch by Sigrid, side A\./)
    expect(text).toContain('1. 23 December 2026 11:00: Basic by Sigrid')
  })

  it('counts an artist in the period, and dates from all time', async () => {
    expect(await getArtistPlays({ name: 'sigrid', when: 'today' }, NOW)).toMatch(/^You have played Sigrid 2 times, today \(2026-12-23\)\.\nFirst played ever: 22 December 2026/)
    expect(await getArtistPlays({ name: 'lorde' }, NOW)).toMatch(/^You have played Lorde 1 time\.\nFirst played ever: 1 May 2019/)
  })

  it('knows what was on the turntable when the shelf is silent', async () => {
    shelf.error = 'timeout'
    expect(await getRecords({ when: 'today' }, NOW)).toContain('1. 23 December 2026 16:50: Sucker Punch, Sigrid, side A')
    await expect(getRecords({}, NOW)).rejects.toThrow("didn't answer")
  })

  it('has the standings of every race', async () => {
    const text = await getMusicRaces({})
    expect(text.split('\n')).toHaveLength(getRaces().length)
    expect(text).toMatch(/Going on: .* are level\. Plays: /)
  })
})
