import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { desc, sql } from 'drizzle-orm'
import { z } from 'zod'
import { getDb } from '../../db/client.js'
import { trainTrips } from '../../db/schema.js'
import { ask, mostOf, near, yearOf } from './match.js'
import { during, osloDay, PAGE, row, slice, suggest, until, windowed } from './stage.js'
import { dayName, fold, list, oneLine, PAGE_SIZE, plural, type Item } from './text.js'
import { skiffTool } from './tool.js'
import { parseWhen } from './when.js'

export interface Trip {
  from: string
  to: string
  /** The clock at each station, "2027-03-19 23:01". */
  leaves: string
  arrives: string | null
  departureAt: Date
  arrivalAt: Date | null
  journey: string | null
  code: string | null
  name: string | null
  operator: string | null
  mode: string | null
  km: number | null
  delay: number | null
  night: boolean
  tags: string[]
}

export async function loadTrips(): Promise<Trip[]> {
  const rows = await getDb().select({
    from: trainTrips.fromStation, to: trainTrips.toStation,
    leaves: sql<string>`to_char(${trainTrips.departureLocal}, 'YYYY-MM-DD HH24:MI')`,
    arrives: sql<string | null>`to_char(${trainTrips.arrivalLocal}, 'YYYY-MM-DD HH24:MI')`,
    departureAt: trainTrips.departureAt, arrivalAt: trainTrips.arrivalAt,
    journey: trainTrips.journey, code: trainTrips.trainCode, name: trainTrips.trainName,
    operator: trainTrips.operator, mode: trainTrips.mode, km: trainTrips.distanceKm,
    delay: trainTrips.delay, night: trainTrips.night, tags: trainTrips.tags,
  }).from(trainTrips).orderBy(desc(trainTrips.departureAt), desc(trainTrips.id))
  return rows.map((r) => ({ ...r, tags: r.tags ?? [] }))
}

// A trip is taken once it has left. Viaduct's own status stays "Planned" until somebody
// edits it, so it is never read (ADR 0031).
const taken = (t: Trip, now: Date): boolean => t.departureAt <= now
const underWay = (t: Trip, now: Date): boolean => taken(t, now) && !!t.arrivalAt && t.arrivalAt > now
const dayOf = (t: Trip): string => t.leaves.slice(0, 10)

// ── what a place means ───────────────────────────────────────────────────────

const NOISE = new Set([
  'tog', 'toget', 'togtur', 'togturen', 'togturar', 'togturer', 'togturane', 'togreise', 'togreisa', 'togreiser',
  'train', 'trains', 'trip', 'trips', 'tur', 'turen', 'turar', 'turer', 'reise', 'reisa', 'reisen', 'reiser', 'journey',
  'station', 'stasjon', 'stasjonen', 'last', 'latest', 'sist', 'siste', 'forste', 'first', 'neste', 'next',
  'upcoming', 'coming', 'komande', 'kommende', 'i', 'in', 'the', 'med', 'with', 'my', 'min', 'mi', 'mine', 'pa', 'on', 'by',
  'fra', 'from', 'til', 'to', 'og', 'and', 'mellom', 'between', 'via',
])
const NIGHT = new Set(['natt', 'nattog', 'nattoget', 'nattogtur', 'nattogturar', 'night', 'sleeper', 'overnight'])

// Names the archive writes in the station's or operator's own language.
const ALIAS: Record<string, string> = {
  copenhagen: 'kobenhavns', kopenhagen: 'kobenhavns', gothenburg: 'goteborgs', cologne: 'koln', brussels: 'brussel',
  munich: 'munchen', prague: 'praha', vienna: 'wien', luxemburg: 'luxembourg',
  sj: 'statens jarnvagar', dsb: 'danske statsbaner', sncf: 'chemins de fer francais', ns: 'nederlandse spoorwegen',
  sbb: 'schweizerische bundesbahnen',
}

const tokens = (s: string | null | undefined): string[] => fold(s ?? '').split(/[^\p{L}\p{N}]+/u).filter(Boolean)
const wordsOf = (s: string): string[] =>
  tokens(s).filter((w) => !NOISE.has(w)).flatMap((w) => (Object.hasOwn(ALIAS, w) ? ALIAS[w].split(' ') : [w]))

const whole = (words: string[], text: string | null): boolean => {
  const have = tokens(text)
  return words.length > 0 && words.every((w) => have.includes(w))
}
const begins = (words: string[], text: string | null): boolean => {
  const have = tokens(text)
  return words.length > 0 && words.every((w) => have.some((h) => h.startsWith(w)))
}

