import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { and, getTableColumns, sql } from 'drizzle-orm'
import { z } from 'zod'
import { getDb } from '../../db/client.js'
import { gigCatalog } from '../../db/schema.js'
import { toOsloWallTime } from '../../lib/oslo-time.js'
import { buildGigConditions, reviewsExpr, rsvpStatusExpr } from '../tools/gigs.js'
import { getTheatre, type TheatreVisit } from '../tools/theatre.js'
import { ask, has, hasOne, isOne, mostOf, near, yearOf, type Ask } from './match.js'
import { dayName, list, MAX_ONE, oneLine, PAGE_SIZE, plural, type Item } from './text.js'
import { skiffTool, ToolError } from './tool.js'
import { isoDays, parseWhen, type Window } from './when.js'

export const PAGE = z.number().int().min(1).max(100).optional().describe('2 for the next ones')

export const osloDay = (d: Date): string => toOsloWallTime(d).slice(0, 10)
export const during = (w: Window): string => (w.from || w.to ? `, ${w.label}` : '')
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x) : [])

/** A day against a window. A night is a date, so the window's ends are taken as Oslo dates. */
function within(day: string | null, w: Window): boolean {
  if (!w.from && !w.to) return true
  return !!day && (!w.from || day >= osloDay(w.from)) && (!w.to || day < osloDay(w.to))
}

/** The window asked for, or the coming weekend, Friday or August when the latest one holds nothing. */
export function windowed<T>(rows: T[], day: (t: T) => string | null, when: string | undefined, now: Date): { w: Window; hits: T[] } {
  const w = parseWhen(when, now)
  const hits = rows.filter((r) => within(day(r), w))
  if (!hits.length) {
    const next = parseWhen(when, now, 'all', true)
    const ahead = rows.filter((r) => within(day(r), next))
    if (ahead.length) return { w: next, hits: ahead }
  }
  return { w, hits }
}

export function slice<T>(rows: T[], page: number, size = PAGE_SIZE): { shown: T[]; first: number; foot: string } {
  const pages = Math.ceil(rows.length / size)
  if (page > pages) throw new ToolError(`There ${pages === 1 ? 'is only 1 page' : `are only ${pages} pages`}. Ask for page ${pages}${pages > 1 ? ' or lower' : ''}.`)
  const first = (page - 1) * size + 1
  const shown = rows.slice(first - 1, first - 1 + size)
  const left = rows.length - first + 1 - shown.length
  return { shown, first, foot: left > 0 ? `and ${left} more: page ${page + 1} of ${pages}` : '' }
}

// ── gigs ─────────────────────────────────────────────────────────────────────

interface Song { title: string; encore: boolean; cover: string | null }
export interface Gig {
  url: string
  date: string | null
  title: string | null
  artists: string[]
  headliners: string[]
  venue: string | null
  city: string | null
  tour: string | null
  festival: string | null
  notes: string | null
  doors: string | null
  start: Date | null
  /** interested, going, attended, or null when the origin never said. */
  status: string | null
  /** scheduled, cancelled, postponed or completed: the concert's own state. */
  concert: string | null
  reviews: string[]
  sets: { artist: string | null; songs: Song[] }[]
}

export async function loadGigs(): Promise<Gig[]> {
  const rows = await getDb()
    .select({ ...getTableColumns(gigCatalog), rsvp: rsvpStatusExpr, reviews: reviewsExpr })
    .from(gigCatalog)
    .where(and(...buildGigConditions({})))
    .orderBy(sql`gig_catalog.gig_date DESC NULLS LAST, gig_catalog.id DESC`)
  return rows.map((r) => {
    const lineup = (Array.isArray(r.lineup) ? r.lineup : []) as { artistUrl?: string; name?: string; role?: string }[]
    const sets = (Array.isArray(r.setlists) ? r.setlists : []) as { artistUrl?: string; entries?: Record<string, unknown>[] }[]
    const artists = strings(r.artistNames)
    const headliners = lineup.filter((a) => a.role === 'headliner' && a.name).map((a) => a.name!)
    return {
      url: r.concertUrl, date: r.gigDate, title: r.title, artists,
      headliners: headliners.length ? headliners : artists.slice(0, 1),
      venue: r.venueName, city: r.venueCity, tour: r.tourName, festival: r.festivalName, notes: r.notes,
      doors: r.doorsTime, start: r.startAt, status: r.rsvp, concert: r.concertStatus, reviews: strings(r.reviews),
      sets: sets.map((s) => ({
        artist: lineup.find((a) => a.artistUrl && a.artistUrl === s.artistUrl)?.name ?? null,
        songs: (Array.isArray(s.entries) ? s.entries : []).filter((e) => typeof e.songTitle === 'string' && e.songTitle)
          .map((e) => ({
            title: e.songTitle as string,
            encore: e.isEncore === true,
            cover: e.isCover === true ? (typeof e.coverOfArtist === 'string' && e.coverOfArtist) || 'someone else' : null,
          })),
      })).filter((s) => s.songs.length),
    }
  })
}

