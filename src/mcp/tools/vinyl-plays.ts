import { z } from 'zod'
import { getDb } from '../../db/client.js'
import { vinylPlays, scrobbles } from '../../db/schema.js'
import { findAlbumRuns, findOwnedRuns, findSearchRuns, recordFor, recordForAlbumRun, type OwnedRecord } from '../../lib/vinyl-candidates.js'
import { fetchOwnedRecords, type OwnedRecordsResult } from '../../lib/tekaren.js'
import { and, asc, desc, eq, gte, ilike, lte, or, type SQL } from 'drizzle-orm'
import { membersOf, setPlayCopy } from '../../lib/vinyl-play-store.js'
import { countPlays, sameAlbum } from '../../lib/vinyl-play-tracks.js'
import { notifyMsgeDebounced } from '../../lib/msge-webhook.js'
import { looseRows } from '../../lib/vinyl-loose.js'

/**
 * Vinyl plays (ADR 0079): which runs of plays were a record on the turntable.
 *
 * Three tools share this module. `get_vinyl_plays` reads, `log_vinyl_play` writes one play
 * (an upsert on artist + album + start, so logging the same play twice corrects it), and
 * `delete_vinyl_play` removes one by id. The `POST /vinyl/plays` route the NFC link will
 * call goes through `logVinylPlay` too, so every way in writes the same row.
 */

export const VINYL_SOURCES = ['scrobble_match', 'nfc', 'manual', 'chat', 'phone'] as const

/**
 * The link Finale (Android) opens on the album's page. Both values are the Last.fm
 * spellings, URL-encoded the way URLSearchParams does it (space as `+`), which Finale
 * decodes. Kept here so the sticker writer and this archive agree on one form.
 */
export function finaleAlbumUrl(artist: string, album: string): string {
  const q = new URLSearchParams({ name: album, artist })
  return `finale://album?${q.toString()}`
}

// ---- log_vinyl_play --------------------------------------------------------

export const logVinylPlayBaseSchema = z.object({
  artist: z.string().trim().min(1).max(500)
    .describe('Album artist exactly as Last.fm spells it (the `artist` of the Finale album link).'),
  album: z.string().trim().min(1).max(500)
    .describe('Album title exactly as Last.fm spells it (the `name` of the Finale album link).'),
  started_at: z.string().datetime({ offset: true })
    .describe('When the needle went down: the first track\'s scrobble time, or the moment of the tap. ISO datetime with offset.'),
  ended_at: z.string().datetime({ offset: true }).optional()
    .describe('The last thing known about the end, e.g. the start of the last scrobbled track. Omit when unknown.'),
  source: z.enum(VINYL_SOURCES).default('manual')
    .describe("'scrobble_match' (found afterwards in the scrobbles), 'nfc' (a sleeve tap), 'manual', or 'chat'/'phone' (a side started with start_vinyl_side, ADR 0086)."),
  side: z.string().trim().regex(/^[A-Z]$/).optional()
    .describe('One side only (A, B, C…). Omit for the whole record.'),
  tekaren_record_copy_id: z.number().int().positive().optional()
    .describe('The record copy in Tekaren, when known.'),
  note: z.string().trim().max(2000).optional(),
})

export const logVinylPlaySchema = logVinylPlayBaseSchema.refine((v) => !v.ended_at || Date.parse(v.ended_at) >= Date.parse(v.started_at), {
  message: 'ended_at must not be before started_at',
  path: ['ended_at'],
})

/** `loose_record_id` is only ever set by a side start (ADR 0095), so it is not in the schema. */
export type LogVinylPlayInput = z.infer<typeof logVinylPlaySchema> & { loose_record_id?: number }

/** The row a writer stores, separated from the database so it can be tested on its own. */
export function vinylPlayRow(input: LogVinylPlayInput) {
  return {
    artistName: input.artist,
    albumName: input.album,
    startedAt: new Date(input.started_at),
    endedAt: input.ended_at ? new Date(input.ended_at) : null,
    source: input.source,
    side: input.side ?? null,
    tekarenRecordCopyId: input.tekaren_record_copy_id ?? null,
    looseRecordId: input.loose_record_id ?? null,
    note: input.note ?? null,
  }
}

type VinylPlayRecord = typeof vinylPlays.$inferSelect

