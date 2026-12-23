import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { and, desc, gte, lt, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { getDb } from '../../db/client.js'
import { scrobbles, vinylPlays } from '../../db/schema.js'
import { getRaces } from '../../lib/races-config.js'
import { fetchOwnedRecords } from '../../lib/tekaren.js'
import { matchKey, type OwnedRecord } from '../../lib/vinyl-candidates.js'
import { activeSide, type ActiveSide } from '../../lib/vinyl-side-store.js'
import { getNowPlaying } from '../tools/now-playing.js'
import { getScrobbleRace } from '../tools/scrobble-race.js'
import { groupPlays, recordForPlay, type ShelfPlay } from '../tools/vinyl-shelf.js'
import { ask, near } from './match.js'
import { during, isAhead, isSeen, loadGigs, osloDay, PAGE, row, slice, suggest, type Gig } from './stage.js'
import { dayName, fold, MAX_LIST, oneLine, plural, stamp } from './text.js'
import { skiffTool, ToolError } from './tool.js'
import { parseWhen, type Window } from './when.js'

// ── names ────────────────────────────────────────────────────────────────────

/** A name as it is compared: folded, without apostrophes, punctuation as spaces. */
export const norm = (s: string | null | undefined): string =>
  fold(s ?? '').replace(/['’‘`´]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

const ALBUM = new Set(['album', 'albumet', 'albuma', 'albumene', 'plate', 'plata', 'platen', 'record', 'lp'])
const SONG = new Set(['song', 'songen', 'songs', 'sang', 'sangen', 'lat', 'lata', 'laten', 'track'])
const NOISE = new Set([
  ...ALBUM, ...SONG, 'plater', 'platene', 'records', 'vinyl', 'artist', 'artisten', 'musikk', 'music',
  'the', 'a', 'and', 'og', 'med', 'with', 'by', 'av', 'of', 'from', 'fra', 'pa', 'on', 'my', 'min', 'mi', 'mine',
])

/** The words that name something. All of them when they are all small words, as in "The The". */
function named(s: string | null | undefined): string[] {
  const all = norm(s).split(' ').filter(Boolean)
  const kept = all.filter((w) => !NOISE.has(w))
  return kept.length ? kept : all
}
const key = (s: string | null | undefined): string => named(s).join(' ')

/** Every word begins a word of [text], so "sia" is not found in "Anastasia". "Sigrids" is Sigrid's. */
function starts(words: string[], text: string): boolean {
  const hay = ` ${norm(text)}`
  return words.length > 0 && words.every((w) =>
    hay.includes(` ${w}`) || (w.length > 4 && w.endsWith('s') && `${hay} `.includes(` ${w.slice(0, -1)} `)))
}

// ── plays ────────────────────────────────────────────────────────────────────

/** One song on one album, with how often it was played. */
export interface Plays {
  artist: string
  album: string | null
  track: string
  /** In the time asked about. */
  plays: number
  /** All time. */
  ever: number
  first: Date
  last: Date
}

interface Sum { artist: string; name: string; plays: number; ever: number; first: Date; last: Date }

/** Adds up [rows] by a name. Spellings that differ only in letters fold together, under the most played one. */
function sum(rows: Plays[], id: (r: Plays) => string | null, name: (r: Plays) => string): Sum[] {
  const all = new Map<string, Sum & { best: number }>()
  for (const r of rows) {
    const k = id(r)
    if (k === null) continue
    const s = all.get(k)
    if (!s) {
      all.set(k, { artist: r.artist, name: name(r), plays: r.plays, ever: r.ever, first: r.first, last: r.last, best: r.ever })
      continue
    }
    s.plays += r.plays
    s.ever += r.ever
    if (r.first < s.first) s.first = r.first
    if (r.last > s.last) s.last = r.last
    if (r.ever > s.best) Object.assign(s, { artist: r.artist, name: name(r), best: r.ever })
  }
  return [...all.values()].sort((a, b) => b.plays - a.plays || b.ever - a.ever || a.name.localeCompare(b.name))
}

const artistId = (r: Plays): string => norm(r.artist) || r.artist
const albumId = (r: Plays): string | null => (r.album ? `${artistId(r)}|${norm(r.album) || r.album}` : null)
const songId = (r: Plays): string => `${artistId(r)}|${norm(r.track) || r.track}`
const byArtist = (rows: Plays[]): Sum[] => sum(rows, artistId, (r) => r.artist)
const byAlbum = (rows: Plays[]): Sum[] => sum(rows, albumId, (r) => r.album!)
const bySong = (rows: Plays[]): Sum[] => sum(rows, songId, (r) => r.track)

const by = (s: { name: string; artist: string }): string => `${oneLine(s.name, 60)} by ${oneLine(s.artist, 40)}`
const top = (sums: Sum[], n: number, label: (s: Sum) => string): string =>
  sums.filter((s) => s.plays > 0).slice(0, n).map((s) => `${label(s)} (${s.plays})`).join('; ')

/** Fewer names until the answer fits. */
function fitted(build: (n: number) => string, most = 10): string {
  for (let n = most; n > 1; n--) if (build(n).length <= MAX_LIST) return build(n)
  return build(1)
}

const inWindow = (w: Window): SQL => and(
  w.from ? gte(scrobbles.playedAt, w.from) : undefined,
  w.to ? lt(scrobbles.playedAt, w.to) : undefined,
) ?? sql`true`

/** The plays in [w], or every song with its plays in [w] counted apart when [all] is set. */
async function loadPlays(w: Window, all: boolean): Promise<Plays[]> {
  const inside = inWindow(w)
  const rows = await getDb().select({
    artist: scrobbles.artistName, album: scrobbles.albumName, track: scrobbles.trackName,
    plays: sql<string>`count(*) FILTER (WHERE ${inside})`, ever: sql<string>`count(*)`,
    first: sql<string>`min(${scrobbles.playedAt})`, last: sql<string>`max(${scrobbles.playedAt})`,
  }).from(scrobbles).where(all ? undefined : inside)
    .groupBy(scrobbles.artistName, scrobbles.albumName, scrobbles.trackName)
  return rows.map((r) => ({
    ...r, plays: Number(r.plays), ever: Number(r.ever), first: new Date(r.first), last: new Date(r.last),
  }))
}

// ── get_listening ────────────────────────────────────────────────────────────

const getListeningShape = {
  when: z.string().optional().describe('Time, for example today, yesterday, this week or 2026. Leave out for what is playing now'),
}

const NOW_WORDS = /^(now|right now|no|n[åa]|akkurat (no|n[åa])|just now|latest|last|recent|siste|sist|nettopp|nyleg|nylig)[.?!]*$/i

export interface Song { track: string; artist: string }
export interface Now {
  /** The song Last.fm says is on, null for none, or undefined when it did not answer. */
  playing: Song | null | undefined
  side: Pick<ActiveSide, 'albumName' | 'artistName' | 'side' | 'queued'> | null
  recent: (Song & { at: Date })[]
}

export function answerNow(n: Now, now = new Date()): string {
  const song = (s: Song): string => by({ name: s.track, artist: s.artist })
  // A record's songs reach Last.fm when each is over, so the turntable knows first.
  const onRecord = n.side ? [...n.side.queued].reverse().find((q) => q.startedAt <= now) : undefined
  const last = n.recent.map((r, i) => `${i + 1}. ${stamp(r.at)}: ${song(r)}`)
  const head = n.side
    ? `Playing now, on the turntable: ${onRecord ? `${song({ track: onRecord.trackName, artist: onRecord.artistName })}, from ` : ''}the record ${by({ name: n.side.albumName, artist: n.side.artistName })}${n.side.side ? `, side ${n.side.side}` : ''}.`
    : n.playing ? `Playing now: ${song(n.playing)}.`
      : n.playing === undefined ? "Last.fm didn't answer, so what is playing now is unknown."
        : 'Nothing is playing now, as far as Last.fm knows.'
  return [head, last.length ? 'The last songs played, newest first:' : 'No songs are on record.', ...last].join('\n')
}

const DAY = 86_400_000
// The same limits as msge.no's /besett: a fifth of the plays, twice the usual share, and a floor.
const MUCH = { share: 0.2, lift: 2, plays: 30, songLead: 2, songPlays: 15 }

/** What is played far more than usual. [ever] holds all-time plays by artist. */
export function moreThanUsual(rows: Plays[], ever: Map<string, number>): string[] {
  const total = rows.reduce((n, r) => n + r.plays, 0)
  const all = [...ever.values()].reduce((a, b) => a + b, 0)
  const artists = byArtist(rows).filter((s) => {
    const share = s.plays / total
    const usual = (ever.get(norm(s.artist) || s.artist) ?? 0) / all
    return s.plays >= MUCH.plays && share >= MUCH.share && share >= MUCH.lift * usual
  }).map((s) => s.name)
  const [first, second] = bySong(rows)
  const song = first && first.plays >= MUCH.songPlays && first.plays >= MUCH.songLead * (second?.plays ?? 0) ? [by(first)] : []
  return [...artists, ...song]
}

const isShort = (w: Window): boolean => !!w.from && !!w.to && w.to.getTime() - w.from.getTime() <= 31 * DAY + 2 * 3_600_000

export function answerListening(rows: Plays[], w: Window, ever: Map<string, number> | null): string {
  const total = rows.reduce((n, r) => n + r.plays, 0)
  if (!total) return `none: no songs played${during(w)}.\ntry: another time, or leave out when for the last songs`
  const artists = byArtist(rows)
  const albums = byAlbum(rows)
  const songs = bySong(rows)
  const much = ever ? moreThanUsual(rows, ever) : []
  return fitted((n) => [
    `You have played ${plural(total, 'song')}${during(w)}, mostly ${artists[0].name}.`,
    row('Artists', top(artists, n, (s) => oneLine(s.name, 40))),
    row('Songs', top(songs, n, by)),
    row('Albums', top(albums, n, by)),
    ever ? `Far more than usual: ${much.join('; ') || 'nothing stands out'}` : '',
  ].filter(Boolean).join('\n'))
}

/** [p], or undefined after [ms]: Skiff waits ten seconds for the whole answer. */
const within = <T>(p: Promise<T>, ms: number): Promise<T | undefined> => {
  let timer: NodeJS.Timeout
  return Promise.race([
    p.catch(() => undefined),
    new Promise<undefined>((done) => { timer = setTimeout(() => done(undefined), ms) }),
  ]).finally(() => clearTimeout(timer))
}

export async function getListening(input: { when?: string }, now = new Date()): Promise<string> {
  const db = getDb()
  if (!input.when?.trim() || NOW_WORDS.test(input.when.trim())) {
    const [live, side, recent] = await Promise.all([
      within(getNowPlaying(), 3000),
      activeSide(),
      db.select({ track: scrobbles.trackName, artist: scrobbles.artistName, at: scrobbles.playedAt })
        .from(scrobbles).orderBy(desc(scrobbles.playedAt), desc(scrobbles.id)).limit(5),
    ])
    const playing = live?.nowPlaying ? { track: live.track, artist: live.artist } : live?.nowPlaying === false ? null : undefined
    return answerNow({ playing, side, recent }, now)
  }
  const w = parseWhen(input.when, now)
  const [rows, ever] = await Promise.all([
    loadPlays(w, false),
    isShort(w) ? db.select({ artist: scrobbles.artistName, n: sql<string>`count(*)` }).from(scrobbles).groupBy(scrobbles.artistName) : null,
  ])
  const counts = ever && new Map<string, number>()
  for (const e of ever ?? []) {
    const k = norm(e.artist) || e.artist
    counts!.set(k, (counts!.get(k) ?? 0) + Number(e.n))
  }
  return answerListening(rows, w, counts)
}

// ── get_artist_plays ─────────────────────────────────────────────────────────

const getArtistPlaysShape = {
  name: z.string().min(1).describe('The artist, for example Sigrid. Also takes a song or an album'),
  when: z.string().optional().describe('Time, for example this year, last month or 2025. Leave out for all'),
}

type Kind = 'artist' | 'album' | 'song'
interface Match extends Sum { kind: Kind }

/**
 * What a name means: an artist of just that name, else the most played of the artists, albums
 * and songs it fits. The others it fits come after.
 */
export function findPlayed(rows: Plays[], text: string): Match[] {
  const said = norm(text).split(' ')
  const words = named(text)
  const phrase = words.join(' ')
  if (!phrase) return []
  const want: Kind | null = said.some((w) => ALBUM.has(w)) ? 'album' : said.some((w) => SONG.has(w)) ? 'song' : null
  const all: Match[] = [
    ...bySong(rows).map((s) => ({ ...s, kind: 'song' as const })),
    ...byAlbum(rows).map((s) => ({ ...s, kind: 'album' as const })),
    ...byArtist(rows).map((s) => ({ ...s, kind: 'artist' as const })),
  ]
  const exact = (m: Match): boolean => norm(m.name) === norm(text) || key(m.name) === phrase
  const tiers: ((m: Match) => boolean)[] = [
    (m) => m.kind === 'artist' && exact(m),
    (m) => m.kind === 'artist' ? starts(words, m.name) : exact(m),
    (m) => starts(words, m.kind === 'artist' ? m.name : `${m.name} ${m.artist}`),
  ]
  const hits = (kind: Kind | null): Match[] => {
    for (const t of tiers) {
      const found = all.filter((m) => (!kind || m.kind === kind) && t(m))
      if (found.length) return found.sort((a, b) => b.ever - a.ever)
    }
    return []
  }
  const wanted = want ? hits(want) : []
  return wanted.length ? wanted : hits(null)
}

export function answerPlays(rows: Plays[], text: string, w: Window, gigs: Gig[], now = new Date()): string {
  const found = findPlayed(rows, text)
  const m = found[0]
  if (!m) {
    const names = [...byArtist(rows), ...byAlbum(rows)].map((s) => s.name)
    return `none: nothing played by "${oneLine(text, 80)}".\n${suggest(near(ask(text), names), 'the artist as Last.fm spells it')}`
  }
  const label = m.kind === 'artist' ? m.name : `the ${m.kind} ${by(m)}`
  const day = (d: Date): string => dayName(osloDay(d))
  if (!m.plays) {
    return `none: you have not played ${label}${during(w)}.\ntry: leave out when. Last played ${day(m.last)}`
  }
  const id = { artist: artistId, album: albumId, song: songId }[m.kind]
  const target = `${norm(m.artist) || m.artist}${m.kind === 'artist' ? '' : `|${norm(m.name) || m.name}`}`
  const mine = rows.filter((r) => id(r) === target)
  const today = osloDay(now)
  const live = m.kind === 'artist' ? gigs.filter((g) => g.date && g.artists.some((a) => norm(a) === norm(m.name))) : []
  const seen = live.filter((g) => isSeen(g, today))
  const ahead = live.filter((g) => !isSeen(g, today) && isAhead(g, today))
  const place = (g: Gig): string => [dayName(g.date!), g.venue, g.city].filter(Boolean).join(', ')
  // Names only: a count here could be taken for the answer.
  const others = found.slice(1).filter((o) => m.kind !== 'artist' || norm(o.artist) !== norm(m.artist)).slice(0, 3)
    .map((o) => (o.kind === 'artist' ? o.name : `the ${o.kind} ${by(o)}`))
  return fitted((n) => [
    `You have played ${label} ${plural(m.plays, 'time')}${during(w)}.`,
    `First played ever: ${day(m.first)}. Last played: ${day(m.last)}.`,
    m.kind === 'song' ? row('On', top(byAlbum(mine), n, (s) => oneLine(s.name, 60))) : row('Songs', top(bySong(mine), n, (s) => oneLine(s.name, 60))),
    m.kind === 'artist' ? row('Albums', top(byAlbum(mine), n, (s) => oneLine(s.name, 60))) : '',
    seen.length ? `Seen live at ${plural(seen.length, 'gig')}, the latest ${place(seen[0])}` : '',
    ahead.length ? `Next gig: ${place(ahead[ahead.length - 1])}` : '',
    row('The name also fits', others.join('; ')),
  ].filter(Boolean).join('\n'))
}

export async function getArtistPlays(input: { name: string; when?: string }, now = new Date()): Promise<string> {
  const w = parseWhen(input.when, now)
  const [rows, gigs] = await Promise.all([loadPlays(w, true), loadGigs()])
  return answerPlays(rows, input.name, w, gigs, now)
}

// ── get_records ──────────────────────────────────────────────────────────────

const getRecordsShape = {
  query: z.string().optional().describe('Artist, record or song. Leave out for all'),
  when: z.string().optional().describe('For what was on the turntable: today, this week, 2026-12. Leave out for the records owned'),
  page: PAGE,
}

const RECORDS = 15
type RecordsInput = { query?: string; when?: string; page?: number }

export function answerRecords(records: OwnedRecord[], plays: ShelfPlay[], input: RecordsInput, now = new Date()): string {
  const words = input.query?.trim() ? named(input.query) : []
  // "My records" and "vinyl" name no record.
  const all = !words.length || words.every((w) => NOISE.has(w))
  const about = all ? '' : ` for "${oneLine(input.query, 80)}"`
  const page = input.page ?? 1

  // Sides A and B in one sitting are one play of the record (ADR 0090).
  const hit = new Map(plays.map((p) => [p, recordForPlay(p, records)?.record ?? null]))
  const nameKey = (p: ShelfPlay): string => `${matchKey(p.artist)}|${matchKey(p.album)}`
  const groups = groupPlays(plays, (p) => { const r = hit.get(p); return r ? `copy:${r.record_copy_id}` : nameKey(p) })
    .map((g) => {
      const r = hit.get(g[0]) ?? null
      return { record: r, title: r?.title ?? g[0].album, artist: r?.artist ?? g[0].artist, at: g[0].startedAt, sides: g.flatMap((p) => p.side ?? []) }
    }).sort((a, b) => b.at.getTime() - a.at.getTime())
  const name = (r: { title: string; artist: string | null }): string => [oneLine(r.title, 60), oneLine(r.artist, 40)].filter(Boolean).join(', ')
  const fits = (r: { title: string; artist: string | null }): boolean => all || starts(words, `${r.title} ${r.artist ?? ''}`)
  const onIt = (r: OwnedRecord): boolean => r.tracks.some((t) => starts(words, `${t.title} ${r.artist ?? ''}`))
  const hint = (): string => suggest(near(ask(input.query), [...records, ...groups].flatMap((r) => [r.title, r.artist])), 'leave out query for every record')

  if (input.when?.trim()) {
    const w = parseWhen(input.when, now)
    const direct = groups.filter(fits)
    const mine = direct.length ? direct : groups.filter((g) => g.record && onIt(g.record))
    const hits = mine.filter((g) => (!w.from || g.at >= w.from) && (!w.to || g.at < w.to))
    if (!hits.length) {
      return `none: no record on the turntable${about}${during(w)}.\n${mine.length ? `try: leave out when. The latest was ${stamp(mine[0].at)}: ${name(mine[0])}` : hint()}`
    }
    const { shown, first, foot } = slice(hits, page, RECORDS)
    const counts = new Map<string, number>()
    for (const g of hits) counts.set(name(g), (counts.get(name(g)) ?? 0) + 1)
    const most = [...counts].filter(([, c]) => c > 1).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, c]) => `${n} (${c})`).join('; ')
    return [
      `You have played records ${plural(hits.length, 'time')}${about}${during(w)}, newest first:`,
      ...shown.map((g, i) => `${first + i}. ${stamp(g.at)}: ${name(g)}${g.sides.length ? `, side ${g.sides.join(' and ')}` : ''}`),
      foot, page === 1 ? row('Played most', most) : '',
    ].filter(Boolean).join('\n')
  }

  const direct = records.filter(fits)
  const hits = direct.length ? direct : records.filter(onIt)
  if (!hits.length) return `none: you own no record${about}.\n${hint()}`
  const rows = hits.map((r) => {
    const mine = groups.filter((g) => g.record === r)
    return { r, plays: mine.length, last: mine[0]?.at }
  }).sort((a, b) => b.plays - a.plays || a.r.title.localeCompare(b.r.title))
  const { shown, first, foot } = slice(rows, page, RECORDS)
  return [
    `You own ${plural(hits.length, 'record')}${about}${hits.length > 1 ? ', the most played on the turntable first' : ''}:`,
    ...shown.map(({ r, plays: n, last }, i) => `${first + i}. ${[
      `${name(r)}${r.year ? ` (${r.year})` : ''}`,
      r.format === 'single' ? 'single' : '', r.signed ? 'signed' : '', r.status === 'lent_out' ? 'lent out' : '',
      n ? `played ${plural(n, 'time')}, last ${dayName(osloDay(last))}` : 'never played',
    ].filter(Boolean).join('; ')}`),
    foot,
  ].filter(Boolean).join('\n')
}

