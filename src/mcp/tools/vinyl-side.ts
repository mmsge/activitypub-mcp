import { z } from 'zod'
import { config } from '../../config.js'
import { fetchOwnedRecords, resetOwnedRecordsCache, type OwnedRecordsResult } from '../../lib/tekaren.js'
import { fetchTrackDurationS } from '../../lib/fetch-lastfm.js'
import { writeCredentialsFrom } from '../../lib/lastfm-write.js'
import { toOsloWallTime } from '../../lib/oslo-time.js'
import {
  activeSide, applyCut, archivedTrackArtists, lastSideRecord, queueSide, type ActiveSide, type NewQueueRow,
} from '../../lib/vinyl-side-store.js'
import {
  cutPlan, findRecord, isCompilation, placeArtists, resolveStart, scheduleSide, scrobbleArtist, sideTracks, sidesOf,
  splitAsTracklist, startFromEnd, RECENT_RECORD_MS, type ArchivedTrackArtist, type SideRecord, type SideTrack,
} from '../../lib/vinyl-side.js'
import { looseRecord } from '../../lib/vinyl-loose.js'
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
  tekaren_record_copy_id: z.number().int().refine((n) => n !== 0, 'must not be 0').optional()
    .describe('The Tekaren record copy, when known (from an earlier answer, get_vinyl_shelf, or a candidate list). Negative for a remembered record that is not on the shelf (ADR 0095). Wins over record.'),
  side: z.string().trim().regex(/^[A-Ha-h]$/).transform((s) => s.toUpperCase())
    .describe('The side: A, B, C or D.'),
  started_at: z.string().datetime({ offset: true }).optional()
    .describe('When the needle went down, if Markus said a time ("at 14:05"). ISO datetime with offset.'),
  minutes_ago: z.number().min(0).max(180).optional()
    .describe('How long ago the side started, if Markus said so ("ten minutes ago"). Omit both for now, minus 20 seconds for the arm.'),
  track_positions: z.array(z.number().int().positive()).min(1).max(40).optional()
    .describe('The record positions (1-based, from a needs_split answer) on this side, in order, when Markus has just confirmed a split. Prefer saving the split to Tekaren first.'),
  track_artists: z.array(z.object({
    position: z.number().int().positive(),
    artist: z.string().trim().min(1).max(300),
  })).min(1).max(40).optional()
    .describe('Only for a compilation («Various Artists»), after a needs_artists answer: the artist of each track the archive could not place, by record position, as Markus named them. Spell them the way Last.fm does.'),
  finished: z.boolean().optional()
    .describe('The side is already over ("just finished side A"): it is stamped backwards from when it ended, and every track goes out at once.'),
  finished_minutes_ago: z.number().min(0).max(180).optional()
    .describe('With finished: how long ago the side ended. Default now.'),
  preview: z.boolean().optional()
    .describe('Answer with the side and its timestamps without logging or queueing anything.'),
  source: z.enum(VINYL_SIDE_SOURCES).default('chat')
    .describe("'chat' from Claude, 'phone' from the phone page."),
})

/** The base shape is what MCP lists; this adds the checks across fields. */
export const startVinylSideCheckedSchema = startVinylSideSchema.refine(
  (v) => !(v.finished && (v.started_at || v.minutes_ago !== undefined)),
  { message: 'with finished, say when it ended (finished_minutes_ago), not when it started', path: ['finished'] },
).refine((v) => v.finished || v.finished_minutes_ago === undefined, {
  message: 'finished_minutes_ago needs finished', path: ['finished_minutes_ago'],
})

export type StartVinylSideInput = z.infer<typeof startVinylSideSchema>

/** A second start of the same side this soon after the first is a double tap, not a restart. */
export const DOUBLE_START_MS = 2 * 60_000