function present(row: VinylPlayRecord, scrobbleCount?: number) {
  return {
    id: row.id,
    artist: row.artistName,
    album: row.albumName,
    started_at: row.startedAt.toISOString(),
    ended_at: row.endedAt ? row.endedAt.toISOString() : null,
    source: row.source,
    side: row.side,
    tekaren_record_copy_id: row.tekarenRecordCopyId,
    note: row.note,
    finale_url: finaleAlbumUrl(row.artistName, row.albumName),
    ...(scrobbleCount !== undefined ? { scrobble_count: scrobbleCount } : {}),
  }
}

export async function logVinylPlay(input: LogVinylPlayInput) {
  const db = getDb()
  const row = vinylPlayRow(input)
  const [stored] = await db
    .insert(vinylPlays)
    .values(row)
    .onConflictDoUpdate({
      target: [vinylPlays.artistName, vinylPlays.albumName, vinylPlays.startedAt],
      set: {
        endedAt: row.endedAt,
        source: row.source,
        side: row.side,
        tekarenRecordCopyId: row.tekarenRecordCopyId,
        // Correcting a play by hand says nothing about this, so it stays.
        ...(row.looseRecordId !== null ? { looseRecordId: row.looseRecordId } : {}),
        note: row.note,
      },
    })
    .returning()
  // msge.no's /lyttar/plater shows it within seconds, not at its next half-hourly read (ADR 0091).
  notifyMsgeDebounced('plate')
  return { logged: present(stored) }
}

// ---- delete_vinyl_play -----------------------------------------------------

export const deleteVinylPlaySchema = z.object({
  id: z.string().uuid().describe('The play\'s id, from get_vinyl_plays.'),
})

export async function deleteVinylPlay(input: z.infer<typeof deleteVinylPlaySchema>) {
  const db = getDb()
  const [gone] = await db.delete(vinylPlays).where(eq(vinylPlays.id, input.id)).returning()
  if (!gone) return { error: `No vinyl play with id ${input.id}` }
  notifyMsgeDebounced('plate')
  return { deleted: present(gone) }
}

// ---- set_vinyl_play_copy ---------------------------------------------------

export const setVinylPlayCopySchema = z.object({
  id: z.string().uuid().describe('The play\'s id, from get_vinyl_plays.'),
  tekaren_record_copy_id: z.number().int().positive().nullable()
    .describe('The Tekaren record copy the play was of (get_vinyl_shelf lists them), or null to clear it.'),
})

/**
 * Link one play to its Tekaren copy, changing nothing else on it (ADR 0084). log_vinyl_play
 * could do it as a re-log, but that rewrites side, note and end as well.
 */
export async function setVinylPlayCopy(
  input: z.infer<typeof setVinylPlayCopySchema>,
  deps: { ownedRecords: () => Promise<OwnedRecordsResult> } = { ownedRecords: () => fetchOwnedRecords() },
) {
  const copy = input.tekaren_record_copy_id
  let warning: string | null = null
  if (copy != null) {
    const owned = await deps.ownedRecords()
    if (owned.error) warning = `Kunne ikkje sjekka hylla: ${owned.error}`
    else if (!owned.records.some((r) => r.record_copy_id === copy)) warning = `Tekaren #${copy} er ikkje blant platene som er eigde no.`
  }
  const done = await setPlayCopy(input.id, copy)
  if (!done.ok) return { error: done.message }
  const [row] = await getDb().select().from(vinylPlays).where(eq(vinylPlays.id, input.id))
  return { updated: row ? present(row) : null, message: done.message, warning }
}

// ---- get_vinyl_plays -------------------------------------------------------

export const getVinylPlaysSchema = z.object({
  artist: z.string().optional().describe('Filter by artist (case-insensitive, partial match)'),
  album: z.string().optional().describe('Filter by album (case-insensitive, partial match)'),
  from: z.string().optional().describe('Only plays started at or after this ISO datetime'),
  to: z.string().optional().describe('Only plays started at or before this ISO datetime'),
  source: z.enum(VINYL_SOURCES).optional(),
  sort_order: z.enum(['asc', 'desc']).default('desc'),
  limit: z.number().int().min(1).max(200).default(50),
  include_scrobbles: z.boolean().default(false)
    .describe('Also return each play\'s scrobbles in play order (track, artist, album tag, played_at, attached, missing). Off by default, so the usual answer keeps its shape.'),
})

