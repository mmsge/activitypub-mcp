import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'

/**
 * The queries, against a real Postgres. Skipped unless SKIFF_TEST_DATABASE_URL names a
 * migrated, EMPTY, throwaway database:
 *
 *   DATABASE_URL=<url> npm run db:migrate
 *   SKIFF_TEST_DATABASE_URL=<url> npx vitest run src/mcp/skiff
 */
const url = process.env.SKIFF_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

describe.skipIf(!url)('the post tools in Postgres', async () => {
  const { getDb, closeDb } = await import('../../db/client.js')
  const { findPosts, topPosts, hashtags } = await import('./posts.js')
  const { fold, foldSql } = await import('./text.js')
  const { lockPostTables } = await import('../../db/test-lock.js')
  const db = getDb()
  let release: () => Promise<void>
  const PUBLIC = 'https://www.w3.org/ns/activitystreams#Public'
  const M = 'https://skvip.example/users/me'

  const actor = (apId: string, domain: string, software: string | null) => db.execute(sql`
    INSERT INTO actors (ap_id, handle, domain, software, public_key_pem, inbox_url, raw)
    VALUES (${apId}, ${`@me@${domain}`}, ${domain}, ${software}, 'k', 'i', '{}'::jsonb)`)
  let id = 0
  const post = async (p: {
    text: string; at: string; by?: string; to?: string[]; reply?: string; type?: string; tags?: string[]; raw?: object
    counts?: [number, number, number][]
  }) => {
    const apId = `${p.by ?? M}/statuses/${++id}`
    const raw = JSON.stringify({ to: p.to ?? [PUBLIC], ...p.raw })
    const tags = JSON.stringify((p.tags ?? []).map((name) => ({ type: 'Hashtag', name: `#${name}` })))
    await db.execute(sql`INSERT INTO objects (ap_id, type, actor_ap_id, content_text, url, in_reply_to, published_at, tags, raw)
      VALUES (${apId}, ${p.type ?? 'Note'}, ${p.by ?? M}, ${p.text}, ${`https://u.example/${id}`}, ${p.reply ?? null},
        ${p.at}::timestamptz, ${tags}::text::jsonb, ${raw}::text::jsonb)`)
    for (const [f, b, r] of p.counts ?? []) {
      await db.execute(sql`INSERT INTO engagement_snapshots (status_ap_id, status_id, origin, favourites, reblogs, replies, source)
        VALUES (${apId}, ${String(id)}, 'skvip.example', ${f}, ${b}, ${r}, 'rest')`)
    }
    return apId
  }

  beforeAll(async () => {
    release = await lockPostTables(url!)
    const [{ c }] = [...await db.execute<{ c: string }>(sql`SELECT count(*) AS c FROM objects`)]
    if (Number(c) > 0) throw new Error('SKIFF_TEST_DATABASE_URL must be an empty throwaway database')
    await actor(M, 'skvip.example', 'mastodon')
    await actor('https://twitter.com/me', 'twitter.com', null)
    await actor('https://www.tiktok.com/@me', 'www.tiktok.com', null)
    await actor('https://else.example/users/other', 'else.example', 'mastodon')
    await db.execute(sql`INSERT INTO follows (actor_ap_id, status) VALUES (${M}, 'accepted')`)

    await post({ text: 'Konsert med Synne Sørgjerd', at: '2026-11-21T20:00:00Z', tags: ['Konsert'], counts: [[4, 0, 1]] })
    const top = await post({ text: 'Siste strekk på Bergensbanen', at: '2026-12-04T05:44:00Z', tags: ['TogTut'], counts: [[9, 3, 1], [7, 3, 1]] })
    await post({ text: 'Tog, 100% i rute', at: '2026-12-05T05:44:00Z', tags: ['togtut', 'Vy'], counts: [[8, 0, 0]] })
    await post({ text: 'Berre for følgjarar om bergensbana', at: '2026-12-06T05:44:00Z', to: [`${M}/followers`] })
    await post({ text: '@ven Ja, toget!', at: '2026-12-07T05:44:00Z', reply: 'https://x.example/1', counts: [[50, 0, 0]] })
    await post({ text: 'framhevingstoget', at: '2026-12-07T06:00:00Z', type: 'Announce' })
    await post({ text: 'Framandt tog', at: '2026-12-07T06:00:00Z', by: 'https://else.example/users/other' })
    await post({ text: 'Gammalt tog på Twitter', at: '2012-05-01T10:00:00Z', by: 'https://twitter.com/me', raw: { likes: { totalItems: 3 }, shares: { totalItems: 1 } } })
    await post({ text: 'Dansevideo', at: '2025-02-01T10:00:00Z', by: 'https://www.tiktok.com/@me', type: 'Video', raw: { likes: { totalItems: 12 }, tiktokArchive: { post: { views: 1500 } } } })
    for (let i = 0; i < 12; i++) await post({ text: `Serie nummer ${i}`, at: `2024-01-${String(i + 1).padStart(2, '0')}T10:00:00Z` })
    await post({ text: 'Graf over norske', at: '2023-02-01T10:00:00Z', counts: [[18, 13, 6]] })
    for (let i = 0; i < 5; i++) {
      await post({ text: i ? `Likt ${i}` : 'Togspott', at: `2023-03-0${i + 1}T10:00:00Z`, counts: [[i ? 19 : 20, i ? 0 : 6, i ? 0 : 1]] })
    }
    await db.execute(sql`INSERT INTO thread_roots (root_ap_id, actor_ap_id, root_status_id, origin, node_count, external_node_count, max_depth, external_participant_count)
      VALUES (${top}, ${M}, '2', 'skvip.example', 9, 7, 3, 4)`)
  }, 60_000)
  afterAll(async () => {
    await db.execute(sql`TRUNCATE objects, actors, follows, engagement_snapshots, thread_roots CASCADE`)
    await release(); await closeDb()
  })

  it('folds in SQL as it does in code', async () => {
    const s = 'ÆØÅ æøå Öäé Sørgjerd NORMAL ß 🚂'
    const [{ t }] = [...await db.execute<{ t: string }>(sql`SELECT ${foldSql(sql`${s}::text`)} AS t`)]
    expect(t).toBe(fold(s))
  })

  it('finds words without the letters, and in another form', async () => {
    expect(await findPosts({ query: 'sorgjerd konsert' })).toMatch(/^1 post with "sorgjerd konsert", newest first:\n1\. 21 November 2026 21:00 mastodon: Konsert med/)
    const both = await findPosts({ query: 'Bergensbanen' })
    expect(both).toMatch(/^2 posts/)
    expect(both).toContain('mastodon, followers only: Berre for')
  })

  it('leaves out boosts and people the server does not follow, and marks replies', async () => {
    const text = await findPosts({ query: 'tog', when: '2026' })
    expect(text).toMatch(/^2 posts/)
    expect(text).toContain('mastodon, reply: @ven')
    expect(text).not.toMatch(/Framandt|framheving/)
  })

  it('takes % as a character', async () => {
    expect(await findPosts({ query: '100%' })).toMatch(/^1 post /)
    expect(await findPosts({ query: '%' })).toMatch(/^1 post /)
    expect(await findPosts({ query: '_' })).toMatch(/^none/)
  })

  it('narrows to an account and turns pages', async () => {
    expect(await findPosts({ account: 'twitter' })).toMatch(/^1 post on twitter, newest first:\n1\. 1 May 2012/)
    const one = await findPosts({ query: 'serie' })
    expect(one).toMatch(/^12 posts in total with "serie"\. The newest of them:\n1\. /)
    expect(one).toMatch(/\nand 2 more: page 2 of 2$/)
    expect(await findPosts({ query: 'serie', page: 2 })).toMatch(/^12 posts in total with "serie"\. More of them:\n/)
    expect(await findPosts({ query: 'serie', page: 2 })).toMatch(/\n11\. .*nummer 1 .*\n12\. .*nummer 0 /)
    await expect(findPosts({ query: 'serie', page: 3 })).rejects.toThrow('only 2 pages')
  })

  it('says why nothing was found', async () => {
    expect(await findPosts({ query: 'konsert twitter' })).toContain('Posts with each: konsert 1, twitter 1')
    expect(await findPosts({ query: 'konsert', when: '2020' })).toContain('try: a longer time')
  })

  it('ranks by the peak, without replies', async () => {
    const text = await topPosts({ when: '2026-12' })
    expect(text).toContain('A usual post gets 9 likes')
    expect(text).toMatch(/\n1\. .*9 likes, 3 boosts, 1 reply: Siste strekk/)
    expect(text).not.toContain('@ven')
  })

  it('names the most popular post when one count puts another first', async () => {
    const likes = await topPosts({ by: 'likes', when: '2023' })
    expect(likes).toMatch(/^- Most popular, likes, boosts and replies together: 1 February 2023 .*18 likes, 13 boosts, 6 replies: Graf .*\nTop posts by likes, 2023 /)
    expect(likes).toMatch(/\n1\. .*20 likes, 6 boosts, 1 reply: Togspott/)
    expect(likes.match(/^\d+\. /gm)).toHaveLength(5)
    expect(await topPosts({ when: '2023' })).toMatch(/^Top posts by likes, boosts and replies together, 2023/)
    expect(await topPosts({ by: 'likes', when: '2026-12' })).toMatch(/^Top posts by likes/)
  })

  it('reads the archives from the post itself', async () => {
    expect(await topPosts({ by: 'views' })).toContain('1500 views, 12 likes: Dansevideo')
    expect(await topPosts({ account: 'twitter' })).toContain('3 likes, 1 boost: Gammalt')
  })

  it('lists the longest discussions in the window', async () => {
    expect(await topPosts({ by: 'discussion', when: '2026-12' })).toContain('7 replies from 4 people: Siste strekk')
    expect(await topPosts({ by: 'discussion', when: '2025' })).toMatch(/^none/)
  })

  it('counts hashtags whatever their case, and suggests a near one', async () => {
    expect(await hashtags({})).toMatch(/^Most used of 3 hashtags, by number of posts:\n1\. #togtut 2/)
    const one = await hashtags({ tag: '#TogTut', when: '2026' })
    expect(one).toContain('#togtut: 2 posts, 2026')
    expect(one).toContain('first 4 December 2026, last 5 December 2026')
    expect(one).toContain('often with: #vy 1')
    expect(await hashtags({ tag: 'tog' })).toContain('similar: #togtut 2')
  })

  it('counts the hashtags of one account', async () => {
    expect(await hashtags({ account: 'mastodon' })).toMatch(/^Most used of 3 hashtags on mastodon, by/)
    expect(await hashtags({ tag: 'togtut', account: 'mastodon' })).toContain('#togtut: 2 posts on mastodon')
    expect(await hashtags({ tag: 'togtut', account: 'twitter' })).toBe('none: no posts tagged #togtut on twitter.\ntry: leave out account')
    expect(await hashtags({ account: 'twitter' })).toBe('none: no hashtags on twitter.\ntry: leave out account')
  })
})
