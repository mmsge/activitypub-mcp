// Reading and changing which scrobbles make up a vinyl play (ADR 0082). The rules are in
// vinyl-play-tracks.ts; this is the database side. Nothing here writes to `scrobbles`.

import { and, asc, eq, gte, ilike, inArray, lte, ne, or, sql } from 'drizzle-orm'
import { getDb } from '../db/client.js'
import { scrobbles, vinylPlays, vinylPlayScrobbles } from '../db/schema.js'
import { fetchOwnedRecords, type OwnedRecordsResult } from './tekaren.js'
import { isCompilationCredit, matchKey, recordArtistMatches, type OwnedRecord } from './vinyl-candidates.js'
import type { LogVinylPlayInput } from '../mcp/tools/vinyl-plays.js'
import { notifyMsgeDebounced } from './msge-webhook.js'
import {
  NEARBY_MS, OPEN_PLAY_MS, albumRuleWindow, completeness, completenessLabel, countPlays, inAlbumRule,
  playMembers, playSpan, sameAlbum, sideTracks, suggestScrobbles,
  type Member, type PlayLink, type PlayScrobble, type PlayShape, type Suggestion, type TakenBy,
} from './vinyl-play-tracks.js'

type PlayRow = typeof vinylPlays.$inferSelect

export const shapeOf = (p: PlayRow): PlayShape => ({
  id: p.id, album: p.albumName, startedAt: p.startedAt, endedAt: p.endedAt, side: p.side,
})

const scrobbleCols = {
  id: scrobbles.id, playedAt: scrobbles.playedAt, track: scrobbles.trackName,
  artist: scrobbles.artistName, album: scrobbles.albumName,
}

async function linksFor(playIds: string[]): Promise<Map<string, PlayLink[]>> {
  const out = new Map<string, PlayLink[]>()
  if (!playIds.length) return out
  const rows = await getDb()
    .select({ link: vinylPlayScrobbles, current: scrobbleCols })
    .from(vinylPlayScrobbles)
    .leftJoin(scrobbles, eq(scrobbles.id, vinylPlayScrobbles.scrobbleId))
    .where(inArray(vinylPlayScrobbles.playId, playIds))
  for (const { link, current } of rows) {
    const list = out.get(link.playId) ?? []
    list.push({
      scrobbleId: link.scrobbleId,
      kind: link.kind as PlayLink['kind'],
      snapshot: { playedAt: link.playedAt, track: link.trackName, artist: link.artistName, album: link.albumName },
      current: current?.id ? current as PlayScrobble : null,
    })
    out.set(link.playId, list)
  }
  return out
}

/** The album-rule scrobbles of each play, read in one query. */
async function albumRuleFor(playIds: string[]): Promise<Map<string, PlayScrobble[]>> {
  const out = new Map<string, PlayScrobble[]>()
  if (!playIds.length) return out
  const rows = await getDb()
    .select({ playId: vinylPlays.id, s: scrobbleCols })
    .from(vinylPlays)
    .innerJoin(scrobbles, and(
      // Case-insensitive, as sameAlbum is: Last.fm and Tekaren capitalise titles differently.
      sql`lower(${scrobbles.albumName}) = lower(${vinylPlays.albumName})`,
      // Cut to the second, as albumRuleWindow does: Last.fm stamps whole seconds.
      sql`${scrobbles.playedAt} >= date_trunc('second', ${vinylPlays.startedAt})`,
      sql`${scrobbles.playedAt} <= coalesce(${vinylPlays.endedAt}, ${vinylPlays.startedAt} + interval '2 hours')`,
    ))
    .where(inArray(vinylPlays.id, playIds))
    .orderBy(asc(scrobbles.playedAt))
  for (const { playId, s } of rows) {
    const list = out.get(playId) ?? []
    list.push(s as PlayScrobble)
    out.set(playId, list)
  }
  return out
}

