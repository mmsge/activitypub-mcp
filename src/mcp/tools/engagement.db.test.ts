import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'

/** The trend queries against a real Postgres. See skiff/posts.db.test.ts for how to run it. */
const url = process.env.SKIFF_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

describe.skipIf(!url)('the engagement trends in Postgres', async () => {
  const { getDb, closeDb } = await import('../../db/client.js')
  const { getEngagementTrends, getEngagementTrendsSchema } = await import('./engagement.js')
  const { getActorEngagementTrends, getActorEngagementTrendsSchema } = await import('./actor-engagement-trends.js')
  const { getHashtagTrends, getHashtagTrendsSchema } = await import('./hashtag-stats.js')
  const { lockPostTables } = await import('../../db/test-lock.js')
  const db = getDb()
  const M = 'https://trend.example/users/me'
  const STATUS = `${M}/statuses/1`
  let release: () => Promise<void>

  const trends = async (input: object) => {
    const res = await getEngagementTrends(getEngagementTrendsSchema.parse({ status: STATUS, ...input }))
    if ('error' in res) throw new Error(res.error)
    return res
  }
  /** [bucket, value, delta] per point, for one metric. */
  const points = async (input: object) =>
    (await trends({ metric: 'favourites', ...input })).series.map((p) => {
      if (!('value' in p)) throw new Error('expected {value, delta} points')
      return [p.bucket, p.value, p.delta]
    })

  beforeAll(async () => {
    release = await lockPostTables(url!)
    const [{ c }] = [...await db.execute<{ c: string }>(sql`SELECT (SELECT count(*) FROM objects) + (SELECT count(*) FROM engagement_snapshots) AS c`)]
    if (Number(c) > 0) throw new Error('SKIFF_TEST_DATABASE_URL must be an empty throwaway database')
    await db.execute(sql`INSERT INTO objects (ap_id, type, actor_ap_id, published_at, tags, raw)
      VALUES (${STATUS}, 'Note', ${M}, '2026-11-30T09:00:00Z', '[{"type":"Hashtag","name":"#tog"}]'::jsonb, '{}'::jsonb)`)
    const snap = (id: string, at: string, f: number, b: number, r: number) => db.execute(sql`
      INSERT INTO engagement_snapshots (status_ap_id, status_id, origin, favourites, reblogs, replies, source, sampled_at)
      VALUES (${`${M}/statuses/${id}`}, ${id}, 'trend.example', ${f}, ${b}, ${r}, 'rest', ${at}::timestamptz)`)
    await snap('1', '2026-11-30T10:05:00Z', 2, 0, 0) // a Monday
    await snap('1', '2026-12-28T10:05:00Z', 5, 1, 0) // a Monday
    await snap('1', '2026-12-28T10:55:00Z', 9, 1, 1)
    await snap('1', '2026-12-28T23:30:00Z', 8, 1, 1) // an un-favourite; already the 29th in Oslo
    await snap('1', '2026-12-29T08:00:00Z', 12, 3, 1)
    await snap('2', '2026-12-29T08:00:00Z', 500, 500, 500) // another post
  }, 60_000)
  afterAll(async () => {
    await db.execute(sql`TRUNCATE objects, engagement_snapshots CASCADE`)
    await release(); await closeDb()
  })

  const SERIES = {
    hour: [['2026-11-30T10:00:00Z', 2, null], ['2026-12-28T10:00:00Z', 9, 7], ['2026-12-28T23:00:00Z', 8, -1], ['2026-12-29T08:00:00Z', 12, 4]],
    day: [['2026-11-30', 2, null], ['2026-12-28', 8, 6], ['2026-12-29', 12, 4]],
    week: [['2026-11-30', 2, null], ['2026-12-28', 12, 10]],
    month: [['2026-11', 2, null], ['2026-12', 12, 10]],
  }
  for (const [group_by, expected] of Object.entries(SERIES)) {
    describe(group_by, () => {
      it('has the latest counts and the delta per bucket, oldest first', async () => {
        expect(await points({ group_by })).toEqual(expected)
      })

      it('keeps the most recent buckets under the limit', async () => {
        const [bucket, value] = expected.at(-1)!
        expect(await points({ group_by, limit: 1 })).toEqual([[bucket, value, null]])
      })

      it('filters on from, to and since, alone and together', async () => {
        const values = async (w: object) => (await points({ group_by, ...w })).map(([, v]) => v)
        const all = expected.map(([, v]) => v)
        const first = '2026-11-30T10:05:00Z'
        expect(await values({ from: first })).toEqual(all) // inclusive
        expect(await values({ since: first })).toEqual(all.slice(1)) // exclusive
        expect(await values({ to: first })).toEqual([2]) // inclusive
        expect(await values({ from: first, since: first, to: '2026-12-28T10:05:00Z' })).toEqual([5])
      })
    })
  }

  it('narrows to value and delta for each metric, and has every count by default', async () => {
    expect(await points({ metric: 'reblogs' })).toEqual([['2026-11-30', 0, null], ['2026-12-28', 1, 1], ['2026-12-29', 3, 2]])
    expect(await points({ metric: 'replies' })).toEqual([['2026-11-30', 0, null], ['2026-12-28', 1, 1], ['2026-12-29', 1, 0]])
    expect((await trends({})).series.at(-1)).toMatchObject({ favourites: 12, reblogs: 3, replies: 1, d_favourites: 4, d_reblogs: 2, d_replies: 0 })
  })

  it('is an empty series for a status with no snapshots, and for an empty window', async () => {
    expect(await trends({ status: `${M}/statuses/404` })).toMatchObject({
      status_ap_id: `${M}/statuses/404`, series: [], snapshot_count: 0, first_sampled_at: null, last_sampled_at: null,
    })
    expect(await trends({ from: '2027-01-01T00:00:00Z' })).toMatchObject({ series: [], snapshot_count: 5 })
  })

  const window = { from: '2026-11-01T00:00:00Z', to: '2026-12-31T00:00:00Z', since: '2026-11-01T00:00:00Z' }
  it.each(['day', 'week', 'month'])('get_actor_engagement_trends buckets by %s', async (group_by) => {
    const res = await getActorEngagementTrends(getActorEngagementTrendsSchema.parse({ actor_handle: M, group_by, ...window }))
    expect(res).toMatchObject({ series: [{ post_count: 1, value: 12 }] })
  })
  it.each(['week', 'month', 'year'])('get_hashtag_trends buckets by %s', async (group_by) => {
    const res = await getHashtagTrends(getHashtagTrendsSchema.parse({ actor_handle: M, tag: 'tog', group_by, ...window }))
    expect(res).toMatchObject({ series: [{ count: 1 }] })
  })
})
