// Wall-clock time in Oslo, for forms that take a time the way a person reads it.
// `<input type="datetime-local">` sends "2026-12-01T17:26" with no zone, and the admin
// shows every time in Europe/Oslo, so the form's value is read in that zone too.

const ZONE = 'Europe/Oslo'

const PARTS = new Intl.DateTimeFormat('en-GB', {
  timeZone: ZONE, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
})

function wallParts(d: Date): Record<string, number> {
  const out: Record<string, number> = {}
  for (const p of PARTS.formatToParts(d)) if (p.type !== 'literal') out[p.type] = Number(p.value)
  return out
}

/** Oslo's offset from UTC at instant `d`, in milliseconds (3 600 000 in winter). */
function offsetAt(d: Date): number {
  const w = wallParts(d)
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second)
  return asUtc - Math.floor(d.getTime() / 1000) * 1000
}

const WALL_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/

/**
 * "2026-12-01T17:26" read as Oslo time, or null when it is not that shape. The offset is
 * taken twice so a time near a DST change lands on the side the wall clock means.
 */
export function osloWallTimeToDate(local: string): Date | null {
  const m = WALL_RE.exec(local.trim())
  if (!m) return null
  const [, y, mo, d, h, mi, s] = m
  const naive = Date.UTC(+y, +mo - 1, +d, +h, +mi, s ? +s : 0)
  if (Number.isNaN(naive)) return null
  const first = naive - offsetAt(new Date(naive))
  const second = naive - offsetAt(new Date(first))
  return new Date(second)
}

/** The value a datetime-local input shows for instant `d`, in Oslo time. */
export function toOsloWallTime(d: Date): string {
  const w = wallParts(d)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${w.year}-${p(w.month)}-${p(w.day)}T${p(w.hour)}:${p(w.minute)}`
}
