import { config } from '../config.js'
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