export interface StartVinylSideDeps {
  now?: Date
  ownedRecords?: () => Promise<OwnedRecordsResult>
  trackLength?: (artist: string, track: string) => Promise<number | null>
  logPlay?: (input: LogVinylPlayInput) => Promise<{ logged: { id: string } }>
  queue?: (playId: string, rows: NewQueueRow[]) => Promise<number>
  lastRecord?: (since: Date) => Promise<{ copyId: number } | null>
  canWrite?: () => boolean
  active?: (playId?: string) => Promise<ActiveSide | null>
  cut?: typeof applyCut
  archive?: (titles: string[]) => Promise<ArchivedTrackArtist[]>
  /** A remembered record by its negative id (ADR 0095). */
  loose?: (copyId: number) => Promise<SideRecord | null>
  /**
   * A side played earlier (ADR 0097), whose times the caller has checked: any age is fine and
   * the side that is on now is left alone. Without `toLastfm` only the play is logged.
   */
  past?: { toLastfm: boolean }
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
  artistOf: (t: SideTrack) => string | null,
  trackLength: (artist: string, track: string) => Promise<number | null>,
): Promise<Map<number, number>> {
  const out = new Map<number, number>()
  for (const t of tracks) {
    const artist = artistOf(t)
    if (t.lengthS || !artist) continue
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
  const active = deps.active ?? activeSide
  const cut = deps.cut ?? applyCut
  const archive = deps.archive ?? archivedTrackArtists
  const loose = deps.loose ?? looseRecord

  const toLastfm = deps.past?.toLastfm ?? true
  if (!input.preview && toLastfm && !canWrite()) {
    return {
      status: 'not_configured',
      message: 'Last.fm write access is not set up: LASTFM_API_KEY, LASTFM_SHARED_SECRET and LASTFM_SESSION_KEY must all be in /srv/bot/.env (ADR 0085). Nothing was logged.',
    }
  }

  // A finished side is placed once its length is known; until then, check its end.
  const endedAt = input.finished ? new Date(now.getTime() - (input.finished_minutes_ago ?? 0) * 60_000) : null
  const start = endedAt
    ? resolveStart({ startedAt: endedAt.toISOString(), now })
    : resolveStart({ startedAt: input.started_at, minutesAgo: input.minutes_ago, now, past: deps.past !== undefined })
  if (!start.ok) return { status: 'bad_start', message: start.error }

  // Which record. "Side B" with no name is the one started last, on the shelf or not.
  const named = input.tekaren_record_copy_id !== undefined || input.record !== undefined
  const latest = named ? null : await lastRecord(new Date(now.getTime() - RECENT_RECORD_MS))
  let copyId = input.tekaren_record_copy_id ?? latest?.copyId
  let record: SideRecord | undefined
  if (copyId !== undefined && copyId < 0) {
    const found = await loose(copyId)
    if (!found) return { status: 'not_found', message: `No remembered record with id ${copyId}.` }
    // Added to the shelf since: then the shelf's copy is the record.
    if (found.record_copy_id < 0) record = found
    else copyId = found.record_copy_id
  }
  if (!record) {
    const shelf = await ownedRecords()
    const records = shelf.records as SideRecord[]
    if (records.length === 0) {
      return { status: 'tekaren_unavailable', message: shelf.error ?? 'The Tekaren shelf is empty.' }
    }
    if (copyId !== undefined) {
      record = records.find((r) => r.record_copy_id === copyId)
      if (!record && named) return { status: 'not_found', message: `No owned record with copy id ${copyId}.` }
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
    }
    if (!record) {
      return { status: 'need_record', message: 'No record was started in the last two hours. Ask Markus which record.' }
    }
  }
  const onShelf = record.record_copy_id > 0

  // Who each track is by: the sleeve's artist, or on a compilation each track's own (ADR 0089).
  const compilation = isCompilation(record)
  const artist = scrobbleArtist(record)
  if (!artist && !compilation) {
    return {
      status: 'no_artist',
      record: recordSummary(record),
      message: 'Tekaren has no artist for this record, so its tracks cannot be scrobbled. Add one in Tekaren. Nothing was logged.',
    }
  }
  const all = record.tracks.map((t, i) => ({ position: t.position ?? i + 1, number: t.number, title: t.title, lengthS: t.length_s ?? null }))
  const given = new Map((input.track_artists ?? []).map((g) => [g.position, g.artist]))
  const placed = compilation ? placeArtists(record, all, await archive(all.map((t) => t.title))) : new Map<number, string>()
  const artistOf = (t: SideTrack): string | null => artist ?? given.get(t.position) ?? placed.get(t.position) ?? null

  // Which tracks.
  let side = sideTracks(record, input.side, input.track_positions)
  if (side.kind === 'needs_split') {
    side = sideTracks(record, input.side, undefined, await lengthsFor(all, artistOf, trackLength))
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
      message: `Tekaren does not say which tracks are on which side. Ask Markus to confirm this split (e.g. "side A is tracks ${proposal.A?.[0]} to ${proposal.A?.at(-1)}, right?"). ${onShelf
        ? `When he does, save it with Tekaren set_record_tracks (record_copy_id ${record.record_copy_id}, tracks: tracklist_lines), then call start_vinyl_side again. To start before saving, pass track_positions.`
        : 'When he does, call start_vinyl_side again with track_positions. This record is not on the shelf, so there is nothing to save in Tekaren.'} Nothing was logged.`,
      proposal,
      tracklist_lines: splitAsTracklist(record, proposal),
      tracks: record.tracks.map((t, i) => ({ position: t.position ?? i + 1, number: t.number, title: t.title, length_s: t.length_s ?? null })),
    }
  }

  // A compilation track the archive has never seen on this album is a question, never a guess.
  const unplaced = side.tracks.filter((t) => !artistOf(t))
  if (unplaced.length > 0) {
    return {
      status: 'needs_artists',
      record: recordSummary(record),
      side: input.side,
      message: `${record.title} is a compilation, and the archive has never scrobbled ${unplaced.length === 1 ? 'this track' : 'these tracks'} on that album, so the artist is not known. Ask Markus who ${unplaced.length === 1 ? 'it is' : 'they are'} by, then call again with track_artists (and the same track_positions, if any). Nothing was logged.`,
      unplaced: unplaced.map((t) => ({ position: t.position, number: t.number, title: t.title })),
      placed: side.tracks.filter((t) => artistOf(t)).map((t) => ({ position: t.position, title: t.title, artist: artistOf(t) })),
    }
  }

  // When.
  const lengths = await lengthsFor(side.tracks, artistOf, trackLength)
  let startedAt = start.startedAt
  if (endedAt) {
    startedAt = startFromEnd(scheduleSide(side.tracks, endedAt, lengths).map((t) => t.durationS), endedAt)
    const placed = resolveStart({ startedAt: startedAt.toISOString(), now })
    if (!placed.ok) return { status: 'bad_start', message: `the side would have started ${placed.error.replace(/^a side /, '')}` }
  }
  const scheduled = scheduleSide(side.tracks, startedAt, lengths)
  const last = scheduled[scheduled.length - 1]
  const endsAt = new Date(last.startedAt.getTime() + last.durationS * 1000)
  const fallback = scheduled.filter((t) => t.lengthSource === 'fallback').length
  const album = record.album_title || record.title
  const answer = {
    record: recordSummary(record),
    side: input.side,
    tracks_from: side.from,
    started_at: startedAt.toISOString(),
    started_local: clock(startedAt),
    ends_at: endsAt.toISOString(),
    ends_local: clock(endsAt),
    tracks: scheduled.map((t) => ({
      position: t.position, number: t.number, title: t.title,
      ...(compilation ? { artist: artistOf(t) } : {}),
      starts_at: t.startedAt.toISOString(), starts_local: clock(t.startedAt),
      length_s: t.durationS, length_source: t.lengthSource,
    })),
    fallback_lengths: fallback,
    ...(fallback > 0 ? { length_note: `${fallback} track(s) have no known length and are timed at 3:30, so later stamps may be a little off.` } : {}),
  }
  if (input.preview) return { status: 'preview', ...answer }

  // One turntable, one side at a time: a side still going out is about to be overtaken.
  const running = deps.past ? null : await active()
  let cutPrevious: Awaited<ReturnType<typeof stopAt>> | null = null
  if (running) {
    const sameSide = running.copyId === record.record_copy_id && running.side === input.side
    if (sameSide && endedAt) {
      // "Just finished side A" while side A is still going out: it ended now, that is all.
      const stopped = await stopAt(running, endedAt, cut)
      return { status: 'finished', message: `Side ${input.side} of ${record.title} was already going out; it is now cut at ${clock(endedAt)}.`, ...stopped }
    }
    if (sameSide && Math.abs(startedAt.getTime() - running.startedAt.getTime()) < DOUBLE_START_MS) {
      return {
        status: 'already_started', play_id: running.playId,
        message: `Side ${input.side} of ${record.title} was started at ${clock(running.startedAt)} and is still going out. Nothing changed.`,
      }
    }
    cutPrevious = await stopAt(running, startedAt, cut)
  }

  const { logged } = await logPlay({
    artist: artist ?? record.artist!.trim(), album, started_at: startedAt.toISOString(), source: input.source,
    side: input.side,
    ...(toLastfm ? {} : { ended_at: last.startedAt.toISOString() }),
    ...(onShelf ? { tekaren_record_copy_id: record.record_copy_id } : { loose_record_id: -record.record_copy_id }),
  })
  const queued = !toLastfm ? 0 : await queue(logged.id, scheduled.map((t) => ({
    position: t.position, trackNumber: t.number, artistName: artistOf(t)!, trackName: t.title, albumName: album,
    albumArtist: compilation ? record.artist!.trim() : null,
    startedAt: t.startedAt, durationS: t.durationS, lengthSource: t.lengthSource,
  })))
  return {
    status: 'queued',
    play_id: logged.id,
    queued,
    message: endedAt
      ? `Side ${input.side} of ${record.title} is logged as vinyl, ${clock(startedAt)} to ${clock(endsAt)}. Its tracks go to Last.fm within a minute.`
      : `Side ${input.side} of ${record.title} is logged as vinyl. Each track goes to Last.fm when it ends; the last at about ${clock(endsAt)}.`,
    ...(cutPrevious ? { cut_previous: cutPrevious } : {}),
    ...answer,
  }
}

