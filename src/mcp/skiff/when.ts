/**
 * `when`: a time window in the words a person uses.
 *
 * Gemini Nano gets date sums wrong, so it passes the words on and the server does the
 * sums, in Oslo time. English, Nynorsk and Bokmål, because the model copies the user's
 * own words as often as it translates them.
 */
import { osloWallTimeToDate, toOsloWallTime } from '../../lib/oslo-time.js'

/** Half-open: from <= t < to. Null on a side means no limit there. */
export interface Window {
  from: Date | null
  to: Date | null
  /** How the answer names the window, for example "this week (2026-12-21 to 2026-12-27)". */
  label: string
}

export class WhenError extends Error {}

// A civil date is held as UTC midnight, so adding days never meets a clock change.
const DAY = 86_400_000
const civil = (iso: string): number => Date.parse(`${iso}T00:00:00Z`)
const iso = (day: number): string => new Date(day).toISOString().slice(0, 10)
const midnight = (day: number): Date => osloWallTimeToDate(`${iso(day)}T00:00`)!
const monthStart = (y: number, m: number): number => Date.UTC(y, m, 1)

const span = (from: number, toExclusive: number, name?: string): Window => {
  const last = toExclusive - DAY
  const dates = last === from ? iso(from) : `${iso(from)} to ${iso(last)}`
  return { from: midnight(from), to: midnight(toExclusive), label: name ? `${name} (${dates})` : dates }
}

const MONTHS = [
  /^jan(uary|uar)?$/, /^feb(ruary|ruar)?$/, /^mar(ch|s)?$/, /^apr(il)?$/, /^(may|mai)$/, /^jun[ei]?$/,
  /^jul[yi]?$/, /^aug(ust)?$/, /^sep(t|tember)?$/, /^o[ck]t(ober)?$/, /^nov(ember)?$/, /^de[cs](ember)?$/,
]
/** "24. oktober 2026" as 2026-10-24, since that is how the answers write a day. */
export const isoDays = (text: string): string =>
  text.replace(/(?<!\d)(\d{1,2})\.? ([a-zæøå]+)\.? (\d{4})(?!\d)/gi, (all, d: string, name: string, y: string) => {
    const m = MONTHS.findIndex((re) => re.test(name.toLowerCase()))
    return m < 0 ? all : `${y}-${String(m + 1).padStart(2, '0')}-${d.padStart(2, '0')}`
  })

const DAYS = [
  /^(monday|mandag|mondag|m[åa]ndag)$/, /^(tuesday|tirsdag|tysdag)$/, /^(wednesday|onsdag)$/,
  /^(thursday|torsdag)$/, /^(friday|fredag)$/, /^(saturday|l[øo]rdag|laurdag)$/, /^(sunday|s[øo]ndag|sundag)$/,
]

const WORD = {
  all: /^(all|all time|ever|always|alt|nokon gong|noen gang|nokosinne|noensinne)$/,
  today: /^(today|i dag|idag)$/,
  yesterday: /^(yesterday|i g[åa]r|ig[åa]r)$/,
  week: /^(this week|week|denne veka|denne uka|denne uken|denne veke)$/,
  lastWeek: /^(last week|previous week|f[øo]rre veke|f[øo]rre veka|forrige uke|f[øo]rre uke|sist veke|sist uke)$/,
  weekend: /^(this weekend|weekend|the weekend|last weekend|i helga|i helgen|i helgi|helga|helgen|helg|denne helga|denne helgen|sist helg)$/,
  month: /^(this month|month|denne m[åa]naden|denne m[åa]neden)$/,
  lastMonth: /^(last month|previous month|f[øo]rre m[åa]nad|forrige m[åa]ned|sist m[åa]nad|sist m[åa]ned)$/,
  year: /^(this year|year|i [åa]r|dette [åa]ret)$/,
  lastYear: /^(last year|previous year|i fjor|fjor[åa]ret|f[øo]rre [åa]r|forrige [åa]r)$/,
  upcoming: /^(upcoming|coming|next|future|planned|booked|neste|komande|kommende|framover|fremover)$/,
  tomorrow: /^(tomorrow|i ?morgon|i ?morgen)$/,
  nextWeek: /^(next week|(neste|komande|kommende) (veke|veka|uke|uka|uken))$/,
  nextWeekend: /^(next weekend|(neste|komande|kommende) (helg|helga|helgen))$/,
  nextMonth: /^(next month|(neste|komande|kommende) (m[åa]nad|m[åa]ned))$/,
  nextYear: /^(next year|(neste|komande|kommende) [åa]r|til neste [åa]r)$/,
}

const UNIT = '(day|days|dag|dagar|dager|week|weeks|veke|veker|uke|uker|month|months|m[åa]nad|m[åa]nader|m[åa]ned|m[åa]neder|year|years|[åa]r)'
const NEXT_N = new RegExp(`^(?:the |dei |de )?(?:next|coming|neste|komande|kommende) (\\d{1,4}) ${UNIT}$`)

const LAST_N = new RegExp(`^(?:the )?(?:last|past|siste|dei siste|de siste) (\\d{1,4}) ${UNIT}$`)

const daysIn = (unit: string): number => /^d/.test(unit) ? 1 : /^(w|v|uk)/.test(unit) ? 7 : /^m/.test(unit) ? 30 : 365

/**
 * The window that [input] names. "Weekend", "Friday" and "August" can each mean two, and
 * are the latest one unless [coming] asks for the next one.
 */
