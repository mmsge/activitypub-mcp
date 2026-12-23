import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { getBreakoutWeights } from '../../config.js'
import { getDb } from '../../db/client.js'
import { ARCHIVE_DOMAINS } from '../../lib/archive-actors.js'
import { loadLeaderboard, resolveThreadActorsDetailed } from '../../lib/thread-store.js'
import { toOsloWallTime } from '../../lib/oslo-time.js'
import { normalizeHashtag } from '../tools/hashtag-stats.js'
import {
  containsWord, fold, foldSql, list, oneLine, PAGE_SIZE, plural, queryWords, stamp, dayName, type Item, type Word,
} from './text.js'
import { skiffTool, ToolError } from './tool.js'
import { parseWhen, type Window } from './when.js'

/** The accounts by the name a person uses. Two are archives, known by their domain. */
export const ACCOUNTS = ['mastodon', 'pixelfed', 'loops', 'rullen', 'bookwyrm', 'twitter', 'tiktok'] as const
type Account = (typeof ACCOUNTS)[number]
const isArchive = (a: Account | undefined): boolean => a === 'twitter' || a === 'tiktok'

const WHEN = z.string().optional()
  .describe('Time, for example today, this week, last 30 days, 2026, 2026-12 or 2026-12-23')
const ACCOUNT = z.enum(ACCOUNTS).optional().describe('Only this account. Leave out for all')

const n = (v: unknown): number => Number(v ?? 0)
const ts = (d: Date): SQL => sql`${d.toISOString()}::timestamptz`

const serviceSql = sql`CASE
  WHEN a.domain = 'twitter.com' THEN 'twitter'
  WHEN a.domain IN ('tiktok.com', 'www.tiktok.com') THEN 'tiktok'
  ELSE coalesce(a.software, a.domain) END`

const archives = sql.join(ARCHIVE_DOMAINS.map((d) => sql`${d}`), sql`, `)

/**
 * His own posts, in the window and on the account asked for. An account is his when this
 * server follows it or imported it as an archive. Followers-only posts are included, and
 * every list marks them (ADR 0093).
 */
function own(w: Window, account: Account | undefined): SQL {
  const conds: SQL[] = [
    sql`o.deleted_at IS NULL`,
    sql`o.published_at IS NOT NULL`,
    sql`o.type NOT IN ('Announce', 'GeneratedNote')`,
    sql`(a.domain IN (${archives}) OR EXISTS (
      SELECT 1 FROM follows f WHERE f.actor_ap_id = a.ap_id AND f.status = 'accepted'))`,
  ]
  if (w.from) conds.push(sql`o.published_at >= ${ts(w.from)}`)
  if (w.to) conds.push(sql`o.published_at < ${ts(w.to)}`)
  if (account) conds.push(sql`${serviceSql} = ${account}`)
  return sql.join(conds, sql` AND `)
}

const FROM_POSTS = sql`FROM objects o JOIN actors a ON a.ap_id = o.actor_ap_id`

interface PostRow extends Record<string, unknown> {
  service: string
  published_at: string | Date | null
  text: string | null
  url: string | null
  visibility: string | null
  reply: boolean
}

const POST_COLUMNS = sql`${serviceSql} AS service, o.published_at, o.url, o.visibility,
  coalesce(nullif(o.content_text, ''), o.summary) AS text, o.in_reply_to IS NOT NULL AS reply`

/** "2026-12-04 Fri 06:44 mastodon, reply, followers only:" */
function lead(r: PostRow, extra = ''): string {
  const marks = [
    r.service,
    r.reply ? 'reply' : '',
    r.visibility === 'private' ? 'followers only' : '',
    r.visibility === 'unknown' ? 'visibility unknown' : '',
    extra,
  ].filter(Boolean)
  return `${stamp(r.published_at)} ${marks.join(', ')}:`
}

const where = (account: Account | undefined): string => (account ? ` on ${account}` : '')
const during = (w: Window): string => (w.from || w.to ? `, ${w.label}` : '')

// ── find_posts ───────────────────────────────────────────────────────────────

const findPostsShape = {
  query: z.string().optional().describe('Key words only, for example Bergensbanen. Leave out for the newest posts'),
  when: WHEN,
  account: ACCOUNT,
  page: z.number().int().min(1).max(500).optional().describe('2 for the next ten'),
}

