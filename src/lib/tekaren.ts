import { config } from '../config.js'
import { logger } from './logger.js'
import type { OwnedRecord } from './vinyl-candidates.js'

// Tekaren's owned records, for the vinyl finder (ADR 0081; Tekaren's ADR 0067).
//
// Read through Tekaren's `GET /api/records/owned` under a read-only key. Kept for a few
// minutes, because the finder page asks on every load and a shelf changes by the week.
// A failure never breaks the finder: it answers with no records and says why, and the
// finder still offers whole albums the way it did before.

const TTL_MS = 5 * 60_000
const TIMEOUT_MS = 5_000

export interface OwnedRecordsResult {
  records: OwnedRecord[]
  /** Why the shelf could not be read; null when it was (or was read recently). */
  error: string | null
}

let cached: { at: number; records: OwnedRecord[] } | null = null

/** For tests: forget the cached shelf. */
export function resetOwnedRecordsCache() { cached = null }

export async function fetchOwnedRecords(now = Date.now(), fetchImpl: typeof fetch = fetch): Promise<OwnedRecordsResult> {
  if (!config.TEKAREN_READ_KEY) return { records: [], error: 'TEKAREN_READ_KEY er ikkje sett' }
  if (cached && now - cached.at < TTL_MS) return { records: cached.records, error: null }
  try {
    const res = await fetchImpl(`${config.TEKAREN_BASE_URL.replace(/\/$/, '')}/api/records/owned`, {
      headers: { Authorization: `Bearer ${config.TEKAREN_READ_KEY}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) throw new Error(`Tekaren svara ${res.status}`)
    const body = await res.json() as { records?: OwnedRecord[] }
    const records = Array.isArray(body.records) ? body.records : []
    cached = { at: now, records }
    return { records, error: null }
  } catch (e) {
    // A stale shelf beats none: keep suggesting from the last good read.
    if (cached) return { records: cached.records, error: null }
    return { records: [], error: e instanceof Error ? e.message : String(e) }
  }
}

/** A lookup may ask MusicBrainz several times, one a second. The app waits 30 s for its answer. */
const PHONE_TIMEOUT_MS = 25_000

/**
 * One of Tekaren's phone routes (its ADR 0077 to 0079): `lookup`, `''` to add, `{id}/sides`, `{id}/barcode`,
 * `wishes`. Without a body it reads. The
 * answer always has a `status`; one that never came is `unavailable`, and no key is
 * `not_configured`, so a caller only ever reads a status.
 */
export async function tekarenPhone(path: string, body?: unknown, fetchImpl: typeof fetch = fetch): Promise<{ status: string } & Record<string, unknown>> {
  if (!config.TEKAREN_PHONE_KEY) return { status: 'not_configured' }
  try {
    const res = await fetchImpl(`${config.TEKAREN_BASE_URL.replace(/\/$/, '')}/api/records${path ? `/${path}` : ''}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${config.TEKAREN_PHONE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(PHONE_TIMEOUT_MS),
    })
    if (!res.ok) throw new Error(`Tekaren answered ${res.status}`)
    const answer = await res.json() as { status?: unknown }
    if (typeof answer?.status !== 'string') throw new Error('Tekaren answered without a status')
    return answer as { status: string }
  } catch (e) {
    logger.warn(e, `Tekaren phone route /${path} failed`)
    return { status: 'unavailable' }
  }
}