interface Found {
  trips: Trip[]
  label: string
  /** For one station asked about without a direction: does this name mean it? */
  station?: (name: string) => boolean
}

/**
 * The trips a place means: a station, two stations, a named journey or an operator. The
 * best reading with a hit wins, and a word that is a whole name goes before one that
 * only begins it, so "Ski" is not Skien.
 */
export function matchTrips(trips: Trip[], place: string | undefined): Found {
  const said = oneLine(place, 80)
  let text = fold(said)
  const night = tokens(text).some((w) => NIGHT.has(w))
  if (night) {
    trips = trips.filter((t) => t.night)
    text = text.split(' ').filter((w) => !NIGHT.has(w)).join(' ')
  }
  const note = night ? ' by night train' : ''
  const words = wordsOf(text)
  if (!words.length) return { trips, label: note }

  const named = trips.filter((t) => t.journey && tokens(t.journey).join(' ') === tokens(text).join(' '))
  if (named.length) return { trips: named, label: ` on "${named[0].journey}"${note}` }

  const best = (test: (is: typeof whole) => (t: Trip) => boolean): Trip[] => {
    const exact = trips.filter(test(whole))
    return exact.length ? exact : trips.filter(test(begins))
  }
  const about = { trips: [] as Trip[], label: ` for "${said}"` }
  const journeys = (): Found => ({ trips: best((is) => (t) => is(words, t.journey)), label: about.label })

  const way = /^(?:(?:fra|from) )?(.+?) (?:til|to|->|→) (.+)$/.exec(text)
  const pair = way ?? /^(?:(?:mellom|between) )?(.+?)(?: og | and | [-–] |--|–|→| ?[&/,] ?)(.+)$/.exec(text)
  if (pair) {
    const [a, b] = [wordsOf(pair[1]), wordsOf(pair[2])]
    if (a.length && b.length) {
      const hits = best((is) => (t) =>
        (is(a, t.from) && is(b, t.to)) || (!way && is(b, t.from) && is(a, t.to)))
      return hits.length ? { trips: hits, label: `${about.label}${note}` } : journeys()
    }
  }
  const only = /^(fra|from|til|to) /.exec(text)?.[1]
  const from = only !== 'til' && only !== 'to'
  const to = only !== 'fra' && only !== 'from'
  // Oslo S to Oslo lufthavn is neither to nor from Oslo.
  const toward = (is: typeof whole) => (t: Trip): boolean => {
    const [a, b] = [is(words, t.from), is(words, t.to)]
    return from && to ? a || b : a !== b && (from ? a : b)
  }
  const stops = best(toward)
  if (stops.length) {
    const is = stops.some(toward(whole)) ? whole : begins
    return { trips: stops, label: `${about.label}${note}`, station: from && to ? (n) => is(words, n) : undefined }
  }
  const readings: (() => Trip[])[] = [
    // "Bergen Oslo": two stations with nothing between them.
    () => best((is) => (t) => words.length > 1 && words.every((w) => is([w], t.from) !== is([w], t.to))
      && words.some((w) => is([w], t.from)) && words.some((w) => is([w], t.to))),
    () => journeys().trips,
    () => best((is) => (t) => is(words, t.operator)),
    () => best((is) => (t) => is(words, t.name) || is(words, t.code) || t.tags.some((x) => is(words, x))),
  ]
  for (const read of readings) {
    const hits = read()
    if (hits.length) return { trips: hits, label: `${about.label}${note}` }
  }
  return about
}

// ── find_train_trips ─────────────────────────────────────────────────────────

const findShape = {
  place: z.string().optional().describe('Station, "Bergen to Oslo", journey name or operator. Leave out for all'),
  when: z.string().optional().describe('Time, for example upcoming, this year, 2025 or 2026-12. Leave out for all'),
  page: PAGE,
}
type FindInput = { place?: string; when?: string; page?: number }

function tripItem(t: Trip, now: Date): Item {
  const away = taken(t, now) ? '' : `, ${until(dayOf(t), osloDay(now))}`
  const about = [
    `${t.from} to ${t.to}`,
    t.arrives ? `arrives ${t.arrives.slice(11)}` : '',
    t.km === null ? '' : `${t.km} km`,
    t.mode && t.mode !== 'Train' ? t.mode.toLowerCase() : t.night ? 'night train' : '',
    taken(t, now) && t.delay && t.delay > 0 ? `${t.delay} min late` : '',
  ].filter(Boolean).join(', ')
  const text = [t.operator, t.journey ? `journey ${t.journey}` : ''].filter(Boolean).join(', ')
  return { before: `${dayName(dayOf(t))} ${t.leaves.slice(11)}${away}: ${about}.`, text }
}