/** Each play's scrobbles (members) and the album-rule ones taken out of it (excluded). */
export async function membersOf(plays: PlayRow[]) {
  const ids = plays.map((p) => p.id)
  const [rule, links] = await Promise.all([albumRuleFor(ids), linksFor(ids)])
  const out = new Map<string, ReturnType<typeof playMembers>>()
  for (const p of plays) out.set(p.id, playMembers(shapeOf(p), rule.get(p.id) ?? [], links.get(p.id) ?? []))
  return out
}

/**
 * For each scrobble, the other play that has it: attached there, or in its album rule and
 * not excluded. A scrobble belongs to one vinyl play at most.
 */
export async function takenElsewhere(list: PlayScrobble[], playId: string): Promise<Map<string, TakenBy>> {
  const out = new Map<string, TakenBy>()
  if (!list.length) return out
  const db = getDb()
  const ids = list.map((s) => s.id)
  const times = list.map((s) => s.playedAt.getTime())
  const [attached, plays] = await Promise.all([
    db.select({ scrobbleId: vinylPlayScrobbles.scrobbleId, play: vinylPlays })
      .from(vinylPlayScrobbles)
      .innerJoin(vinylPlays, eq(vinylPlays.id, vinylPlayScrobbles.playId))
      .where(and(inArray(vinylPlayScrobbles.scrobbleId, ids), eq(vinylPlayScrobbles.kind, 'attached'), ne(vinylPlayScrobbles.playId, playId))),
    // Album-rule candidates: plays that started up to a day before the first scrobble.
    db.select().from(vinylPlays).where(and(
      ne(vinylPlays.id, playId),
      gte(vinylPlays.startedAt, new Date(Math.min(...times) - 86_400_000)),
      lte(vinylPlays.startedAt, new Date(Math.max(...times) + 1000)),
    )),
  ])
  const by = (p: PlayRow): TakenBy => ({ id: p.id, album: p.albumName, started_at: p.startedAt.toISOString() })
  for (const a of attached) out.set(a.scrobbleId, by(a.play))
  const others = plays.filter((p) => list.some((s) => inAlbumRule(shapeOf(p), s)))
  if (others.length) {
    const links = await linksFor(others.map((p) => p.id))
    for (const p of others) {
      const excluded = new Set((links.get(p.id) ?? []).filter((l) => l.kind === 'excluded').map((l) => l.scrobbleId))
      for (const s of list) {
        if (!out.has(s.id) && !excluded.has(s.id) && inAlbumRule(shapeOf(p), s)) out.set(s.id, by(p))
      }
    }
  }
  return out
}

async function scrobblesBetween(from: Date, to: Date, q?: string): Promise<PlayScrobble[]> {
  const window = and(gte(scrobbles.playedAt, from), lte(scrobbles.playedAt, to))
  const matching = q ? or(ilike(scrobbles.artistName, `%${q}%`), ilike(scrobbles.trackName, `%${q}%`)) : undefined
  const rows = await getDb().select(scrobbleCols).from(scrobbles)
    .where(matching ? and(window, matching) : window)
    .orderBy(asc(scrobbles.playedAt), asc(scrobbles.id))
    .limit(500)
  return rows as PlayScrobble[]
}

// ---- One open play -----------------------------------------------------------------------

/** How far the attach list may be widened, in minutes either side. */
export const WIDEN_STEPS = [30, 60, 120, 240, 720] as const
/** A search for a scrobble further away looks this far either side of the play. */
const SEARCH_MS = 24 * 60 * 60_000

export interface PlayDetailOptions {
  /** Minutes either side of the play for the attach list; one of WIDEN_STEPS. */
  widen?: number
  /** Search on track or artist, a day either side of the play. */
  q?: string
}

export interface PlayDetailDeps {
  ownedRecords: () => Promise<OwnedRecordsResult>
}