/** Cut a running side at `at` and say what that did. */
async function stopAt(running: ActiveSide, at: Date, cut: typeof applyCut) {
  const plan = cutPlan(running.queued, at)
  await cut(plan, at)
  const byId = new Map(running.queued.map((q) => [q.id, q]))
  const kept = running.queued.filter((q) => !plan.some((p) => p.id === q.id && p.action === 'drop'))
  return {
    play_id: running.playId,
    album: running.albumName,
    side: running.side,
    cut_at: at.toISOString(),
    cut_local: clock(at),
    kept: kept.map((q) => q.trackName),
    dropped: plan.filter((p) => p.action === 'drop').map((p) => byId.get(p.id)!.trackName),
  }
}

// ---- stop_vinyl_side (ADR 0087) ------------------------------------------------------

export const stopVinylSideSchema = z.object({
  play_id: z.string().uuid().optional()
    .describe('The play to stop, from a start_vinyl_side answer. Omit for the side still going out.'),
  at: z.string().datetime({ offset: true }).optional()
    .describe('When the needle came up, if Markus said a time. ISO datetime with offset.'),
  minutes_ago: z.number().min(0).max(180).optional()
    .describe('How long ago the needle came up. Omit both for now.'),
})

export type StopVinylSideInput = z.infer<typeof stopVinylSideSchema>

