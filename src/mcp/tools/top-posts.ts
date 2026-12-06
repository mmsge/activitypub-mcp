import { z } from 'zod'
import { sql, type SQL } from 'drizzle-orm'
import { getDb } from '../../db/client.js'
import { getBreakoutWeights, type BreakoutWeights } from '../../config.js'
import { resolveActorByHandle } from '../../lib/fetch-actor.js'

/**
 * An actor's most popular posts over a window, ranked by engagement, plus what an
 * ordinary post in that window got.
 *
 * get_actor_posts can sort by likes, but for Mastodon it reads the counts stored WITH
 * the post when it arrived, which are often 0. The live counts are in
 * engagement_snapshots, and get_actor_engagement_trends averages them, but nothing
 * ranked posts by them. This does.
 *
 * Ranking is on the post's PEAK across its snapshot history, never the latest reading,
 * for the same reason the breakout notifier does it (ADR 0036): counts go down, and an
 * un-favourite must not drop a post out of a "best of" list it really topped. The rows
 * still carry the latest counts, which is what the post shows today. `score` uses the
 * breakout weights (BREAKOUT_WEIGHT_*), so it means the same number get_post_breakouts
 * reports.
 *
 * The summary is over the LATEST counts, like get_actor_engagement_trends, so the two
 * tools agree on "average likes per post" for the same window.
 */

export const TOP_POSTS_SORTS = ['score', 'favourites', 'reblogs', 'replies'] as const
export type TopPostsSort = (typeof TOP_POSTS_SORTS)[number]

export const getTopPostsSchema = z.object({
  actor_handle: z
    .string()
    .optional()
    .describe('Actor handle (@user@domain) or actor URL. Omit to rank across ALL followed actors (every account this server follows, i.e. all your accounts).'),
  sort_by: z.enum(TOP_POSTS_SORTS).default('score')
    .describe("What to rank by, using each post's peak across its snapshots. 'score' (default) is favourites*1 + reblogs*3 + replies*2 with the breakout weights; the others rank by one count."),
  object_types: z.array(z.string()).default(['Note', 'Question'])
    .describe('Post types to include; the default excludes boosts/announces.'),
  exclude_replies: z.boolean().default(true)
    .describe('Drop any post with a non-null in_reply_to (self-replies/threads included).'),
  from: z.string().optional().describe('ISO 8601: only posts published at/after this time'),
  to: z.string().optional().describe('ISO 8601: only posts published at/before this time'),
  since: z.string().optional().describe('ISO 8601: only posts published strictly after this time'),
  limit: z.number().int().min(1).max(100).default(10).describe('How many posts to return.'),
})

const num = (v: unknown): number => Number(v ?? 0)
const round2 = (v: number): number => Math.round(v * 100) / 100

/** The SQL expression a sort ranks on, over the `peak` lateral's columns. */
export function rankColumn(sort: TopPostsSort): string {
  return sort === 'score' ? 'peak_score' : `peak_${sort}`
}

export type TopPostRow = {
  ap_id: string
  url: string | null
  actor_ap_id: string
  published_at: string | Date | null
  content_text: string | null
  visibility: string | null
  favourites: number | string
  reblogs: number | string
  replies: number | string
  peak_favourites: number | string
  peak_reblogs: number | string
  peak_replies: number | string
  peak_score: number | string
}

/** One ranked post as the tool returns it. Pure, so it is tested without a database. */
export function shapeTopPost(r: TopPostRow, rank: number, w: BreakoutWeights) {
  const favourites = num(r.favourites)
  const reblogs = num(r.reblogs)
  const replies = num(r.replies)
  const text = r.content_text ?? ''
  return {
    rank,
    url: r.url ?? r.ap_id,
    ap_id: r.ap_id,
    actor_ap_id: r.actor_ap_id,
    published_at: r.published_at ? new Date(r.published_at).toISOString() : null,
    visibility: r.visibility,
    text: text.length > 280 ? `${text.slice(0, 279)}…` : text,
    favourites,
    reblogs,
    replies,
    score: round2(favourites * w.favourites + reblogs * w.reblogs + replies * w.replies),
    peak: {
      favourites: num(r.peak_favourites),
      reblogs: num(r.peak_reblogs),
      replies: num(r.peak_replies),
      score: round2(num(r.peak_score)),
    },
  }
}

export type SummaryRow = {
  posts_in_window: number | string
  posts_with_snapshot: number | string
  fav_mean: number | string | null; fav_median: number | string | null; fav_sum: number | string | null
  reb_mean: number | string | null; reb_median: number | string | null; reb_sum: number | string | null
  rep_mean: number | string | null; rep_median: number | string | null; rep_sum: number | string | null
  score_mean: number | string | null; score_median: number | string | null
}