export interface AttachRow extends Omit<Member, 'how' | 'missing'> {
  scrobble_id: string
  /** 'member' when it is already in this play, 'taken' when another play has it. */
  status: 'member' | 'taken' | 'free'
  taken_by: TakenBy | null
}

/** Owned records a play could be: the same artist, and its album is the title or a track. */
export function recordsForPlay(play: { artistName: string; albumName: string }, members: Member[], records: OwnedRecord[]): OwnedRecord[] {
  const album = matchKey(play.albumName)
  const tracks = new Set(members.map((m) => matchKey(m.track)))
  return records.filter((r) => {
    if (!recordArtistMatches(play.artistName, r.artist)) return false
    if ([matchKey(r.title), matchKey(r.album_title)].includes(album)) return true
    // A compilation matches any artist, so it needs its title, not just a shared song.
    return !isCompilationCredit(r.artist) && r.tracks.some((t) => tracks.has(matchKey(t.title)))
  })
}

export async function getPlayDetail(id: string, opts: PlayDetailOptions = {}, deps: PlayDetailDeps = { ownedRecords: () => fetchOwnedRecords() }) {
  const db = getDb()
  const [row] = await db.select().from(vinylPlays).where(eq(vinylPlays.id, id))
  if (!row) return null
  const play = shapeOf(row)
  const [{ members, excluded }, owned] = await Promise.all([
    membersOf([row]).then((m) => m.get(id)!),
    deps.ownedRecords(),
  ])

  const span = playSpan(play, members)
  const widenMin = WIDEN_STEPS.includes(opts.widen as typeof WIDEN_STEPS[number]) ? opts.widen! : 30
  const q = opts.q && opts.q.trim().length >= 2 ? opts.q.trim().slice(0, 100) : undefined
  const ruleTo = albumRuleWindow(play).to
  const nearbyFrom = new Date(span.from.getTime() - NEARBY_MS)
  const nearbyTo = new Date(Math.max(span.to.getTime(), play.endedAt ? 0 : ruleTo.getTime()) + NEARBY_MS)
  const attachFrom = q ? new Date(span.from.getTime() - SEARCH_MS) : new Date(span.from.getTime() - widenMin * 60_000)
  const attachTo = q ? new Date(span.to.getTime() + SEARCH_MS) : new Date(span.to.getTime() + widenMin * 60_000)
  const [nearby, attachList] = await Promise.all([
    scrobblesBetween(nearbyFrom, nearbyTo),
    scrobblesBetween(attachFrom, attachTo, q),
  ])

  const record = row.tekarenRecordCopyId != null
    ? owned.records.find((r) => r.record_copy_id === row.tekarenRecordCopyId) ?? null
    : null
  const memberIds = new Set(members.map((m) => m.scrobble_id))
  const pool = [...new Map([...nearby, ...attachList].map((s) => [s.id, s])).values()].filter((s) => !memberIds.has(s.id))
  const taken = await takenElsewhere(pool, id)

  let suggestions: Suggestion[] = []
  let tracklist: ReturnType<typeof completeness> | null = null
  let bySide = false
  if (record && record.tracks.length) {
    const side = sideTracks(record.tracks, play.side)
    bySide = side.bySide
    tracklist = completeness(side.tracks, members)
    suggestions = suggestScrobbles({
      play, members, nearby, tracks: record.tracks, recordArtist: record.artist, takenBy: taken,
    })
  }

  // Why there are no suggestions, when there are none to make.
  let noSuggestions: string | null = null
  if (row.tekarenRecordCopyId == null) noSuggestions = 'Avspelinga har ingen Tekaren-id, så det finst inga sporliste å føreslå frå.'
  else if (!record && owned.error) noSuggestions = `Fekk ikkje lese hylla i Tekaren (${owned.error}).`
  else if (!record) noSuggestions = `Tekaren #${row.tekarenRecordCopyId} er ikkje på hylla i Tekaren no.`
  else if (!record.tracks.length) noSuggestions = 'Inga sporliste i Tekaren for denne plata.'

  return {
    play: row,
    members,
    excluded,
    scrobble_count: countPlays(members),
    span: { from: span.from.toISOString(), to: span.to.toISOString() },
    record: record ? {
      record_copy_id: record.record_copy_id, title: record.title, artist: record.artist, format: record.format,
      tracklist_source: record.tracklist_source ?? null,
    } : null,
    tracklist: tracklist ? { ...tracklist, label: completenessLabel(tracklist), by_side: bySide } : null,
    suggestions,
    no_suggestions: noSuggestions,
    tekaren_error: owned.error,
    copy_choices: row.tekarenRecordCopyId == null ? recordsForPlay(row, members, owned.records) : [],
    attach: {
      widen: widenMin,
      q: q ?? '',
      rows: attachList.map((s): AttachRow => ({
        scrobble_id: s.id, played_at: s.playedAt.toISOString(), track: s.track, artist: s.artist, album: s.album,
        status: memberIds.has(s.id) ? 'member' : taken.has(s.id) ? 'taken' : 'free',
        taken_by: taken.get(s.id) ?? null,
      })),
    },
  }
}