const off = (g: Gig): boolean => g.concert === 'cancelled' || g.concert === 'postponed'
export const isAhead = (g: Gig, today: string): boolean => g.status !== 'attended' && !!g.date && g.date >= today
/** Been to: said so, or a ticket for a night that has passed. */
export const isSeen = (g: Gig, today: string): boolean =>
  g.status === 'attended' || (!!g.date && g.date < today && g.status !== 'interested' && !off(g))

const songsOf = (g: Gig): string[] => g.sets.flatMap((s) => s.songs.map((x) => x.title))
const placesOf = (g: Gig): (string | null)[] => [g.venue, g.city, g.festival, g.tour]
const headOf = (g: Gig): (string | null)[] => [...g.artists, ...placesOf(g), g.title?.replace(/\d{4}-\d{2}-\d{2}/, '') ?? null]

type Found = { gigs: Gig[]; by: 'name' | 'song' | 'text' }

/**
 * The gigs a query means. A name is looked for in the best place first, and only there:
 * a write-up that mentions Kaizers is not a time Kaizers was seen.
 */
export function matchGigs(gigs: Gig[], a: Ask): Found {
  if (!a.words.length) return { gigs, by: 'name' }
  const tiers: [Found['by'], (g: Gig) => boolean][] = [
    ['name', (g) => isOne(a, g.artists)],
    ['name', (g) => isOne(a, placesOf(g))],
    ['song', (g) => isOne(a, songsOf(g))],
    ['name', (g) => hasOne(a.words, g.artists)],
    ['name', (g) => has(a.words, headOf(g))],
    ['song', (g) => hasOne(a.words, songsOf(g))],
    ['text', (g) => has(a.words, [...headOf(g), g.notes, ...g.reviews, ...songsOf(g)])],
  ]
  for (const [by, test] of tiers) {
    const hits = gigs.filter(test)
    if (hits.length) return { gigs: hits, by }
  }
  return { gigs: [], by: 'name' }
}

/** "Bastard Natt: Kaizers Orchestra, Folken, Stavanger". */
function nameOf(g: Gig, a?: Ask): string {
  // The origin makes a title of artist, venue and date when nobody gave the night a name.
  const made = !g.title || (!!g.venue && g.title.includes(g.venue)) || g.artists.includes(g.title) || /\d{4}-\d{2}-\d{2}/.test(g.title)
  const asked = a?.words.length ? g.artists.filter((n) => hasOne(a.words, [n])) : []
  const main = [...new Set([...g.headliners.slice(0, 3), ...asked])]
  const rest = g.artists.filter((n) => !main.includes(n))
  const support = rest.length ? ` with ${rest.slice(0, 3).join(', ')}${rest.length > 3 ? ' and more' : ''}` : ''
  const where = [g.festival && g.festival !== g.title ? g.festival : null, g.venue, g.city].filter(Boolean).join(', ')
  const who = main.length ? `${main.join(', ')}${support}` : ''
  return [made ? '' : `${g.title}:`, [who, where].filter(Boolean).join(', ') || (made ? 'unknown' : '')].filter(Boolean).join(' ')
}

