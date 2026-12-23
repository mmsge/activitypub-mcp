/** Search and text helpers shared by the Skiff tools. */
import { sql, type SQL } from 'drizzle-orm'
import { toOsloWallTime } from '../../lib/oslo-time.js'

/** Longest answer for a list, and for one item, in characters. */
export const MAX_LIST = 2000
export const MAX_ONE = 4000
export const PAGE_SIZE = 10

// One letter for one letter, so the same table works in Postgres' translate().
const FROM = 'øöåäàáâãéèêëíìîïóòôõúùûüñç'
const TO = 'ooaaaaaaeeeeiiiioooouuuunc'

/** Lowercase and fold letters, so «Sorgjerd» and «Sørgjerd» are the same word. */
export function fold(s: string): string {
  return s.toLowerCase().replace(/æ/g, 'ae').replace(/[^\x00-\x7f]/g, (c) => {
    const i = FROM.indexOf(c)
    return i < 0 ? c : TO[i]
  })
}

/** The same folding in SQL. Must agree with fold(); text.db.test.ts holds them together. */
export function foldSql(column: SQL): SQL {
  return sql`translate(replace(lower(${column}), 'æ', 'ae'), ${FROM}, ${TO})`
}

// Scandinavian endings, so «bergensbana» finds «Bergensbanen». Only off a long word, and
// only when enough is left to still mean something.
const ENDING = /(ane|ene|ar|er|en|et|a|e)$/
function stem(word: string): string {
  if (word.length < 7) return word
  const cut = word.replace(ENDING, '')
  return cut.length >= 5 ? cut : word
}

/** A word as it was asked for, and the folded part of it that is searched for. */
export interface Word { shown: string; match: string }

/** The words of a query, folded, without `#`, quotes or endings. At most eight. */
export function queryWords(query: string | undefined): Word[] {
  const words = fold(query ?? '').split(/[\s,;"«»“”()]+/).map((w) => w.replace(/^#+|[.?!:]+$/g, '')).filter(Boolean)
  return [...new Set(words)].slice(0, 8).map((w) => ({ shown: w, match: stem(w) }))
}

/** True where [haystack], already folded, holds [word]. */
export function containsWord(haystack: SQL, word: Word): SQL {
  return sql`${haystack} LIKE ${`%${word.match.replace(/[\\%_]/g, '\\$&')}%`}`
}

/** One line, cut on a word to [max] characters. */
export function oneLine(text: string | null | undefined, max: number): string {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  const cut = flat.slice(0, Math.max(1, max - 1))
  const space = cut.lastIndexOf(' ')
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}

/** "4 December 2026 06:44", in Oslo time. */
export function stamp(d: Date | string | null): string {
  if (!d) return 'undated'
  const wall = toOsloWallTime(new Date(d))
  return `${dayName(wall.slice(0, 10))} ${wall.slice(11)}`
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

/**
 * "4 December 2026", for a date with no time. Never with the day of the week: Gemini Nano
 * translated Wed as "torsdag" and Thu as "tirsdag", also when told to leave it out.
 */
export function dayName(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  return `${d} ${MONTHS[m - 1]} ${y}`
}

export interface Item { before: string; text?: string | null; after?: string }

/**
 * A headline and numbered items inside [MAX_LIST] characters. The items share what room
 * the fixed parts leave, so two posts are shown nearly whole and ten are cut short.
 */
export function list(head: string, items: Item[], first = 1, foot = '', max = MAX_LIST): string {
  const fixed = head.length + foot.length + 2 +
    items.reduce((n, i) => n + i.before.length + (i.after?.length ?? 0) + 8, 0)
  const room = Math.min(600, Math.max(40, Math.floor((max - fixed) / Math.max(1, items.length))))
  const lines = items.map((i, n) =>
    [`${first + n}. ${i.before}`, i.text ? oneLine(i.text, room) : '', i.after ?? ''].filter(Boolean).join(' '))
  return [head, ...lines, foot].filter(Boolean).join('\n')
}

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`
