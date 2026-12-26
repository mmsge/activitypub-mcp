import { z } from 'zod'
import { fetchTrackDurationS } from '../../lib/fetch-lastfm.js'
import { config } from '../../config.js'
import { fetchOwnedRecords, resetOwnedRecordsCache } from '../../lib/tekaren.js'
import { toOsloWallTime } from '../../lib/oslo-time.js'
import { looseRecord, splitSchema } from '../../lib/vinyl-loose.js'
import { overlaps, playsBetween, type PlaySpan } from '../../lib/vinyl-history.js'
import { sidesOf, type SideRecord } from '../../lib/vinyl-side.js'
import { startVinylSide, startVinylSideSchema, type StartVinylSideDeps } from './vinyl-side.js'

/**
 * A record that was played without being logged (ADR 0097): its sides, one after the other from
 * when the first one started. Each is an ordinary side start that is already over. Nothing is
 * written until every side has its tracks and its time.
 */

/** From the end of one side to the needle down on the next. */
export const FLIP_MS = 2 * 60_000

/**
 * Last.fm refuses a track older than about two weeks (`ignored` code 3). An hour short of
 * that, so a play on the edge does not go half way.
 */
export const LASTFM_REACH_MS = 14 * 24 * 60 * 60_000 - 60 * 60_000

export const logPastSidesSchema = z.object({
  tekaren_record_copy_id: z.number().int().refine((n) => n !== 0, 'must not be 0'),
  started_at: z.string().datetime({ offset: true }),
  /** Left out for the whole record. */
  sides: z.array(z.string().regex(/^[A-H]$/)).min(1).max(8).optional(),
  split: splitSchema.optional(),
  track_artists: startVinylSideSchema.shape.track_artists,
})
export type LogPastSidesInput = z.infer<typeof logPastSidesSchema>

export interface LogPastSidesDeps extends StartVinylSideDeps {
  playsBetween?: (from: Date, to: Date) => Promise<PlaySpan[]>
}

const clock = (iso: string | Date) => toOsloWallTime(new Date(iso)).slice(11)

export async function logPastSides(input: LogPastSidesInput, deps: LogPastSidesDeps = {}) {
  const now = deps.now ?? new Date()
  const copyId = input.tekaren_record_copy_id
  const first = new Date(input.started_at)
  const toLastfm = now.getTime() - first.getTime() < LASTFM_REACH_MS

  // Read once: every side is asked about twice.
  const loose = deps.loose ?? looseRecord
  let shelf: ReturnType<NonNullable<StartVinylSideDeps['ownedRecords']>> | undefined
  const ownedRecords = () => (shelf ??= (deps.ownedRecords ?? (() => { resetOwnedRecordsCache(); return fetchOwnedRecords() }))())
  const lengths = new Map<string, Promise<number | null>>()
  const trackLength = (artist: string, track: string) => {
    const key = JSON.stringify([artist, track])
    if (!lengths.has(key)) {
      lengths.set(key, deps.trackLength ? deps.trackLength(artist, track)
        : config.LASTFM_API_KEY ? fetchTrackDurationS(config.LASTFM_API_KEY, artist, track) : Promise.resolve(null))
    }
    return lengths.get(key)!
  }
  const sideDeps: StartVinylSideDeps = { ...deps, now, ownedRecords, trackLength, loose, past: { toLastfm } }

  // A side that cannot be named yet is asked for as A, which brings the bot's own question.
  const record = copyId < 0 ? await loose(copyId)
    : ((await ownedRecords()).records as SideRecord[]).find((r) => r.record_copy_id === copyId)
  const all = input.split ? Object.keys(input.split) : (record ? sidesOf(record) : null) ?? ['A']
  const sides = [...new Set(input.sides ?? all)].sort()

  const starts = []
  let at = first
  for (const side of sides) {
    if (at > now) return notOver(at)
    const start = {
      tekaren_record_copy_id: copyId, side, started_at: at.toISOString(), source: 'phone' as const,
      track_artists: input.track_artists, track_positions: input.split?.[side],
    }
    const plan = await startVinylSide({ ...start, preview: true }, sideDeps)
    if (plan.status !== 'preview' || !('ends_at' in plan)) return { ...plan, side }
    const endsAt = new Date(plan.ends_at)
    if (endsAt > now) return notOver(endsAt)
    starts.push({ start, copyId: plan.record.tekaren_record_copy_id, startedAt: at, endsAt })
    at = new Date(endsAt.getTime() + FLIP_MS)
  }

  const last = starts[starts.length - 1]
  const others = await (deps.playsBetween ?? playsBetween)(first, last.endsAt)
  for (const s of starts) {
    // The same side at the same time is this request sent again, and changes nothing.
    const same = (p: PlaySpan) => p.copyId === s.copyId && p.side === s.start.side && p.startedAt.getTime() === s.startedAt.getTime()
    const hit = others.find((p) => !same(p) && overlaps(s, p))
    if (hit) {
      return {
        status: 'overlaps',
        message: `${hit.album}${hit.side ? ` side ${hit.side}` : ''} is logged from ${clock(hit.startedAt)} to ${clock(hit.endsAt)}. Nothing was logged.`,
        other: { album: hit.album, side: hit.side, started_at: hit.startedAt.toISOString(), ends_at: hit.endsAt.toISOString() },
      }
    }
  }

  const playIds: string[] = []
  for (const { start } of starts) {
    const done = await startVinylSide(start, sideDeps)
    if (done.status !== 'queued' || !('play_id' in done)) return { ...done, side: start.side }
    playIds.push(done.play_id!)
  }
  return {
    status: 'logged',
    message: `${sides.length === 1 ? 'Side' : 'Sides'} ${sides.join(', ')}, ${clock(first)} to ${clock(last.endsAt)}.`,
    play_ids: playIds,
    sides,
    ends_at: last.endsAt.toISOString(),
    to_lastfm: toLastfm,
  }
}

function notOver(at: Date) {
  return { status: 'not_over', message: `The last side would not be over before ${clock(at)}. Nothing was logged.` }
}