/** The window's typical post. Means and medians are over sampled posts only. */
export function shapeSummary(r: SummaryRow | undefined) {
  const inWindow = num(r?.posts_in_window)
  const sampled = num(r?.posts_with_snapshot)
  const stat = (mean: unknown, median: unknown, sum?: unknown) => ({
    mean: round2(num(mean)),
    median: round2(num(median)),
    ...(sum === undefined ? {} : { sum: num(sum) }),
  })
  return {
    coverage: {
      posts_in_window: inWindow,
      posts_with_snapshot: sampled,
      pct: inWindow > 0 ? round2((sampled / inWindow) * 100) : 0,
    },
    per_post: {
      favourites: stat(r?.fav_mean, r?.fav_median, r?.fav_sum),
      reblogs: stat(r?.reb_mean, r?.reb_median, r?.reb_sum),
      replies: stat(r?.rep_mean, r?.rep_median, r?.rep_sum),
      score: stat(r?.score_mean, r?.score_median),
    },
  }
}

export async function getTopPosts(input: z.infer<typeof getTopPostsSchema>) {
  let actorApId: string | null = null
  if (input.actor_handle) {
    if (input.actor_handle.startsWith('http')) {
      actorApId = input.actor_handle
    } else {
      const actor = await resolveActorByHandle(input.actor_handle)
      if (!actor) return { error: `Could not resolve actor: ${input.actor_handle}` }
      actorApId = actor.apId
    }
  }

  const w = getBreakoutWeights()
  const db = getDb()

  const conds: SQL[] = [sql`o.deleted_at IS NULL`, sql`o.published_at IS NOT NULL`]
  if (actorApId) conds.push(sql`o.actor_ap_id = ${actorApId}`)
  if (input.object_types.length) {
    conds.push(sql`o.type IN (${sql.join(input.object_types.map((t) => sql`${t}`), sql`, `)})`)
  }
  if (input.exclude_replies) conds.push(sql`o.in_reply_to IS NULL`)
  // ISO strings cast to timestamptz, as in get_actor_engagement_trends: the driver
  // cannot bind a Date inside this LATERAL shape.
  if (input.from) conds.push(sql`o.published_at >= ${new Date(input.from).toISOString()}::timestamptz`)
  if (input.to) conds.push(sql`o.published_at <= ${new Date(input.to).toISOString()}::timestamptz`)
  if (input.since) conds.push(sql`o.published_at > ${new Date(input.since).toISOString()}::timestamptz`)
  const where = sql.join(conds, sql` AND `)

  const scoreOf = (p: string) =>
    sql.raw(`(${p}.favourites * ${Number(w.favourites)} + ${p}.reblogs * ${Number(w.reblogs)} + ${p}.replies * ${Number(w.replies)})`)

  // Each post with its latest counts and its peaks. LEFT JOIN so the summary can count
  // posts that were never sampled; the ranking keeps only sampled ones.
  const posts = sql`
    SELECT o.ap_id, o.url, o.actor_ap_id, o.published_at, o.content_text, o.visibility,
           latest.favourites, latest.reblogs, latest.replies,
           ${scoreOf('latest')} AS score,
           peak.peak_favourites, peak.peak_reblogs, peak.peak_replies, peak.peak_score
      FROM objects o
      LEFT JOIN LATERAL (
        SELECT es.favourites, es.reblogs, es.replies
          FROM engagement_snapshots es
         WHERE es.status_ap_id = o.ap_id
         ORDER BY es.sampled_at DESC
         LIMIT 1
      ) latest ON true
      LEFT JOIN LATERAL (
        SELECT max(es.favourites) AS peak_favourites,
               max(es.reblogs) AS peak_reblogs,
               max(es.replies) AS peak_replies,
               max(${scoreOf('es')}) AS peak_score
          FROM engagement_snapshots es
         WHERE es.status_ap_id = o.ap_id
      ) peak ON true
     WHERE ${where}
  `

  const rank = sql.raw(rankColumn(input.sort_by))
  const rows = [...await db.execute<TopPostRow>(sql`
    WITH p AS (${posts})
    SELECT * FROM p
     WHERE favourites IS NOT NULL
     ORDER BY ${rank} DESC, peak_score DESC, published_at DESC
     LIMIT ${input.limit}
  `)]

  const [summary] = [...await db.execute<SummaryRow>(sql`
    WITH p AS (${posts})
    SELECT count(*) AS posts_in_window,
           count(*) FILTER (WHERE favourites IS NOT NULL) AS posts_with_snapshot,
           avg(favourites) AS fav_mean, sum(favourites) AS fav_sum,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY favourites) AS fav_median,
           avg(reblogs) AS reb_mean, sum(reblogs) AS reb_sum,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY reblogs) AS reb_median,
           avg(replies) AS rep_mean, sum(replies) AS rep_sum,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY replies) AS rep_median,
           avg(score) AS score_mean,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY score) AS score_median
      FROM p
  `)]

  return {
    actor: input.actor_handle ?? null,
    actor_ap_id: actorApId,
    sort_by: input.sort_by,
    weights: w,
    ...shapeSummary(summary),
    posts: rows.map((r, i) => shapeTopPost(r, i + 1, w)),
  }
}
