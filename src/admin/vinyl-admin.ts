import { logVinylPlaySchema, type LogVinylPlayInput } from '../mcp/tools/vinyl-plays.js'
import { osloWallTimeToDate } from '../lib/oslo-time.js'

// The admin's Vinyl tab (ADR 0079). Its form posts plain fields; this turns them into the
// same input the MCP tool and POST /vinyl/plays validate, so every way in stores one row
// shape. Times are read as Oslo wall clock, because that is how the form shows them.

export type VinylFormResult =
  | { ok: true; input: LogVinylPlayInput }
  | { ok: false; message: string }

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

export function vinylFormToInput(body: Record<string, unknown>): VinylFormResult {
  const artist = str(body['artist'])
  const album = str(body['album'])
  if (!artist || !album) return { ok: false, message: 'Artist og album må vere med' }

  const started = osloWallTimeToDate(str(body['started_at']))
  if (!started) return { ok: false, message: 'Starttida manglar eller er ikkje ei tid' }
  const endedRaw = str(body['ended_at'])
  const ended = endedRaw ? osloWallTimeToDate(endedRaw) : null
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
