/**
 * Search for the short logs, gigs and theatre: a few hundred rows at most, read whole and
 * matched here. That way a name that is an artist's counts only that artist, and a wrong
 * letter can be answered with the right name.
 */
import { fold, queryWords, type Word } from './text.js'

// Words that say what is asked about, not which one. Folded, as the words are compared.
const NOISE = new Set([
  'konsert', 'konserten', 'konsertar', 'konserter', 'konsertane', 'konsertene', 'concert', 'concerts', 'gig', 'gigs',
  'show', 'shows', 'teater', 'teateret', 'teatret', 'theatre', 'theater', 'forestilling', 'forestillinga', 'forestillingen',
  'forestillingar', 'forestillinger', 'stykke', 'stykket', 'teaterstykke', 'play', 'plays', 'live', 'setlist', 'setliste',
  'med', 'with', 'i', 'in', 'at', 'pa', 'og', 'and', 'the', 'a', 'av', 'of', 'by', 'my', 'min', 'mitt', 'mine', '&',
  'last', 'latest', 'siste', 'sist', 'forste', 'first',
])
const AHEAD = new Set(['next', 'neste', 'upcoming', 'coming', 'komande', 'kommende'])

export interface Ask {
  words: Word[]
  /** The whole query, folded and without the noise, for an exact name. */
  phrase: string
  /** True when a word such as "next" was in it. */
  ahead: boolean
}

export function ask(query: string | undefined): Ask {
  const all = queryWords(query)
  const ahead = all.some((w) => AHEAD.has(w.match))
  const kept = all.filter((w) => !AHEAD.has(w.match) && !NOISE.has(w.shown))

  return { words: kept, phrase: kept.map((w) => w.shown).join(' '), ahead }
}

/** Takes a year out of a query such as "Kaizers 2026", but leaves "The 1975" whole. */
export function yearOf(query: string | undefined, when: string | undefined): { query?: string; when?: string } {
  const year = /(?:^|\s)((?:19|20)\d{2})(?=\s|$)/.exec(query ?? '')?.[1]
  const rest = year ? query!.replace(year, ' ').trim() : ''
  return year && !when?.trim() && ask(rest).words.length ? { query: rest, when: year } : { query, when: when?.trim() || undefined }
}

/** True where every word is somewhere in [texts], taken together. */
export function has(words: Word[], texts: (string | null | undefined)[]): boolean {
  const hay = fold(texts.filter(Boolean).join(' \n '))
  return words.every((w) => hay.includes(w.match))
}

/** True where one of [names] holds every word on its own. */
export const hasOne = (words: Word[], names: (string | null | undefined)[]): boolean => names.some((n) => has(words, [n]))

export const isOne = (a: Ask, names: (string | null | undefined)[]): boolean =>
  names.some((n) => n != null && (fold(n) === a.phrase || ask(n).phrase === a.phrase))

/** The [names] spelled almost like the query, nearest first, for "did you mean". */
export function near(a: Ask, names: (string | null | undefined)[]): string[] {
  const scored = [...new Set(names.filter((n): n is string => !!n))].map((name) => {
    const parts = [fold(name), ...queryWords(name).map((w) => w.shown)]
    // Every word asked for must be close to some word of the name.
    const off = a.words.map((w) => Math.min(...parts.map((p) => distance(w.shown, p) / Math.max(4, w.shown.length))))
    return { name, off: off.length ? Math.max(...off) : 1 }
  })
  return scored.filter((s) => s.off <= 0.34).sort((x, y) => x.off - y.off || x.name.localeCompare(y.name))
    .slice(0, 3).map((s) => s.name)
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    row = next
  }
  return row[b.length]
}

/** The most frequent of [names], as "Folken 3 times, USF 2 times". Those met once are left out. */
export function mostOf(names: (string | null | undefined)[], top: number): string {
  const counts = new Map<string, number>()
  for (const n of names) if (n) counts.set(n, (counts.get(n) ?? 0) + 1)
  return [...counts].filter(([, c]) => c > 1).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, top).map(([n, c]) => `${n} ${c} times`).join(', ')
}