/** "Unraveled Tour from 19 March 2027": the named journeys, without counts. */
function journeysOf(trips: Trip[]): string {
  const start = new Map<string, string>()
  for (const t of trips) {
    if (t.journey && (!start.has(t.journey) || dayOf(t) < start.get(t.journey)!)) start.set(t.journey, dayOf(t))
  }
  return [...start].slice(0, 6).map(([name, day]) => `${name} from ${dayName(day)}`).join(', ')
}

/**
 * A station asked about without a direction. Nano tends to drop the "til" of "toget til
 * Oslo", so the first line has each direction by itself, and never their sum.
 */
function bothWays(past: Trip[], station: (name: string) => boolean, said: string, time: string): string {
  const to = past.filter((t) => station(t.to) && !station(t.from))
  const from = past.filter((t) => station(t.from) && !station(t.to))
  const inside = past.length - to.length - from.length
  const newest = (t: Trip | undefined, way: string): string => (t ? `The newest ${way}: ${dayName(dayOf(t))} ${t.leaves.slice(11)}, ${t.from} to ${t.to}.` : '')
  return [
    `You have taken ${plural(to.length, 'train trip')} to "${said}", and ${plural(from.length, 'train trip')} from "${said}"${time}.`,
    newest(to[0], 'to'),
    newest(from[0], 'from'),
    inside ? `Not counted, both ends in "${said}": ${plural(inside, 'trip')}.` : '',
    'Both ways together.',
  ].filter(Boolean).join('\n')
}

export function answerTrips(all: Trip[], input: FindInput, now = new Date()): string {
  const { query: place, when: time } = yearOf(input.place, input.when)
  const found = matchTrips(all, place)
  const { w, hits } = windowed(found.trips, dayOf, time ?? (ask(place).ahead ? 'upcoming' : undefined), now)
  // "Upcoming" begins this morning, but a train that has left is no longer to come.
  const upcoming = w.label === 'upcoming'
  const past = upcoming ? [] : hits.filter((t) => taken(t, now))
  const ahead = hits.filter((t) => !taken(t, now)).reverse()
  const live = hits.find((t) => underWay(t, now))
  const riding = live ? `On the train now: ${live.from} to ${live.to}, arrives ${live.arrives!.slice(11)}.` : ''

  if (!past.length && !ahead.length) {
    if (riding) return riding
    const names = all.flatMap((t) => [t.from, t.to, t.journey, t.operator])
    const hint = found.trips.length ? 'try: leave out when'
      : place && !matchTrips(all, place).trips.length
        ? suggest(near(ask(place), names), 'one station, a journey or an operator. A route with a change is not one trip')
        : 'try: another time, or leave out when'
    return `none: no train trips${found.label}${during(w)}.\n${hint}`
  }
  const page = input.page ?? 1
  if (!past.length) {
    const { shown, first, foot } = slice(ahead, page)
    const head = `${plural(ahead.length, 'train trip')} booked${found.label}${upcoming ? '' : during(w)}, soonest first:`
    return list([riding, head].filter(Boolean).join('\n'), shown.map((t) => tripItem(t, now)), first,
      [foot, page > 1 ? '' : row('journeys', journeysOf(ahead))].filter(Boolean).join('\n'))
  }
  // One count in the first line, the trips taken. What is booked goes last, by date.
  const { shown, first, foot } = slice(past, page)
  const long = past.length > PAGE_SIZE
  const order = !long ? 'Newest first' : page === 1 ? 'The newest of them' : 'More of them'
  const next = ahead[0]
  const head = found.station
    ? bothWays(past, found.station, oneLine(place, 80), during(w))
    : `You have taken ${plural(past.length, 'train trip')}${found.label}${during(w)}.`
  return list(
    `${riding ? `${riding}\n` : ''}${head} ${order}:`,
    shown.map((t) => tripItem(t, now)), first,
    [
      foot,
      long && page === 1 ? row('newest journeys', journeysOf(past)) : '',
      next && page === 1 ? `next booked, not counted: ${dayName(dayOf(next))} ${next.leaves.slice(11)} ${next.from} to ${next.to}` : '',
    ].filter(Boolean).join('\n'),
  )
}

