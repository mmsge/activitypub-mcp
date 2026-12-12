import { z } from 'zod'
import { config } from '../../config.js'
import { fetchOwnedRecords, resetOwnedRecordsCache, type OwnedRecordsResult } from '../../lib/tekaren.js'
import { fetchTrackDurationS } from '../../lib/fetch-lastfm.js'
import { writeCredentialsFrom } from '../../lib/lastfm-write.js'
import { toOsloWallTime } from '../../lib/oslo-time.js'
import { lastSideRecord, queueSide, type NewQueueRow } from '../../lib/vinyl-side-store.js'
import {
  findRecord, resolveStart, scheduleSide, scrobbleArtist, sideTracks, sidesOf, splitAsTracklist,
  RECENT_RECORD_MS, type SideRecord, type SideTrack,
} from '../../lib/vinyl-side.js'
import { logVinylPlay, type LogVinylPlayInput } from './vinyl-plays.js'

/**
 * `start_vinyl_side` and `POST /vinyl/sides` (ADR 0086): "started side A of Florescence".
 *
 * Finds the record on the Tekaren shelf, takes the side's tracks from its split, stamps each
 * track with when it starts, logs the vinyl play at once, and queues the tracks. The queue
 * worker (`jobs/vinyl-side-queue.ts`) sends each to Last.fm once it has played out.
 *
 * Every answer has a `status`. Only `queued` (and `preview`) changed or would change
 * anything; every other status is a question for Markus or a reason, and wrote nothing.
 */

export const VINYL_SIDE_SOURCES = ['chat', 'phone'] as const

export const startVinylSideSchema = z.object({
  record: z.string().trim().min(1).max(300).optional()
    .describe('The record as Markus said it: a title, or artist and title ("Florescence", "joni blue"). Omit for the record started last, if within two hours.'),
  tekaren_record_copy_id: z.number().int().positive().optional()
    .describe('The Tekaren record copy, when known (from an earlier answer, get_vinyl_shelf, or a candidate list). Wins over record.'),
  side: z.string().trim().regex(/^[A-Ha-h]$/).transform((s) => s.toUpperCase())
    .describe('The side: A, B, C or D.'),
  started_at: z.string().datetime({ offset: true }).optional()
    .describe('When the needle went down, if Markus said a time ("at 14:05"). ISO datetime with offset.'),
  minutes_ago: z.number().min(0).max(180).optional()
    .describe('How long ago the side started, if Markus said so ("ten minutes ago"). Omit both for now, minus 20 seconds for the arm.'),
  track_positions: z.array(z.number().int().positive()).min(1).max(40).optional()
    .describe('The record positions (1-based, from a needs_split answer) on this side, in order, when Markus has just confirmed a split. Prefer saving the split to Tekaren first.'),
  preview: z.boolean().optional()
    .describe('Answer with the side and its timestamps without logging or queueing anything.'),
  source: z.enum(VINYL_SIDE_SOURCES).default('chat')
    .describe("'chat' from Claude, 'phone' from the phone page."),
})

export type StartVinylSideInput = z.infer<typeof startVinylSideSchema>

export interface StartVinylSideDeps {
  now?: Date
  ownedRecords?: () => Promise<OwnedRecordsResult>
  trackLength?: (artist: string, track: string) => Promise<number | null>
  logPlay?: (input: LogVinylPlayInput) => Promise<{ logged: { id: string } }>
  queue?: (playId: string, rows: NewQueueRow[]) => Promise<number>
  lastRecord?: (since: Date) => Promise<{ copyId: number } | null>
  canWrite?: () => boolean
}

function recordSummary(r: SideRecord) {
  return {
    tekaren_record_copy_id: r.record_copy_id,
    title: r.title,
    artist: r.artist,
    format: r.format,
    sides: sidesOf(r),
    tracklist_source: r.tracklist_source ?? null,
  }
}

function clock(d: Date): string {
  return toOsloWallTime(d).slice(11)
}

async function lengthsFor(
  tracks: SideTrack[],
  artist: string,
  trackLength: (artist: string, track: string) => Promise<number | null>,
): Promise<Map<number, number>> {
  const out = new Map<number, number>()
  for (const t of tracks) {
    if (t.lengthS) continue
    const len = await trackLength(artist, t.title)
    if (len) out.set(t.position, len)
  }
  return out
}