export async function findPosts(input: z.infer<z.ZodObject<typeof findPostsShape>>): Promise<string> {
  const w = parseWhen(input.when)
  const words = queryWords(input.query)
  const page = input.page ?? 1
  const scope = own(w, input.account)
  const hay = sql`folded.t`
  // OFFSET 0 keeps Postgres from inlining this, which would fold the text again per word.
  const from = sql`${FROM_POSTS}
    CROSS JOIN LATERAL (SELECT ${foldSql(sql`concat_ws(' ', o.content_text, o.summary)`)} AS t OFFSET 0) folded`
  const matches = words.length
    ? sql`${scope} AND ${sql.join(words.map((word) => containsWord(hay, word)), sql` AND `)}`
    : scope
  const db = getDb()
  const [{ total }] = [...await db.execute<{ total: string }>(sql`SELECT count(*) AS total ${from} WHERE ${matches}`)]
  const about = `${words.length ? ` with "${oneLine(input.query, 80)}"` : ''}${where(input.account)}${during(w)}`

  if (n(total) === 0) return `none: no posts${about}.\n${await hintFor(words, scope, from, hay, w, input.account)}`
  const pages = Math.ceil(n(total) / PAGE_SIZE)
  if (page > pages) throw new ToolError(`There are only ${plural(pages, 'page')}. Ask for page ${pages} or lower.`)

  const rows = [...await db.execute<PostRow>(sql`
    SELECT ${POST_COLUMNS} ${from} WHERE ${matches}
    ORDER BY o.published_at DESC, o.id DESC
    LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`)]
  // The total is the only count in this line: a small model told "the newest 10" gives 10 as the total.
  const first = (page - 1) * PAGE_SIZE + 1
  const head = pages === 1
    ? `${plural(n(total), 'post')}${about}, newest first`
    : `${n(total)} posts in total${about}. ${page === 1 ? 'The newest of them' : 'More of them'}`
  const items: Item[] = rows.map((r) => ({ before: lead(r), text: r.text || '(no text)', after: r.url ?? '' }))
  const left = n(total) - first - rows.length + 1
  const foot = left > 0 ? `and ${left} more: page ${page + 1} of ${pages}` : ''
  return list(`${head}:`, items, first, foot)
}

/** Why nothing matched, and what would: which word is alone in failing, or the wider window. */
async function hintFor(
  words: Word[], scope: SQL, from: SQL, hay: SQL, w: Window, account: Account | undefined,
): Promise<string> {
  if (words.length > 1) {
    const counts = sql.join(
      words.map((word, i) => sql`count(*) FILTER (WHERE ${containsWord(hay, word)}) AS ${sql.raw(`w${i}`)}`), sql`, `)
    const [row] = [...await getDb().execute<Record<string, string>>(sql`SELECT ${counts} ${from} WHERE ${scope}`)]
    const found = words.map((word, i) => ({ word, posts: n(row?.[`w${i}`]) }))
    if (found.some((f) => f.posts > 0)) {
      return `try: one word. Posts with each: ${found.map((f) => `${f.word.shown} ${f.posts}`).join(', ')}`
    }
  }
  if (w.from || w.to) return 'try: a longer time, or leave out when'
  return account ? 'try: leave out account' : 'try: another word'
}

// ── get_top_posts ────────────────────────────────────────────────────────────

const RANKS = ['all', 'likes', 'boosts', 'replies', 'views', 'discussion'] as const

const topPostsShape = {
  when: WHEN,
  by: z.enum(RANKS).optional().describe('Leave out for the most popular. views is TikTok only, discussion is the longest threads'),
  account: ACCOUNT,
}

interface RankedRow extends PostRow {
  likes: unknown; boosts: unknown; replies: unknown; views: unknown; ranked: unknown; usual: unknown
  place: unknown; overall: unknown
}