export function buildVinylConditions(input: z.infer<typeof getVinylPlaysSchema>): SQL[] {
  const conditions: SQL[] = []
  if (input.artist) conditions.push(ilike(vinylPlays.artistName, `%${input.artist}%`))
  if (input.album) conditions.push(ilike(vinylPlays.albumName, `%${input.album}%`))
  if (input.from) conditions.push(gte(vinylPlays.startedAt, new Date(input.from)))
  if (input.to) conditions.push(lte(vinylPlays.startedAt, new Date(input.to)))
  if (input.source) conditions.push(eq(vinylPlays.source, input.source))
  return conditions
}

export async function getVinylPlays(input: z.infer<typeof getVinylPlaysSchema>) {
  const db = getDb()
  const conditions = buildVinylConditions(input)
  const order = input.sort_order === 'asc' ? asc : desc
  const rows = await db
    .select()
    .from(vinylPlays)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(order(vinylPlays.startedAt), order(vinylPlays.id))
    .limit(input.limit)

  // A play is its album's scrobbles inside its window, plus the ones attached to it, minus
  // the ones excluded (ADR 0082, amending 0079's album-only count).
  const members = await membersOf(rows)
  const loose = new Map((await looseRows(rows.flatMap((r) => r.looseRecordId ?? []))).map((l) => [l.id, l]))
  return {
    count: rows.length,
    sort_order: input.sort_order,
    plays: rows.map((r) => {
      const m = members.get(r.id)?.members ?? []
      return {
        ...present(r, countPlays(m)),
        // Only a record still off the shelf: once added, the copy id says which it is.
        not_owned: r.tekarenRecordCopyId == null && r.looseRecordId != null
          ? { title: loose.get(r.looseRecordId)?.title ?? r.albumName, cover_url: loose.get(r.looseRecordId)?.coverUrl ?? null }
          : null,
        ...(input.include_scrobbles ? {
          scrobbles: m.map((s) => ({
            track: s.track, artist: s.artist, album: s.album, played_at: s.played_at,
            attached: s.how === 'attached', missing: s.missing,
          })),
        } : {}),
      }
    }),
  }
}

// ---- get_vinyl_candidates --------------------------------------------------

export const getVinylCandidatesBaseSchema = z.object({
  from: z.string().datetime({ offset: true }).describe('Start of the window (ISO datetime with offset).'),
  to: z.string().datetime({ offset: true }).describe('End of the window (ISO datetime with offset).'),
  min_tracks: z.number().int().min(2).max(50).default(5)
    .describe('Fewest distinct tracks an album run needs to count as a candidate. Owned-record runs (ADR 0081) have no minimum.'),
  q: z.string().trim().min(2).max(100).optional()
    .describe('Free search on artist or track. When set, the candidates are the matching scrobbles cut into listening sessions instead of album and owned-record runs.'),
})

export const getVinylCandidatesSchema = getVinylCandidatesBaseSchema.refine((v) => Date.parse(v.to) > Date.parse(v.from), { message: 'to must be after from', path: ['to'] })
  .refine((v) => Date.parse(v.to) - Date.parse(v.from) <= 92 * 86_400_000, { message: 'At most 92 days at a time', path: ['to'] })

/** A logged play this close to a run's start, or spanning it, is taken to be that run. */
const LOGGED_WINDOW_MS = 10 * 60_000

/**
 * The logged play a candidate run already is, if any: the same album, near the play's start
 * or inside its span, since a merged play (ADR 0083) covers a run that started well after it.
 */
export function loggedPlayFor<P extends { album: string; startedAt: Date; endedAt: Date | null }>(
  run: { album: string; startedAt: Date }, logged: P[],
): P | undefined {
  const start = run.startedAt.getTime()
  return logged.find((l) => sameAlbum(l.album, run.album)
    && start >= l.startedAt.getTime() - LOGGED_WINDOW_MS
    && start <= (l.endedAt ?? l.startedAt).getTime() + LOGGED_WINDOW_MS)
}
/** A play that started this long before the window can still span a run inside it. */
const LOGGED_LOOKBACK_MS = 12 * 3_600_000
const CANDIDATE_SCAN_LIMIT = 20_000
const SEARCH_LIMIT = 500