export function until(day: string, today: string): string {
  const n = Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000)
  return n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`
}

function gigLead(g: Gig, today: string): string {
  const marks = [
    isAhead(g, today) ? until(g.date!, today) : '',
    g.status === 'interested' ? 'interested, no ticket yet' : '',
    off(g) ? g.concert! : '',
  ].filter(Boolean)
  return `${g.date ? dayName(g.date) : 'date unknown'}${marks.length ? `, ${marks.join(', ')}` : ''}:`
}

const findGigsShape = {
  query: z.string().optional().describe('Artist, venue, city, festival or song. Leave out for all'),
  when: z.string().optional().describe('Time, for example upcoming, this year, 2025 or 2026-12-15. Leave out for all'),
  page: PAGE,
}

type FindInput = { query?: string; when?: string; page?: number }

export function answerGigs(gigs: Gig[], input: FindInput, now = new Date()): string {
  const { query, when: time } = yearOf(input.query, input.when)
  const a = ask(query)
  const today = osloDay(now)
  const when = time ?? (a.ahead ? 'upcoming' : undefined)
  const all = gigs.filter((g) => isSeen(g, today) || isAhead(g, today))
  const found = matchGigs(all, a)
  const { w, hits } = windowed(found.gigs, (g) => g.date, when, now)
  const named = a.words.length ? `"${oneLine(a.words.map((x) => x.shown).join(' '), 80)}"` : ''

  if (!hits.length) {
    const hint = found.gigs.length
      ? `try: leave out when. The nearest is ${closest(found.gigs, today)}`
      : named
        ? suggest(near(a, all.flatMap((g) => [...g.artists, ...placesOf(g)])), 'an artist, a venue or a city')
        : 'try: another time, or leave out when'
    return `none: no gigs${named ? ` for ${named}` : ''}${during(w)}.\n${hint}`
  }

  const seen = hits.filter((g) => isSeen(g, today))
  const ahead = hits.filter((g) => !isSeen(g, today)).reverse()
  const item = (g: Gig): Item => ({ before: gigLead(g, today), text: nameOf(g, a), after: g.url })
  const page = input.page ?? 1

  if (!seen.length) {
    const { shown, first, foot } = slice(ahead, page)
    const head = `${plural(ahead.length, 'gig')} to come${named ? ` for ${named}` : ''}${w.from && !w.to ? '' : during(w)}, soonest first:`
    return list(head, shown.map(item), first, foot)
  }

  // The first line holds one count, what has been seen. A small model takes any number near
  // it for the answer, so what is still to come goes last, by date and without a count.
  const { shown, first, foot } = slice(seen, page)
  const what = found.by === 'song' ? `You have heard ${named} live at` : 'You have been to'
  const about = !named || found.by === 'song' ? '' : found.by === 'text' ? ` mentioning ${named}` : ` for ${named}`
  const order = seen.length <= PAGE_SIZE ? 'Newest first' : page === 1 ? 'The newest of them' : 'More of them'
  const sums = page > 1 ? [] : [
    seen.length > PAGE_SIZE ? row('seen most', mostOf(seen.flatMap((g) => g.artists), 5)) : '',
    seen.length > PAGE_SIZE ? row('visited most', mostOf(seen.map((g) => g.venue), 3)) : '',
    seen.length > PAGE_SIZE && !w.from && !w.to ? row('by year', years(seen)) : '',
    ahead.length ? row('still to come', ahead.slice(0, 3).map((g) => `${gigLead(g, today)} ${nameOf(g, a)}`).join('; ')) : '',
  ]
  return list(`${what} ${plural(seen.length, 'gig')}${about}${during(w)}. ${order}:`, shown.map(item), first,
    [foot, ...sums].filter(Boolean).join('\n'))
}

export const row = (name: string, value: string): string => (value ? `${name}: ${value}` : '')

function years(gigs: Gig[]): string {
  const counts = new Map<string, number>()
  for (const g of gigs) if (g.date) counts.set(g.date.slice(0, 4), (counts.get(g.date.slice(0, 4)) ?? 0) + 1)
  return [...counts].slice(0, 12).map(([y, c]) => `${y} had ${c}`).join(', ')
}

function closest(gigs: Gig[], today: string): string {
  const dated = gigs.filter((g) => g.date)
  const gap = (g: Gig): number => Math.abs(Date.parse(g.date!) - Date.parse(today))
  const g = dated.sort((x, y) => gap(x) - gap(y))[0]
  return g ? `${dayName(g.date!)} ${nameOf(g)}` : 'undated'
}

export const suggest = (names: string[], other: string): string => `try: ${names.length ? names.join(' or ') : other}`

// ── get_gig ──────────────────────────────────────────────────────────────────

const getGigShape = {
  gig: z.string().min(1).describe('The date, the artist or both, for example Kaizers 2026-10-24'),
}

export function answerGig(gigs: Gig[], input: { gig: string }, now = new Date()): string {
  const today = osloDay(now)
  const all = gigs.filter((g) => isSeen(g, today) || isAhead(g, today))
  const text = isoDays(input.gig.trim())
  const date = /\d{4}-\d{2}-\d{2}/.exec(text)?.[0]
  const byUrl = all.filter((g) => text.includes(g.url))
  const { query, when: year } = yearOf(text.replace(date ?? '', ' '), undefined)
  const a = ask(query)
  const onDate = all.filter((g) => date ? g.date === date : !year || g.date?.startsWith(year))
  if (date && !onDate.length) return `none: no gig on ${date}.\ntry: find_gigs with when ${date.slice(0, 4)}`

  let hits = byUrl.length ? byUrl : matchGigs(onDate, a).gigs
  // The date says which one, however the name was spelled.
  if (!hits.length && date) hits = onDate
  if (!hits.length) {
    return `none: no gig for "${oneLine(text, 80)}".\n${
      suggest(near(a, all.flatMap((g) => [...g.artists, ...placesOf(g)])), 'find_gigs, then the date of one of them')}`
  }

  const ahead = hits.filter((g) => !isSeen(g, today)).reverse()
  const seen = hits.filter((g) => isSeen(g, today))
  const g = (a.ahead ? ahead[0] : undefined) ?? seen[0] ?? ahead[0]
  const others = hits.filter((x) => x !== g && x.date).slice(0, 8).map((x) => dayName(x.date!))
  const songs = g.sets.reduce((n, s) => n + s.songs.length, 0)
  const top = [
    `${gigLead(g, today)} ${nameOf(g, a)}`,
    row('tour', g.tour ?? ''),
    g.start ? `starts ${toOsloWallTime(g.start).slice(11)} Oslo time` : '',
    row('doors', g.doors?.slice(0, 5) ?? ''),
    g.notes ? `about: ${oneLine(g.notes, 400)}` : '',
    isAhead(g, today) ? '' : g.reviews.length ? `You wrote: ${oneLine(g.reviews.join(' '), 1200)}` : 'You wrote nothing about it.',
    isAhead(g, today) ? '' : songs ? `Setlist, ${plural(songs, 'song')}:` : 'The setlist is not on record.',
  ].filter(Boolean)
  const foot = [g.url, others.length ? `This is the ${a.ahead && ahead[0] === g ? 'next' : 'latest'} that fits. The others: ${others.join(', ')}` : '']
    .filter(Boolean)
  let room = MAX_ONE - [...top, ...foot].join('\n').length - 20
  const lines: string[] = []
  for (const s of g.sets) {
    if (g.sets.length > 1 && s.artist) lines.push(`${s.artist}:`)
    s.songs.forEach((x, i) => lines.push(
      `${i + 1}. ${x.title}${x.cover ? ` (cover of ${x.cover})` : ''}${x.encore ? ' (encore)' : ''}`))
  }
  const kept = lines.filter((l) => (room -= l.length + 1) > 0)
  return [...top, ...kept, kept.length < lines.length ? 'and more songs' : '', ...foot].filter(Boolean).join('\n')
}

// ── find_theatre ─────────────────────────────────────────────────────────────

const findTheatreShape = {
  query: z.string().optional().describe('Play, theatre, actor, writer or director. Leave out for all'),
  when: z.string().optional().describe('Time, for example this year, last month, 2025 or 2026-11. Leave out for all'),
  page: PAGE,
}

const CREDITS = ['actor', 'performer', 'playwright', 'orig_creator', 'director', 'composer', 'choreographer'] as const
const peopleOf = (v: TheatreVisit): string[] => CREDITS.flatMap((k) => v[k])

/** NeoDB joins the play's name and the staging's, so a title often comes twice. */
export function playTitle(t: string | null, places: string[] = []): string {
  const title = (t ?? 'untitled').trim().replace(/^(.{4,}?) \1(?= |$)/, '$1')
  // «Julekort Den Nationale Scene 2026» is the play, the theatre and the season.
  const bare = title.replace(/ \d{4}$/, '')
  const place = places.find((p) => p && bare.endsWith(` ${p}`))
  return place ? bare.slice(0, -place.length).replace(/[\s,–-]+$/, '') || title : title
}

function visitItem(v: TheatreVisit, a: Ask, full: boolean): Item {
  const roles = v.cast as { name?: string; role?: string }[]
  const withRole = (n: string): string => {
    const role = roles.find((c) => c.name === n)?.role
    return role ? `${n} as ${role}` : n
  }
  const players = [...v.actor, ...v.performer]
  const asked = a.words.length ? players.filter((n) => hasOne(a.words, [n])) : []
  const cast = full ? [...new Set([...asked, ...players])].slice(0, 6) : asked.slice(0, 3)
  const title = playTitle(v.title, [...v.troupe, ...v.venue])
  const about = [
    [title, ...v.troupe.filter((t) => !title.includes(t)), ...v.venue].join(', '),
    v.status === 'dropped' ? 'left early' : '',
    row('by', [...v.playwright, ...v.orig_creator].join(', ')),
    full || hasOne(a.words, v.director) && a.words.length ? row('director', v.director.join(', ')) : '',
    row('with', cast.map(withRole).join(', ')),
  ].filter(Boolean).join('; ')
  const day = v.seen_at ? dayName(osloDay(new Date(v.seen_at))) : 'date unknown'
  const text = v.comment ? `You wrote: ${v.comment}` : full && v.description ? `About: ${v.description}` : ''
  return { before: `${day}: ${oneLine(about, full ? 400 : 120)}.`, text, after: v.mark_url ?? '' }
}

export function answerTheatre(all: TheatreVisit[], input: FindInput, now = new Date()): string {
  const { query, when } = yearOf(input.query, input.when)
  const a = ask(query)
  const w = parseWhen(when ?? (a.ahead ? 'upcoming' : undefined), now)
  const tiers: ((v: TheatreVisit) => boolean)[] = [
    (v) => has(a.words, [v.title, v.orig_title, ...v.troupe, ...v.venue, v.description, ...peopleOf(v)]),
    (v) => has(a.words, [v.title, v.comment, ...peopleOf(v), ...(v.cast as { role?: string }[]).map((c) => c.role)]),
  ]
  const found = !a.words.length ? all : tiers.map((t) => all.filter(t)).find((r) => r.length) ?? []
  const hits = found.filter((v) => within(v.seen_at && osloDay(new Date(v.seen_at)), w))
  const named = a.words.length ? ` for "${oneLine(a.words.map((x) => x.shown).join(' '), 80)}"` : ''

  if (!hits.length) {
    const hint = w.from && w.from > now || w.label === 'upcoming'
      ? 'This log only holds theatre already seen. Say so: a coming play would be in the calendar'
      : found.length ? 'try: leave out when'
        : named ? suggest(near(a, all.flatMap((v) => [playTitle(v.title), ...v.troupe, ...v.venue, ...peopleOf(v)])), 'a play, a theatre or an actor')
          : 'try: another time, or leave out when'
    return `none: no theatre visits${named}${during(w)}.\n${hint}`
  }
  const page = input.page ?? 1
  const { shown, first, foot } = slice(hits, page)
  const one = hits.length <= PAGE_SIZE
  const head = one
    ? `${plural(hits.length, 'theatre visit')}${named}${during(w)}, newest first:`
    : `${hits.length} theatre visits in total${named}${during(w)}. ${page === 1 ? 'The newest of them' : 'More of them'}:`
  const most = one || page > 1 ? '' : row('seen most', mostOf(hits.flatMap((v) => v.troupe), 3))
  return list(head, shown.map((v) => visitItem(v, a, hits.length <= 3)), first, [foot, most].filter(Boolean).join('\n'))
}

export async function findGigs(input: FindInput): Promise<string> {
  parseWhen(input.when) // a time it does not know is said before the archive is read
  return answerGigs(await loadGigs(), input)
}

export const getGig = async (input: { gig: string }): Promise<string> => answerGig(await loadGigs(), input)

export async function findTheatre(input: FindInput): Promise<string> {
  parseWhen(input.when)
  const { visits } = await getTheatre({
    has_comment: false, include_hidden: false, sort_by: 'seen_at', sort_order: 'desc', limit: 2000, page: 1,
  })
  return answerTheatre(visits, input)
}

export function registerStageTools(server: McpServer): void {
  skiffTool(server, 'find_gigs', 'Concerts the user has been to or has coming, and how many.', findGigsShape, findGigs)
  skiffTool(server, 'get_gig', 'One concert in full: the setlist and what the user wrote about it.', getGigShape, getGig)
  skiffTool(server, 'find_theatre', 'Plays and shows the user has seen at the theatre, and how many.', findTheatreShape, findTheatre)
}