export async function getRecords(input: RecordsInput, now = new Date()): Promise<string> {
  parseWhen(input.when, now)
  const [owned, plays] = await Promise.all([
    fetchOwnedRecords(),
    getDb().select({
      id: vinylPlays.id, artist: vinylPlays.artistName, album: vinylPlays.albumName, startedAt: vinylPlays.startedAt,
      tekarenRecordCopyId: vinylPlays.tekarenRecordCopyId, side: vinylPlays.side, endedAt: vinylPlays.endedAt,
    }).from(vinylPlays),
  ])
  // Without the shelf, what was played is still known, but not what is owned.
  if (owned.error && !input.when?.trim()) {
    throw new ToolError("The record shelf didn't answer. Say so, and suggest trying again in a moment.")
  }
  return answerRecords(owned.records, plays, input, now)
}

// ── get_music_races ──────────────────────────────────────────────────────────

const getMusicRacesShape = {
  race: z.string().optional().describe('An artist or album in the race. Leave out for all'),
}

export interface Race {
  a: { label: string; plays: number }
  b: { label: string; plays: number }
  /** Other names the race is found by, such as the artist of two albums. */
  names: string[]
  over: boolean
  passed: Date | null
  /** Plays a day by which the one behind closes in, over 90 days. */
  closing: number | null
}