/** How a candidate was found: a whole album in order, a record on the shelf, or a free search. */
export type CandidateKind = 'album_run' | 'owned_record' | 'search'

interface Run { album: string; artist: string; startedAt: Date; endedAt: Date; tracks: string[] }

const overlaps = (a: Run, b: Run) =>
  a.startedAt.getTime() <= b.endedAt.getTime() && b.startedAt.getTime() <= a.endedAt.getTime()

export interface VinylCandidatesDeps {
  ownedRecords: () => Promise<OwnedRecordsResult>
}

export async function getVinylCandidates(
  input: z.infer<typeof getVinylCandidatesSchema>,
  deps: VinylCandidatesDeps = { ownedRecords: () => fetchOwnedRecords() },
) {
  const db = getDb()
  const from = new Date(input.from)
  const to = new Date(input.to)
  const window = and(gte(scrobbles.playedAt, from), lte(scrobbles.playedAt, to))
  const matching = input.q
    ? or(ilike(scrobbles.artistName, `%${input.q}%`), ilike(scrobbles.trackName, `%${input.q}%`))
    : undefined
  const [rows, owned] = await Promise.all([
    db
      .select({ playedAt: scrobbles.playedAt, track: scrobbles.trackName, artist: scrobbles.artistName, album: scrobbles.albumName })
      .from(scrobbles)
      .where(matching ? and(window, matching) : window)
      .orderBy(asc(scrobbles.playedAt), asc(scrobbles.id))
      .limit(input.q ? SEARCH_LIMIT : CANDIDATE_SCAN_LIMIT),
    deps.ownedRecords(),
  ])
  const records = owned.records

  const found: { kind: CandidateKind; run: Run; record: OwnedRecord | null }[] = []
  if (input.q) {
    for (const run of findSearchRuns(rows)) {
      const first = rows.find((r) => r.playedAt.getTime() === run.startedAt.getTime())
      found.push({ kind: 'search', run, record: first ? recordFor(first, records) : null })
    }
  } else {
    const albumRuns = findAlbumRuns(rows, input.min_tracks).map((run) => ({ kind: 'album_run' as const, run, record: recordForAlbumRun(run, records) }))
    found.push(...albumRuns)
    // An owned-record run the album rule already found (same copy, same time) is that run.
    for (const o of findOwnedRuns(rows, records)) {
      if (albumRuns.some((a) => a.record?.record_copy_id === o.record.record_copy_id && overlaps(a.run, o))) continue
      found.push({ kind: 'owned_record', run: o, record: o.record })
    }
    found.sort((a, b) => a.run.startedAt.getTime() - b.run.startedAt.getTime())
  }

  const logged = await db
    .select({ id: vinylPlays.id, album: vinylPlays.albumName, startedAt: vinylPlays.startedAt, endedAt: vinylPlays.endedAt })
    .from(vinylPlays)
    .where(and(
      gte(vinylPlays.startedAt, new Date(from.getTime() - LOGGED_LOOKBACK_MS)),
      lte(vinylPlays.startedAt, new Date(to.getTime() + LOGGED_WINDOW_MS)),
    ))

  return {
    from: from.toISOString(),
    to: to.toISOString(),
    q: input.q ?? null,
    scanned: rows.length,
    truncated: rows.length === (input.q ? SEARCH_LIMIT : CANDIDATE_SCAN_LIMIT),
    // Whether the shelf could be read. Null is fine; a message means owned-record runs and
    // copy ids are missing from this answer, and album runs are all there is.
    tekaren_error: owned.error,
    owned_records: records.length,
    candidates: found.reverse().map(({ kind, run: r, record }) => {
      const match = loggedPlayFor(r, logged)
      return {
        kind,
        artist: r.artist,
        album: r.album,
        started_at: r.startedAt.toISOString(),
        ended_at: r.endedAt.toISOString(),
        track_count: r.tracks.length,
        tracks: r.tracks,
        tekaren_record_copy_id: record?.record_copy_id ?? null,
        record_title: record?.title ?? null,
        record_format: record?.format ?? null,
        record_track_count: record ? record.tracks.length : null,
        logged_play_id: match?.id ?? null,
        finale_url: finaleAlbumUrl(r.artist, r.album),
      }
    }),
  }
}
