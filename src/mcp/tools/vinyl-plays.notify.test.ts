import { describe, it, expect, vi, beforeEach } from 'vitest'

// ADR 0091: every write to vinyl_plays wakes msge.no on `plate`, so /lyttar/plater shows a
// side within seconds rather than at its next half-hourly read.
const notify = vi.fn()
vi.mock('../../lib/msge-webhook.js', () => ({ notifyMsgeDebounced: (...a: unknown[]) => notify(...a) }))

const row = {
  id: '00000000-0000-4000-8000-000000000001', artistName: 'Olivia Rodrigo', albumName: 'take me home (4 christmas)',
  startedAt: new Date('2026-12-12T15:19:00Z'), endedAt: null, source: 'phone', side: 'B',
  tekarenRecordCopyId: 14, note: null, createdAt: new Date(),
}
let returned: unknown[] = [row]
const chain: Record<string, unknown> = {}
for (const k of ['insert', 'values', 'onConflictDoUpdate', 'delete', 'where', 'update', 'set']) chain[k] = () => chain
chain.returning = async () => returned
vi.mock('../../db/client.js', () => ({ getDb: () => chain }))

const { logVinylPlay, deleteVinylPlay } = await import('./vinyl-plays.js')
const { setPlayCopy } = await import('../../lib/vinyl-play-store.js')

describe('vinyl play writes wake msge.no', () => {
  beforeEach(() => { notify.mockClear(); returned = [row] })

  it('on a log', async () => {
    await logVinylPlay({ artist: row.artistName, album: row.albumName, started_at: '2026-12-12T15:19:00Z', source: 'phone', side: 'B' })
    expect(notify).toHaveBeenCalledWith('plate')
  })

  it('on a delete and a copy change, but not when nothing was found', async () => {
    await deleteVinylPlay({ id: row.id })
    await setPlayCopy(row.id, 14)
    expect(notify).toHaveBeenCalledTimes(2)
    returned = []
    await deleteVinylPlay({ id: row.id })
    await setPlayCopy(row.id, 14)
    expect(notify).toHaveBeenCalledTimes(2)
  })
})