export async function topPosts(input: z.infer<z.ZodObject<typeof topPostsShape>>): Promise<string> {
  const by = input.by ?? 'all'
  const account = by === 'views' ? 'tiktok' : input.account
  if (by === 'views' && input.account && input.account !== 'tiktok') {
    throw new ToolError('Only TikTok counts views. Use by likes, boosts or replies for the others.')
  }
  // An archive never gets a new post, so a recent window would always be empty.
  const w = parseWhen(input.when, new Date(), isArchive(account) ? 'all' : 'last 30 days')
  if (by === 'discussion') return discussions(w, input.account)

  // Live counts are sampled for the live accounts, and the archives carry theirs in the
  // post. The peak ranks, as in get_top_posts: an un-favourite must not drop a post.
  const g = getBreakoutWeights()
  const stored = (key: string): SQL => sql`CASE WHEN jsonb_typeof(o.raw->${key}->'totalItems') = 'number'
    THEN (o.raw->${key}->>'totalItems')::numeric END`
  const counts = isArchive(account)
    ? sql`SELECT ${stored('likes')} AS likes, ${stored('shares')} AS boosts, ${stored('replies')} AS replies,
        CASE WHEN jsonb_typeof(o.raw->'tiktokArchive'->'post'->'views') = 'number'
          THEN (o.raw->'tiktokArchive'->'post'->>'views')::numeric END AS views`
    : sql`SELECT max(es.favourites)::numeric AS likes, max(es.reblogs)::numeric AS boosts,
        max(es.replies)::numeric AS replies, NULL::numeric AS views
        FROM engagement_snapshots es WHERE es.status_ap_id = o.ap_id`
  const together = sql`CASE WHEN c.likes IS NULL THEN NULL ELSE c.likes * ${n(g.favourites)}::numeric
        + coalesce(c.boosts, 0) * ${n(g.reblogs)}::numeric + coalesce(c.replies, 0) * ${n(g.replies)}::numeric END`
  const rank = by === 'all' ? together : sql.raw(`c.${by}`)
  const rows = [...await getDb().execute<RankedRow>(sql`
    WITH p AS (
      SELECT ${POST_COLUMNS}, c.likes, c.boosts, c.replies, c.views, ${rank} AS ranked, ${together} AS together
      ${FROM_POSTS} CROSS JOIN LATERAL (${counts}) c
      WHERE ${own(w, account)} AND o.in_reply_to IS NULL
    ), placed AS (
      SELECT *, row_number() OVER (ORDER BY ranked DESC, published_at DESC) AS place,
        row_number() OVER (ORDER BY together DESC NULLS LAST, published_at DESC) AS overall
      FROM p WHERE ranked > 0
    )
    SELECT *, (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY likes) FROM p WHERE likes IS NOT NULL) AS usual
    FROM placed WHERE place <= 5 OR overall = 1 ORDER BY place`)]

  const about = `${where(account)}${during(w)}`
  if (!rows.length) {
    return `none: no posts with ${by === 'all' ? 'reactions' : by}${about}.\ntry: a longer time, for example this year or all`
  }
  const item = (r: RankedRow): Item => {
    const parts = [
      r.views != null ? plural(n(r.views), 'view') : '',
      plural(n(r.likes), 'like'),
      r.boosts != null ? plural(n(r.boosts), 'boost') : '',
      r.replies != null ? plural(n(r.replies), 'reply', 'replies') : '',
    ].filter(Boolean)
    return { before: lead(r, parts.join(', ')), text: r.text || '(no text)', after: r.url ?? '' }
  }
  const best = by === 'all' ? 'likes, boosts and replies together' : by
  const head = `Top posts by ${best}${about}. A usual post gets ${plural(Math.round(n(rows[0].usual)), 'like')}:`
  // A small model often ranks by likes for "most popular", so the winner on all reactions goes along.
  const winner = rows.find((r) => n(r.overall) === 1)
  const above = by !== 'all' && by !== 'views' && winner && n(winner.place) !== 1 ? item(winner) : undefined
  const note = above
    ? `- Most popular, likes, boosts and replies together: ${above.before} ${oneLine(above.text, 120)} ${above.after}`.trimEnd() + '\n'
    : ''
  return list(note + head, rows.filter((r) => n(r.place) <= 5).map(item))
}

async function discussions(w: Window, account: Account | undefined): Promise<string> {
  if (account && account !== 'mastodon') {
    throw new ToolError('Discussions are only counted on Mastodon. Leave out account.')
  }
  const resolved = await resolveThreadActorsDetailed()
  const actors = resolved.kind === 'unconfigured' || resolved.kind === 'unmatched' ? [] : resolved.actors
  const rows = await loadLeaderboard({
    sort: 'external_nodes', limit: 5, actorApIds: actors.map((a) => a.apId), from: w.from, to: w.to,
  })
  if (!rows.length) return `none: no post drew a reply${during(w)}.\ntry: a longer time, for example this year or all`
  const items = rows.map((r): Item => ({
    before: `${stamp(r.publishedAt)} ${plural(r.externalNodeCount, 'reply', 'replies')} from ${
      plural(r.externalParticipantCount, 'person', 'people')}:`,
    text: r.text || '(no text)',
    after: r.url ?? '',
  }))
  return list(`Longest discussions on Mastodon${during(w)}, replies by others:`, items)
}