export async function startVinylSide(input: StartVinylSideInput, deps: StartVinylSideDeps = {}) {
  const now = deps.now ?? new Date()
  const canWrite = deps.canWrite ?? (() => writeCredentialsFrom(config) !== null)
  const ownedRecords = deps.ownedRecords ?? (() => { resetOwnedRecordsCache(); return fetchOwnedRecords() })
  const trackLength = deps.trackLength ?? ((artist: string, track: string) =>
    config.LASTFM_API_KEY ? fetchTrackDurationS(config.LASTFM_API_KEY, artist, track) : Promise.resolve(null))
  const logPlay = deps.logPlay ?? logVinylPlay
  const queue = deps.queue ?? queueSide
  const lastRecord = deps.lastRecord ?? lastSideRecord

  if (!input.preview && !canWrite()) {
    return {
      status: 'not_configured',
      message: 'Last.fm write access is not set up: LASTFM_API_KEY, LASTFM_SHARED_SECRET and LASTFM_SESSION_KEY must all be in /srv/bot/.env (ADR 0085). Nothing was logged.',
    }
  }

  const start = resolveStart({ startedAt: input.started_at, minutesAgo: input.minutes_ago, now })
  if (!start.ok) return { status: 'bad_start', message: start.error }

  const shelf = await ownedRecords()
  const records = shelf.records as SideRecord[]
  if (records.length === 0) {
    return { status: 'tekaren_unavailable', message: shelf.error ?? 'The Tekaren shelf is empty.' }
  }

  // Which record.
  let record: SideRecord | undefined
  if (input.tekaren_record_copy_id) {
    record = records.find((r) => r.record_copy_id === input.tekaren_record_copy_id)
    if (!record) return { status: 'not_found', message: `No owned record with copy id ${input.tekaren_record_copy_id}.` }
  } else if (input.record) {
    const match = findRecord(records, input.record)
    if (match.kind === 'none') return { status: 'not_found', message: `No owned record matches "${input.record}".` }
    if (match.kind === 'many') {
      return {
        status: 'ambiguous',
        message: 'More than one owned record matches. Ask Markus which, then call again with tekaren_record_copy_id.',
        candidates: match.records.slice(0, 10).map(recordSummary),
      }
    }
    record = match.record
  } else {
    const last = await lastRecord(new Date(now.getTime() - RECENT_RECORD_MS))
    record = last ? records.find((r) => r.record_copy_id === last.copyId) : undefined
    if (!record) {
      return { status: 'need_record', message: 'No record was started in the last two hours. Ask Markus which record.' }
    }
  }

  const artist = scrobbleArtist(record)
  if (!artist) {
    return {
      status: 'no_artist',
      record: recordSummary(record),
      message: 'The record has no single artist (a compilation), so its tracks cannot be scrobbled under one. Nothing was logged.',
    }
  }

  // Which tracks.
  let side = sideTracks(record, input.side, input.track_positions)
  if (side.kind === 'needs_split') {
    const all = record.tracks.map((t, i) => ({ position: t.position ?? i + 1, number: t.number, title: t.title, lengthS: t.length_s ?? null }))
    side = sideTracks(record, input.side, undefined, await lengthsFor(all, artist, trackLength))
  }
  if (side.kind === 'no_tracklist') {
    return { status: 'no_tracklist', record: recordSummary(record), message: 'Tekaren has no tracklist for this record. Pin its pressing or type the sleeve in with Tekaren set_record_tracks.' }
  }
  if (side.kind === 'no_such_side') {
    return { status: 'no_such_side', record: recordSummary(record), message: `This record has sides ${side.sides.join(', ')}.` }
  }
  if (side.kind === 'unknown_positions') {
    return { status: 'unknown_positions', record: recordSummary(record), message: `No track at position ${side.positions.join(', ')}.` }
  }
  if (side.kind === 'needs_split') {
    const proposal = side.proposal
    return {
      status: 'needs_split',
      record: recordSummary(record),
      message: `Tekaren does not say which tracks are on which side. Ask Markus to confirm this split (e.g. "side A is tracks ${proposal.A?.[0]} to ${proposal.A?.at(-1)}, right?"). When he does, save it with Tekaren set_record_tracks (record_copy_id ${record.record_copy_id}, tracks: tracklist_lines), then call start_vinyl_side again. To start before saving, pass track_positions. Nothing was logged.`,
      proposal,
      tracklist_lines: splitAsTracklist(record, proposal),
      tracks: record.tracks.map((t, i) => ({ position: t.position ?? i + 1, number: t.number, title: t.title, length_s: t.length_s ?? null })),
    }
  }

  // When.
  const lengths = await lengthsFor(side.tracks, artist, trackLength)
  const scheduled = scheduleSide(side.tracks, start.startedAt, lengths)
  const last = scheduled[scheduled.length - 1]
  const endsAt = new Date(last.startedAt.getTime() + last.durationS * 1000)
  const fallback = scheduled.filter((t) => t.lengthSource === 'fallback').length
  const album = record.album_title || record.title
  const answer = {
    record: recordSummary(record),
    side: input.side,
    tracks_from: side.from,
    started_at: start.startedAt.toISOString(),
    started_local: clock(start.startedAt),
    ends_at: endsAt.toISOString(),
    ends_local: clock(endsAt),
    tracks: scheduled.map((t) => ({
      position: t.position, number: t.number, title: t.title,
      starts_at: t.startedAt.toISOString(), starts_local: clock(t.startedAt),
      length_s: t.durationS, length_source: t.lengthSource,
    })),
    fallback_lengths: fallback,
    ...(fallback > 0 ? { length_note: `${fallback} track(s) have no known length and are timed at 3:30, so later stamps may be a little off.` } : {}),
  }
  if (input.preview) return { status: 'preview', ...answer }

  const { logged } = await logPlay({
    artist, album, started_at: start.startedAt.toISOString(), source: input.source,
    side: input.side, tekaren_record_copy_id: record.record_copy_id,
  })
  const queued = await queue(logged.id, scheduled.map((t) => ({
    position: t.position, trackNumber: t.number, artistName: artist, trackName: t.title, albumName: album,
    startedAt: t.startedAt, durationS: t.durationS, lengthSource: t.lengthSource,
  })))
  return {
    status: 'queued',
    play_id: logged.id,
    queued,
    message: `Side ${input.side} of ${record.title} is logged as vinyl. Each track goes to Last.fm when it ends; the last at about ${clock(endsAt)}.`,
    ...answer,
  }
}