export async function findTrainTrips(input: FindInput, now = new Date()): Promise<string> {
  parseWhen(input.when, now) // a time it does not know is said before the archive is read
  return answerTrips(await loadTrips(), input, now)
}

// ── get_train_totals ─────────────────────────────────────────────────────────

const totalsShape = {
  when: z.string().optional().describe('Time, for example this year, last month or 2025. Leave out for all time'),
}

const kmOf = (trips: Trip[]): number => trips.reduce((n, t) => n + (t.km ?? 0), 0)

function kmBy(trips: Trip[], by: (t: Trip) => string | null, top: number): string {
  const groups = new Map<string, Trip[]>()
  for (const t of trips) {
    const k = by(t)
    if (k) groups.set(k, [...(groups.get(k) ?? []), t])
  }
  return [...groups].map(([name, ts]) => ({ name, km: kmOf(ts), n: ts.length }))
    .sort((a, b) => b.km - a.km || a.name.localeCompare(b.name)).slice(0, top)
    .map((g) => `${g.name} ${g.km} km on ${plural(g.n, 'trip')}`).join(', ')
}

function aboard(trips: Trip[]): string {
  const ms = trips.reduce((n, t) => n + (t.arrivalAt ? Math.max(0, t.arrivalAt.getTime() - t.departureAt.getTime()) : 0), 0)
  const minutes = Math.round(ms / 60_000)
  return `${plural(Math.floor(minutes / 60), 'hour')} and ${plural(minutes % 60, 'minute')}`
}

export function answerTotals(all: Trip[], input: { when?: string }, now = new Date()): string {
  const { w, hits } = windowed(all, dayOf, input.when, now)
  const past = w.label === 'upcoming' ? [] : hits.filter((t) => taken(t, now))
  const ahead = hits.filter((t) => !taken(t, now)).reverse()
  const next = ahead[0]
  if (!past.length) {
    return next
      ? `Nothing travelled yet${during(w)}. Booked: ${kmOf(ahead)} km on ${plural(ahead.length, 'train trip')}, the first ${dayName(dayOf(next))}, ${next.from} to ${next.to}.`
      : `none: no train trips${during(w)}.\ntry: another time, or leave out when`
  }
  const longest = past.reduce((a, b) => ((b.km ?? 0) > (a.km ?? 0) ? b : a))
  const ferries = past.filter((t) => t.mode === 'Ferry')
  const months = new Set(past.map((t) => t.leaves.slice(0, 7)))
  const years = new Set(past.map((t) => t.leaves.slice(0, 4)))
  const oldest = past[past.length - 1]
  return [
    `You have travelled ${kmOf(past)} km by train${during(w)}, on ${plural(past.length, 'trip')}, ${aboard(past)} on the train.`,
    w.from ? '' : `First trip: ${dayName(dayOf(oldest))}, ${oldest.from} to ${oldest.to}`,
    `Longest trip: ${longest.from} to ${longest.to}, ${longest.km ?? 0} km, ${dayName(dayOf(longest))}`,
    row('Night trains', String(past.filter((t) => t.night).length)),
    ferries.length ? `Ferries, part of the numbers above: ${kmOf(ferries)} km` : '',
    years.size > 1 ? row('Years, most km first', kmBy(past, (t) => t.leaves.slice(0, 4), 12))
      : months.size > 1 ? row('Months, most km first', kmBy(past, (t) => t.leaves.slice(0, 7), 12)) : '',
    row('Journeys, most km first', kmBy(past, (t) => t.journey, 5)),
    row('Operators, most km first', kmBy(past, (t) => t.operator, 5)),
    row('Stations used most', mostOf(past.flatMap((t) => [t.from, t.to]), 5)),
    next ? `Next booked, not counted: ${dayName(dayOf(next))} ${next.from} to ${next.to}` : '',
  ].filter(Boolean).join('\n')
}

export async function getTrainTotals(input: { when?: string }, now = new Date()): Promise<string> {
  parseWhen(input.when, now)
  return answerTotals(await loadTrips(), input, now)
}

export function registerTrainTools(server: McpServer): void {
  skiffTool(server, 'find_train_trips', 'Train trips the user has taken or has booked, and how many.', findShape, (i) => findTrainTrips(i))
  skiffTool(server, 'get_train_totals', 'How far and how long the user has travelled by train in a period.', totalsShape, (i) => getTrainTotals(i))
}