export async function stopVinylSide(
  input: StopVinylSideInput,
  deps: { now?: Date; active?: (playId?: string) => Promise<ActiveSide | null>; cut?: typeof applyCut } = {},
) {
  const now = deps.now ?? new Date()
  const at = input.at ? new Date(input.at) : new Date(now.getTime() - (input.minutes_ago ?? 0) * 60_000)
  if (at.getTime() > now.getTime() + 60_000) return { status: 'bad_stop', message: 'a side cannot stop in the future' }
  const running = await (deps.active ?? activeSide)(input.play_id)
  if (!running || running.queued.length === 0) {
    return { status: 'nothing_playing', message: 'No side is going out to Last.fm right now. Nothing changed.' }
  }
  if (at < running.startedAt) {
    return { status: 'bad_stop', message: `That is before the side started (${clock(running.startedAt)}). To take the play back, use delete_vinyl_play.` }
  }
  if (cutPlan(running.queued, at).length === 0) {
    return {
      status: 'already_over', play_id: running.playId,
      message: `Every track of side ${running.side ?? ''} had finished by then; ${running.queued.length} still go to Last.fm. Nothing changed.`,
    }
  }
  const stopped = await stopAt(running, at, deps.cut ?? applyCut)
  return {
    status: 'stopped',
    message: stopped.kept.length
      ? `Stopped at ${stopped.cut_local}. ${stopped.kept.length} track(s) still go to Last.fm; ${stopped.dropped.length} dropped.`
      : `Stopped at ${stopped.cut_local}. ${stopped.dropped.length} track(s) dropped; nothing more goes to Last.fm.`,
    ...stopped,
  }
}
