import { logVinylPlaySchema, type LogVinylPlayInput } from '../mcp/tools/vinyl-plays.js'
import { osloWallTimeToDate, toOsloWallTime } from '../lib/oslo-time.js'

// The admin's Vinyl tab (ADR 0079). Its form posts plain fields; this turns them into the
// same input the MCP tool and POST /vinyl/plays validate, so every way in stores one row
// shape. Times are read as Oslo wall clock, because that is how the form shows them.

export type VinylFormResult =
  | { ok: true; input: LogVinylPlayInput }
  | { ok: false; message: string }

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

const ISO_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/

/** A form time: an exact ISO instant (the finder's hidden fields), or Oslo wall clock (a person typing). */
function formTime(v: string): Date | null {
  if (ISO_WITH_OFFSET.test(v)) {
    const d = new Date(v)
    return Number.isNaN(d.getTime()) ? null : d
  }
  return osloWallTimeToDate(v)
}

export function vinylFormToInput(body: Record<string, unknown>): VinylFormResult {
  const artist = str(body['artist'])
  const album = str(body['album'])
  if (!artist || !album) return { ok: false, message: 'Artist og album må vere med' }

  const started = formTime(str(body['started_at']))
  if (!started) return { ok: false, message: 'Starttida manglar eller er ikkje ei tid' }
  const endedRaw = str(body['ended_at'])
  const ended = endedRaw ? formTime(endedRaw) : null
  if (endedRaw && !ended) return { ok: false, message: 'Sluttida er ikkje ei tid' }

  const side = str(body['side']).toUpperCase()
  const tekaren = str(body['tekaren_record_copy_id'])
  const note = str(body['note'])

  const parsed = logVinylPlaySchema.safeParse({
    artist,
    album,
    started_at: started.toISOString(),
    ended_at: ended ? ended.toISOString() : undefined,
    source: str(body['source']) || 'manual',
    side: side || undefined,
    tekaren_record_copy_id: tekaren ? Number(tekaren) : undefined,
    note: note || undefined,
  })
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const field = issue?.path.join('.') ?? ''
    const message: Record<string, string> = {
      ended_at: 'Sluttida kan ikkje vere før starttida',
      side: 'Sida må vere éin bokstav, til dømes A',
      tekaren_record_copy_id: 'Tekaren-id må vere eit heiltal',
      source: 'Ukjend kjelde',
    }
    return { ok: false, message: message[field] ?? `Ugyldig skjema (${field || issue?.message})` }
  }
  return { ok: true, input: parsed.data }
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const DAY_MS = 86_400_000

/**
 * The finder's window from its two date fields, as whole Oslo days. Defaults to the last
 * seven days up to today; a reversed pair is swapped rather than refused.
 */
export function finderWindow(fromDay: string | undefined, toDay: string | undefined, now: Date) {
  const today = toOsloWallTime(now).slice(0, 10)
  const weekAgo = toOsloWallTime(new Date(now.getTime() - 6 * DAY_MS)).slice(0, 10)
  let from = fromDay && DAY_RE.test(fromDay) ? fromDay : weekAgo
  let to = toDay && DAY_RE.test(toDay) ? toDay : today
  if (from > to) [from, to] = [to, from]
  const start = osloWallTimeToDate(`${from}T00:00`)!
  const end = osloWallTimeToDate(`${to}T23:59:59`)!
  return { fromDay: from, toDay: to, from: start, to: end }
}

/** The finder's window, carried through a mark so the page comes back showing it. */
export function finderReturn(body: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const k of ['from', 'to'] as const) {
    const v = str(body[`return_${k}`])
    if (DAY_RE.test(v)) out[k] = v
  }
  const q = str(body['return_q'])
  if (q.length >= 2 && q.length <= 100) out['q'] = q
  return out
}