export function answerRaces(all: Race[], query: string | undefined, now = new Date()): string {
  const words = query?.trim() ? named(query).filter((w) => !['vs', 'mot', 'race', 'kapplop', 'kapplopet'].includes(w)) : []
  const hits = words.length ? all.filter((r) => starts(words, [r.a.label, r.b.label, ...r.names].join(' '))) : all
  if (!hits.length) {
    return all.length
      ? `none: no race for "${oneLine(query, 80)}".\ntry: ${all.map((r) => `${r.a.label} vs ${r.b.label}`).join(' or ')}`
      : 'none: no races are set up.'
  }
  const line = (r: Race): string => {
    const [front, back] = r.a.plays >= r.b.plays ? [r.a, r.b] : [r.b, r.a]
    const gap = front.plays - back.plays
    const score = `${front.label} ${front.plays}, ${back.label} ${back.plays}`
    if (r.over) return `Finished: ${front.label} won over ${back.label}${r.passed ? `, and took the lead ${dayName(osloDay(r.passed))}` : ''}. Plays now: ${score}.`
    if (!gap) return `Going on: ${front.label} and ${back.label} are level. Plays: ${score}.`
    const days = r.closing && r.closing > 0 ? Math.ceil(gap / r.closing) : null
    return `Going on: ${front.label} leads ${back.label} by ${plural(gap, 'play')}. Plays: ${score}. ${
      days ? `At the pace of the last 90 days ${back.label} catches up around ${dayName(osloDay(new Date(now.getTime() + days * DAY)))}.`
        : `${back.label} has not been closing in the last 90 days.`}`
  }
  return [...hits].sort((x, y) => Number(x.over) - Number(y.over)).map(line).join('\n')
}

