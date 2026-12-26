import { desc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { getDb } from '../db/client.js'
import { vinylStyli } from '../db/schema.js'
import { FALLBACK_LENGTH_S } from './vinyl-side.js'

/** How long the stylus has played, added up from the plays each time it is asked for (ADR 0098). */

/** A play logged without an end: a side, or a record of two. */
const UNKNOWN_SIDE_S = 20 * 60

/** A phone a little ahead of this clock is not in the future. */
const CLOCK_SLACK_MS = 5 * 60_000

export const fitStylusSchema = z.object({ fitted_at: z.string().datetime({ offset: true }) })
export const removeStylusSchema = z.object({ stylus_id: z.number().int().positive() })

async function newest() {
  const [row] = await getDb().select().from(vinylStyli).orderBy(desc(vinylStyli.fittedAt)).limit(1)
  return row ?? null
}

/**
 * The stylus on the turntable. The first one was new with the player and the log goes back to
 * then, so without a row every play counts, and `since` is the first of them.
 *
 * A side with a queue lasted until its last track that was not cut, and one that is on counts
 * up to now. Any other play has `ended_at`, which is a real end for a side logged afterwards
 * (ADR 0097) and else the start of the last track.
 */
export async function currentStylus(now: Date = new Date()) {
  const stylus = await newest()
  const at = sql`${now.toISOString()}::timestamptz`
  const [row] = await getDb().execute(sql`
    SELECT min(p.started_at) AS first, count(*)::int AS plays, coalesce(sum(greatest(0, extract(epoch FROM
      CASE
        WHEN q.play_id IS NOT NULL THEN least(coalesce(q.ends_at, p.started_at), ${at})
        WHEN p.ended_at IS NULL THEN p.started_at + make_interval(secs => CASE WHEN p.side IS NULL THEN ${2 * UNKNOWN_SIDE_S}::int ELSE ${UNKNOWN_SIDE_S}::int END)
        WHEN p.source = 'phone' THEN p.ended_at
        ELSE p.ended_at + make_interval(secs => ${FALLBACK_LENGTH_S}::int)
      END - p.started_at))), 0)::float8 AS seconds
    FROM vinyl_plays p
    LEFT JOIN (
      SELECT play_id, max(started_at + make_interval(secs => duration_s)) FILTER (WHERE status <> 'dropped') AS ends_at
      FROM vinyl_side_queue GROUP BY play_id
    ) q ON q.play_id = p.id
    WHERE p.started_at <= ${at} ${stylus ? sql`AND p.started_at >= ${stylus.fittedAt.toISOString()}::timestamptz` : sql``}`) as unknown as
    { first: string | Date | null; plays: number; seconds: number }[]
  const since = stylus?.fittedAt ?? (row.first === null ? null : new Date(row.first))
  return {
    /** Null for the stylus that came with the player. */
    stylus_id: stylus?.id ?? null,
    since: since?.toISOString() ?? null,
    plays: Number(row.plays),
    seconds: Math.round(Number(row.seconds)),
  }
}

/** A new stylus is on. The count starts over from then, and the same request again changes nothing. */
export async function fitStylus(fittedAt: Date, now: Date = new Date()) {
  if (fittedAt.getTime() > now.getTime() + CLOCK_SLACK_MS) return { status: 'stylus_in_future' as const }
  const on = await newest()
  if (on && fittedAt < on.fittedAt) return { status: 'stylus_too_early' as const, since: on.fittedAt.toISOString() }
  await getDb().insert(vinylStyli).values({ fittedAt }).onConflictDoNothing()
  return { status: 'stylus_fitted' as const }
}

/** Take back a change that was wrong. Its plays count for the stylus before it again. */
export async function removeStylus(id: number) {
  const gone = await getDb().delete(vinylStyli).where(eq(vinylStyli.id, id)).returning({ id: vinylStyli.id })
  return { status: gone.length > 0 ? 'stylus_removed' as const : 'stylus_not_found' as const }
}