// ── get_hashtags ─────────────────────────────────────────────────────────────

const hashtagsShape = {
  tag: z.string().optional().describe('One hashtag, for example TogTut. Leave out for the most used'),
  when: WHEN,
  account: ACCOUNT,
}

interface TagRow extends Record<string, unknown> { tag: string; uses: string; first: string; last: string }

export async function hashtags(input: z.infer<z.ZodObject<typeof hashtagsShape>>): Promise<string> {
  const w = parseWhen(input.when)
  const uses = sql`
    SELECT DISTINCT o.id, o.published_at, lower(ltrim(t->>'name', '#')) AS tag
    ${FROM_POSTS} CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(o.tags) = 'array' THEN o.tags ELSE '[]'::jsonb END) t
    WHERE lower(t->>'type') = 'hashtag' AND ltrim(t->>'name', '#') <> '' AND ${own(w, input.account)}`
  const day = (d: string): string => dayName(toOsloWallTime(new Date(d)).slice(0, 10))
  const about = `${where(input.account)}${during(w)}`
  const db = getDb()

  const wanted = normalizeHashtag(input.tag ?? '').replace(/\s+/g, '')
  if (!wanted) {
    const rows = [...await db.execute<TagRow & { distinct_tags: string }>(sql`
      WITH u AS (${uses}) SELECT tag, count(*) AS uses, (SELECT count(DISTINCT tag) FROM u) AS distinct_tags
      FROM u GROUP BY tag ORDER BY count(*) DESC, tag LIMIT 15`)]
    if (!rows.length) return `none: no hashtags${about}.\ntry: ${w.from || w.to ? 'a longer time, or leave out when' : 'leave out account'}`
    return [`Most used of ${plural(n(rows[0].distinct_tags), 'hashtag')}${about}, by number of posts:`,
      ...rows.map((r, i) => `${i + 1}. #${r.tag} ${r.uses}`)].join('\n')
  }

  const [hit] = [...await db.execute<TagRow>(sql`
    WITH u AS (${uses}) SELECT tag, count(*) AS uses, min(published_at) AS first, max(published_at) AS last
    FROM u WHERE tag = ${wanted} GROUP BY tag`)]
  if (!hit) {
    const near = [...await db.execute<TagRow>(sql`
      WITH u AS (${uses}) SELECT tag, count(*) AS uses FROM u
      WHERE ${containsWord(foldSql(sql`tag`), queryWords(wanted)[0] ?? { shown: wanted, match: fold(wanted) })}
      GROUP BY tag ORDER BY count(*) DESC, tag LIMIT 5`)]
    const hint = near.length
      ? `similar: ${near.map((r) => `#${r.tag} ${r.uses}`).join(', ')}`
      : w.from || w.to ? 'try: a longer time, or leave out when'
        : input.account ? 'try: leave out account' : 'try: find_posts with the word'
    return `none: no posts tagged #${oneLine(wanted, 60)}${about}.\n${hint}`
  }
  const withIt = [...await db.execute<TagRow>(sql`
    WITH u AS (${uses}) SELECT b.tag, count(*) AS uses FROM u a JOIN u b ON b.id = a.id AND b.tag <> a.tag
    WHERE a.tag = ${wanted} GROUP BY b.tag ORDER BY count(*) DESC, b.tag LIMIT 5`)]
  return [
    `#${hit.tag}: ${plural(n(hit.uses), 'post')}${about}`,
    `first ${day(hit.first)}, last ${day(hit.last)}`,
    withIt.length ? `often with: ${withIt.map((r) => `#${r.tag} ${r.uses}`).join(', ')}` : '',
  ].filter(Boolean).join('\n')
}

export function registerPostTools(server: McpServer): void {
  skiffTool(server, 'find_posts', "Search the user's own social media posts, or list the newest.", findPostsShape, findPosts)
  skiffTool(server, 'get_top_posts', "The user's posts with the most likes, boosts, replies or discussion.", topPostsShape, topPosts)
  skiffTool(server, 'get_hashtags', 'The hashtags the user posts with, or how often one is used.', hashtagsShape, hashtags)
}