export async function getMusicRaces(input: { race?: string }): Promise<string> {
  const races = await Promise.all(getRaces().map(async (def): Promise<Race> => {
    const r = await getScrobbleRace({ race_id: def.id, pace_days: 90 })
    if (!('leader' in r) || !r.leader || !r.challenger || !r.pace) throw new Error(`race ${def.id}: no standings`)
    const passed = r.notifications?.overtaken_at ?? null
    // The pace is how fast the challenger gains, whoever is in front.
    const net = r.pace.challenger_plays_per_day - r.pace.leader_plays_per_day
    return {
      a: { label: r.leader.label, plays: r.leader.plays }, b: { label: r.challenger.label, plays: r.challenger.plays },
      names: [def.title, r.leader.artist, r.challenger.artist],
      over: def.archived || !!passed, passed: passed && new Date(passed),
      closing: r.leader.plays >= r.challenger.plays ? net : -net,
    }
  }))
  return answerRaces(races, input.race)
}

export function registerMusicTools(server: McpServer): void {
  skiffTool(server, 'get_listening', 'What is playing now, or the most played music in a period.', getListeningShape, (i) => getListening(i))
  skiffTool(server, 'get_artist_plays', 'How often one artist, song or album was played, and since when.', getArtistPlaysShape, (i) => getArtistPlays(i))
  skiffTool(server, 'get_records', 'Vinyl records the user owns, or has played on the turntable.', getRecordsShape, (i) => getRecords(i))
  skiffTool(server, 'get_music_races', 'Who leads a race between two artists or albums in plays.', getMusicRacesShape, (i) => getMusicRaces(i))
}