export type PlayDetail = NonNullable<Awaited<ReturnType<typeof getPlayDetail>>>

// ---- Changing a play ---------------------------------------------------------------------

export type ChangeResult = { ok: true; message: string } | { ok: false; message: string }

const NN_WHEN = new Intl.DateTimeFormat('nn-NO', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Oslo' })
const describeTaken = (t: TakenBy) => `${t.album} (${NN_WHEN.format(new Date(t.started_at))})`

/**
 * Attach scrobbles to a play, whatever their album tag. Each is checked first: one already in
 * the play is skipped, one another play has stops the whole change and names that play. An
 * album-rule scrobble that was excluded is put back. `ended_at` grows to cover an attached
 * scrobble after it, so the play's window spans every track in it. One transaction: a failure
 * leaves the play as it was.
 */
export async function attachScrobbles(playId: string, scrobbleIds: string[]): Promise<ChangeResult> {
  const ids = [...new Set(scrobbleIds)].slice(0, 200)
  if (!ids.length) return { ok: false, message: 'Ingen scrobblar valde' }
  const db = getDb()
  const [row] = await db.select().from(vinylPlays).where(eq(vinylPlays.id, playId))
  if (!row) return { ok: false, message: 'Fann ikkje avspelinga. Ho er kanskje sletta.' }
  const play = shapeOf(row)
  const list = await db.select(scrobbleCols).from(scrobbles).where(inArray(scrobbles.id, ids)) as PlayScrobble[]
  if (list.length !== ids.length) return { ok: false, message: 'Ein av scrobblane finst ikkje i arkivet lenger' }

  const { members } = (await membersOf([row])).get(playId)!
  const memberIds = new Set(members.map((m) => m.scrobble_id))
  const todo = list.filter((s) => !memberIds.has(s.id))
  if (!todo.length) return { ok: true, message: 'Alt med i avspelinga.' }
  const taken = await takenElsewhere(todo, playId)
  const clash = todo.find((s) => taken.has(s.id))
  if (clash) {
    return { ok: false, message: `«${clash.track}» høyrer alt til avspelinga av ${describeTaken(taken.get(clash.id)!)}. Ingenting er endra.` }
  }

  try {
    await db.transaction(async (tx) => {
      for (const s of todo) {
        if (inAlbumRule(play, s)) {
          // Excluded before: taking the exclusion away puts it back.
          await tx.delete(vinylPlayScrobbles).where(and(
            eq(vinylPlayScrobbles.playId, playId), eq(vinylPlayScrobbles.scrobbleId, s.id), eq(vinylPlayScrobbles.kind, 'excluded'),
          ))
          continue
        }
        await tx.insert(vinylPlayScrobbles).values({
          playId, scrobbleId: s.id, kind: 'attached',
          playedAt: s.playedAt, trackName: s.track, artistName: s.artist, albumName: s.album,
        })
      }
      const last = Math.max(...todo.map((s) => s.playedAt.getTime()))
      const end = row.endedAt?.getTime() ?? row.startedAt.getTime() + OPEN_PLAY_MS
      if (last > end) {
        await tx.update(vinylPlays).set({ endedAt: new Date(last) }).where(eq(vinylPlays.id, playId))
      }
    })
  } catch (e) {
    // The partial unique index: another play took it between the check and the write.
    if (String((e as { code?: string }).code) === '23505') {
      return { ok: false, message: 'Ein av scrobblane vart lagd til ei anna avspeling i mellomtida. Ingenting er endra.' }
    }
    throw e
  }
  return { ok: true, message: todo.length === 1 ? `La til «${todo[0].track}».` : `La til ${todo.length} scrobblar.` }
}

/**
 * Take a scrobble out of a play: an attached one is detached, an album-rule one is excluded,
 * so a stray stream of the same album inside the window stops counting.
 */
export async function detachScrobble(playId: string, scrobbleId: string): Promise<ChangeResult> {
  const db = getDb()
  const [row] = await db.select().from(vinylPlays).where(eq(vinylPlays.id, playId))
  if (!row) return { ok: false, message: 'Fann ikkje avspelinga. Ho er kanskje sletta.' }
  const gone = await db.delete(vinylPlayScrobbles).where(and(
    eq(vinylPlayScrobbles.playId, playId), eq(vinylPlayScrobbles.scrobbleId, scrobbleId), eq(vinylPlayScrobbles.kind, 'attached'),
  )).returning()
  if (gone.length) return { ok: true, message: `Tok ut «${gone[0].trackName}».` }
  const { members } = (await membersOf([row])).get(playId)!
  const m = members.find((x) => x.scrobble_id === scrobbleId && x.how === 'album_rule')
  if (!m) return { ok: false, message: 'Scrobblen er ikkje med i avspelinga' }
  await db.insert(vinylPlayScrobbles).values({
    playId, scrobbleId, kind: 'excluded',
    playedAt: new Date(m.played_at), trackName: m.track, artistName: m.artist, albumName: m.album,
  }).onConflictDoNothing()
  return { ok: true, message: `Tok ut «${m.track}». Han tel ikkje lenger med i avspelinga.` }
}

/** Put an excluded album-rule scrobble back in the play. */
export async function includeScrobble(playId: string, scrobbleId: string): Promise<ChangeResult> {
  const gone = await getDb().delete(vinylPlayScrobbles).where(and(
    eq(vinylPlayScrobbles.playId, playId), eq(vinylPlayScrobbles.scrobbleId, scrobbleId), eq(vinylPlayScrobbles.kind, 'excluded'),
  )).returning()
  return gone.length
    ? { ok: true, message: `Tok med «${gone[0].trackName}» att.` }
    : { ok: false, message: 'Scrobblen var ikkje teken ut' }
}

/** Set (or clear) the Tekaren copy a play is of. */
export async function setPlayCopy(playId: string, copyId: number | null): Promise<ChangeResult> {
  const done = await getDb().update(vinylPlays).set({ tekarenRecordCopyId: copyId })
    .where(eq(vinylPlays.id, playId)).returning()
  if (!done.length) return { ok: false, message: 'Fann ikkje avspelinga. Ho er kanskje sletta.' }
  // The copy decides the cover and the shelf count on msge.no (ADR 0091).
  notifyMsgeDebounced('plate')
  return { ok: true, message: copyId == null ? 'Tok bort Tekaren-id-en.' : `Sette Tekaren #${copyId}.` }
}

/**
 * After «Merk som vinyl» on a run with a copy id: attach the suggestions that fall inside the
 * run's own time span and that «Legg til alle» would take. The rest stay as suggestions.
 */
export async function acceptSuggestionsInside(playId: string, from: Date, to: Date, deps?: PlayDetailDeps): Promise<number> {
  const detail = await getPlayDetail(playId, {}, deps)
  if (!detail) return 0
  const ids = detail.suggestions
    .filter((s) => s.in_accept_all)
    .filter((s) => { const t = Date.parse(s.played_at); return t >= from.getTime() && t <= to.getTime() })
    .map((s) => s.scrobble_id)
  if (!ids.length) return 0
  const r = await attachScrobbles(playId, ids)
  return r.ok ? ids.length : 0
}

export type MergeChange = { ok: true; playId: string; folded: number; message: string } | { ok: false; message: string }

/**
 * Several candidates of one record as one play (ADR 0083). Logs the merged span as an upsert,
 * like any log, so a play already logged at the earliest start is extended in place and keeps
 * its id. Every other play logged for a picked run is folded in: its attached and excluded
 * scrobbles move to the merged play where they still mean something, and the play is deleted.
 * All in one transaction, so a failure changes nothing.
 */
export async function mergeIntoOnePlay(input: LogVinylPlayInput, playIds: string[]): Promise<MergeChange> {
  const result = await mergeTransaction(input, playIds)
  // After the commit, so msge.no never reads the plays half merged (ADR 0091).
  if (result.ok) notifyMsgeDebounced('plate')
  return result
}

async function mergeTransaction(input: LogVinylPlayInput, playIds: string[]): Promise<MergeChange> {
  const db = getDb()
  return db.transaction(async (tx) => {
    const existing = playIds.length ? await tx.select().from(vinylPlays).where(inArray(vinylPlays.id, playIds)) : []
    const wrong = existing.find((p) => !sameAlbum(p.albumName, input.album))
    if (wrong) return { ok: false as const, message: `Avspelinga ${wrong.albumName} er ikkje same album. Ingenting er endra.` }
    const note = existing.find((p) => p.note)?.note ?? null
    const copy = input.tekaren_record_copy_id ?? existing.find((p) => p.tekarenRecordCopyId != null)?.tekarenRecordCopyId ?? null
    const startedAt = new Date(input.started_at)
    const endedAt = new Date(input.ended_at ?? input.started_at)

    const [merged] = await tx.insert(vinylPlays)
      .values({
        artistName: input.artist, albumName: input.album, startedAt, endedAt,
        source: input.source, side: null, tekarenRecordCopyId: copy, note,
      })
      .onConflictDoUpdate({
        target: [vinylPlays.artistName, vinylPlays.albumName, vinylPlays.startedAt],
        // A merged play spans more than one side. The source and note of the play that was
        // already there stay; a later end is the point of the merge.
        set: { endedAt: sql`GREATEST(${vinylPlays.endedAt}, ${endedAt.toISOString()}::timestamptz)`, side: null, tekarenRecordCopyId: copy, note: sql`COALESCE(${vinylPlays.note}, ${note})` },
      })
      .returning()

    const others = existing.filter((p) => p.id !== merged.id).map((p) => p.id)
    if (!others.length) return { ok: true as const, playId: merged.id, folded: 0, message: '' }
    const links = await tx.select().from(vinylPlayScrobbles).where(inArray(vinylPlayScrobbles.playId, others))
    await tx.delete(vinylPlays).where(inArray(vinylPlays.id, others))
    const shape = shapeOf(merged)
    const keep = links.filter((l) => {
      const inRule = inAlbumRule(shape, { album: l.albumName, playedAt: l.playedAt })
      // Attached is only needed outside the album rule; excluded only means something inside it.
      return l.kind === 'attached' ? !inRule : inRule
    })
    for (const l of keep) {
      await tx.insert(vinylPlayScrobbles).values({ ...l, playId: merged.id, createdAt: undefined }).onConflictDoNothing()
    }
    return { ok: true as const, playId: merged.id, folded: others.length, message: '' }
  })
}
