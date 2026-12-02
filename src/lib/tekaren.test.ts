import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('../config.js', () => ({ config: { TEKAREN_BASE_URL: 'http://tekaren.test/', TEKAREN_READ_KEY: 'nokkel' } }))

const { fetchOwnedRecords, resetOwnedRecordsCache } = await import('./tekaren.js')

const SHELF = { records: [{ record_copy_id: 2, title: 'Dine Gamle Dager Er Nå', artist: 'Kaizers Orchestra', album_title: null, format: 'single', tracks: [] }] }
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as unknown as Response

describe('fetchOwnedRecords', () => {
  beforeEach(() => resetOwnedRecordsCache())

  it('reads the shelf with the read key, and keeps it for a while', async () => {
    const f = vi.fn(async () => ok(SHELF))
    const a = await fetchOwnedRecords(1_000, f as unknown as typeof fetch)
    expect(a).toEqual({ records: SHELF.records, error: null })
    expect(f).toHaveBeenCalledWith('http://tekaren.test/api/records/owned', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer nokkel' }),
    }))
    await fetchOwnedRecords(60_000, f as unknown as typeof fetch)
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('says why when the shelf cannot be read, and never throws', async () => {
    const f = vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) }) as unknown as Response)
    expect(await fetchOwnedRecords(0, f as unknown as typeof fetch)).toEqual({ records: [], error: 'Tekaren svara 401' })
  })

  it('keeps suggesting from the last good shelf when a later read fails', async () => {
    await fetchOwnedRecords(0, (async () => ok(SHELF)) as unknown as typeof fetch)
    const r = await fetchOwnedRecords(10 * 60_000, (async () => { throw new Error('down') }) as unknown as typeof fetch)
    expect(r.records).toHaveLength(1)
  })
})