export function parseWhen(input: string | undefined, now: Date = new Date(), fallback = 'all', coming = false): Window {
  const text = isoDays((input?.trim() || fallback).toLowerCase().replace(/[.?!]+$/, '').replace(/\s+/g, ' '))
  const ahead = coming && !/^(last|sist|siste|f[øo]rre|forrige) /.test(text)
  const today = civil(toOsloWallTime(now).slice(0, 10))
  const [y, m] = [new Date(today).getUTCFullYear(), new Date(today).getUTCMonth()]
  const weekday = (new Date(today).getUTCDay() + 6) % 7 // Monday is 0
  const monday = today - weekday * DAY

  if (WORD.all.test(text)) return { from: null, to: null, label: 'all time' }
  if (WORD.today.test(text)) return span(today, today + DAY, 'today')
  if (WORD.yesterday.test(text)) return span(today - DAY, today, 'yesterday')
  if (WORD.week.test(text)) return span(monday, monday + 7 * DAY, 'this week')
  if (WORD.lastWeek.test(text)) return span(monday - 7 * DAY, monday, 'last week')
  if (WORD.upcoming.test(text)) return { from: midnight(today), to: null, label: 'upcoming' }
  if (WORD.tomorrow.test(text)) return span(today + DAY, today + 2 * DAY, 'tomorrow')
  if (WORD.nextWeek.test(text)) return span(monday + 7 * DAY, monday + 14 * DAY, 'next week')
  if (WORD.nextMonth.test(text)) return span(monthStart(y, m + 1), monthStart(y, m + 2), 'next month')
  if (WORD.nextYear.test(text)) return span(monthStart(y + 1, 0), monthStart(y + 2, 0), 'next year')
  if (WORD.nextWeekend.test(text) || (ahead && WORD.weekend.test(text) && weekday < 5)) {
    const saturday = monday + (weekday < 5 ? 5 : 12) * DAY
    return span(saturday, saturday + 2 * DAY, 'the coming weekend')
  }
  if (WORD.weekend.test(text)) {
    // The weekend under way, else the one that was. Next weekend holds no posts yet.
    const saturday = weekday >= 5 ? monday + 5 * DAY : monday - 2 * DAY
    return span(saturday, saturday + 2 * DAY, 'the weekend')
  }
  if (WORD.month.test(text)) return span(monthStart(y, m), monthStart(y, m + 1), 'this month')
  if (WORD.lastMonth.test(text)) return span(monthStart(y, m - 1), monthStart(y, m), 'last month')
  if (WORD.year.test(text)) return span(monthStart(y, 0), monthStart(y + 1, 0), 'this year')
  if (WORD.lastYear.test(text)) return span(monthStart(y - 1, 0), monthStart(y, 0), 'last year')

  const back = LAST_N.exec(text)
  if (back) {
    const n = Number(back[1])
    if (n > 0) return span(today + DAY - n * daysIn(back[2]) * DAY, today + DAY, text)
  }
  const on = NEXT_N.exec(text)
  if (on && Number(on[1]) > 0) return span(today, today + Number(on[1]) * daysIn(on[2]) * DAY, text)

  const forward = ahead || /^(next|neste|komande|kommende) /.test(text)
  const bare = text.replace(/^(on|p[åa]|last|sist|next|neste|komande|kommende) /, '')
  const day = DAYS.findIndex((re) => re.test(bare))
  if (day >= 0) {
    const d = forward
      ? today + (((day - weekday + 6) % 7) + 1) * DAY
      : today - ((weekday - day + 7) % 7) * DAY
    return span(d, d + DAY, text)
  }

  const range = /^(\d{4}-\d{2}-\d{2}) ?(?:to|til|-|–|\.\.|\/) ?(\d{4}-\d{2}-\d{2})$/.exec(text)
  if (range) {
    const [a, b] = [realDay(range[1]), realDay(range[2])]
    if (a !== null && b !== null) return span(Math.min(a, b), Math.max(a, b) + DAY)
  }
  const exact = realDay(text)
  if (exact !== null) return span(exact, exact + DAY)
  const ym = /^(\d{4})-(\d{2})$/.exec(text)
  if (ym && +ym[2] >= 1 && +ym[2] <= 12) return span(monthStart(+ym[1], +ym[2] - 1), monthStart(+ym[1], +ym[2]), text)
  const year = /^(?:in |i )?(\d{4})$/.exec(text)
  if (year && +year[1] >= 1900 && +year[1] <= 2100) return span(monthStart(+year[1], 0), monthStart(+year[1] + 1, 0), year[1])

  const named = /^(?:in |i |til )?([a-zæøå]+)\.?(?: (\d{4}))?$/.exec(bare)
  const month = named ? MONTHS.findIndex((re) => re.test(named[1])) : -1
  if (named && month >= 0) {
    // "August" with no year is the latest August that has begun.
    const latest = month <= m ? y : y - 1
    const yy = named[2] ? +named[2] : forward ? latest + 1 : latest
    return span(monthStart(yy, month), monthStart(yy, month + 1))
  }

  throw new WhenError(
    `"${input}" is not a time this tool knows. Use today, this week, weekend, last 30 days, upcoming, 2026, 2026-12 or 2026-12-23.`,
  )
}

/** A real calendar day, or null: 2026-02-31 must not quietly become 3 March. */
function realDay(text: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null
  const day = civil(text)
  return !Number.isNaN(day) && iso(day) === text ? day : null
}
