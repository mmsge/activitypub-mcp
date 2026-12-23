import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'

/** The gig and theatre tools against a real Postgres. See posts.db.test.ts for how to run it. */
const url = process.env.SKIFF_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

describe.skipIf(!url)('the stage tools in Postgres', async () => {
  const { getDb, closeDb } = await import('../../db/client.js')
  const { findGigs, getGig, findTheatre } = await import('./stage.js')
  const db = getDb()
  const j = (v: unknown) => sql`${JSON.stringify(v)}::text::jsonb`

  const gig = async (g: { url: string; date: string; status: string | null; review?: string; hidden?: boolean; deleted?: boolean; songs?: string[] }) => {
    await db.execute(sql`INSERT INTO gig_catalog (concert_url, title, gig_date, venue_name, venue_city, lineup, artist_names, setlists, enriched_at, hidden_at)
      VALUES (${g.url}, ${`Kaizers Orchestra, Folken, Stavanger, ${g.date}`}, ${g.date}::date, 'Folken', 'Stavanger',
        ${j([{ name: 'Kaizers Orchestra', role: 'headliner', artistUrl: 'a1' }, { name: 'Punkdisko', role: 'opener', artistUrl: 'a2' }])},
        ${j(['Kaizers Orchestra', 'Punkdisko'])},
        ${j(g.songs ? [{ artistUrl: 'a1', entries: g.songs.map((songTitle) => ({ songTitle, isEncore: false, isCover: true, coverOfArtist: 'Joni Mitchell' })) }] : [])},
        now(), ${g.hidden ? sql`now()` : null})`)
    await db.execute(sql`INSERT INTO gig_attendances (concert_url, actor_ap_id, status, review, published_at, deleted_at)
      VALUES (${g.url}, 'me', ${g.status}, ${g.review ?? null}, now(), ${g.deleted ? sql`now()` : null})`)
  }

  beforeAll(async () => {
    const [{ c }] = [...await db.execute<{ c: string }>(sql`SELECT (SELECT count(*) FROM gig_catalog) + (SELECT count(*) FROM neodb_marks) AS c`)]
    if (Number(c) > 0) throw new Error('SKIFF_TEST_DATABASE_URL must be an empty throwaway database')
    await gig({ url: 'https://g.example/1', date: '2024-05-01', status: 'attended', review: 'Heilt topp', songs: ['River'] })
    await gig({ url: 'https://g.example/2', date: '2023-05-01', status: 'attended' })
    await gig({ url: 'https://g.example/3', date: '2022-05-01', status: 'attended', hidden: true })
    await gig({ url: 'https://g.example/4', date: '2021-05-01', status: 'attended', deleted: true })
    await gig({ url: 'https://g.example/5', date: '2999-05-01', status: 'going' })
    await db.execute(sql`INSERT INTO catalog_metadata (item_url, category, title, details, raw, work_key)
      VALUES ('https://n.example/p1', 'performance', 'Gitarmannen Gitarmannen', ${j({ troupe: ['Den Nationale Scene'], actor: ['Bjørn Willberg Andersen'] })}, '{}'::jsonb, 'url:p1')`)
    for (const [item, status, at] of [['p1', 'complete', '2026-01-24T23:30:00Z'], ['p2', 'wishlist', null]] as const) {
      await db.execute(sql`INSERT INTO neodb_marks (item_url, actor_ap_id, category, status, title, comment, watched_at)
        VALUES (${`https://n.example/${item}`}, 'me', 'performance', ${status}, ${item}, 'Fint', ${at}::timestamptz)`)
    }
  })
  afterAll(async () => {
    await db.execute(sql`TRUNCATE gig_catalog, gig_attendances, neodb_marks, catalog_metadata CASCADE`)
    await closeDb()
  })

  it('counts live gigs, not hidden or deleted ones', async () => {
    const text = await findGigs({ query: 'kaizers' })
    expect(text).toMatch(/^You have been to 2 gigs for "kaizers"\. Newest first:\n1\. 2024-05-01 Wed: Kaizers Orchestra with Punkdisko, Folken, Stavanger https:\/\/g\.example\/1/)
    expect(text).toContain('still to come: 2999-05-01')
  })

  it('reads the setlist and the write-up', async () => {
    const text = await getGig({ gig: '2024-05-01' })
    expect(text).toContain('You wrote: Heilt topp\nSetlist, 1 song:\n1. River (cover of Joni Mitchell)')
  })

  it('takes the night in Oslo, and no wishes', async () => {
    const text = await findTheatre({ query: 'nationale' })
    expect(text).toMatch(/^1 theatre visit .*\n1\. 2026-01-25 Sun: Gitarmannen, Den Nationale Scene; with: Bjørn Willberg Andersen\. You wrote: Fint/)
    expect(await findTheatre({})).toMatch(/^1 theatre visit,? /)
  })
})
