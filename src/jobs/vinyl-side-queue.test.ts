import { describe, it, expect, vi, beforeEach } from 'vitest'
import { runVinylSideQueue, resetVinylSideAlerts, MAX_ATTEMPTS } from './vinyl-side-queue.js'
import type { QueueRow, QueueUpdate, VinylSideStore } from '../lib/vinyl-side-store.js'
import type { scrobbleTracks, updateNowPlaying } from '../lib/lastfm-write.js'

const creds = { apiKey: 'k', sharedSecret: 's', sessionKey: 'sk' }
const T0 = new Date('2026-12-12T14:00:00Z').getTime()

type Row = QueueRow & { status: string; sentAt?: Date; ignoredCode?: number | null; lastError?: string | null }

function row(position: number, startOffsetS: number, durationS: number, over: Partial<Row> = {}): Row {
  return {
    id: `q${position}`, playId: 'p1', position, artistName: 'Maisie Peters', trackName: `Spor ${position}`,
    albumName: 'Florescence', startedAt: new Date(T0 + startOffsetS * 1000), durationS, attempts: 0,
    nowPlayingAt: null, status: 'queued', ...over,
  }
}

/** An in-memory store with the same rules as the SQL one. */
function memoryStore(rows: Row[], duplicates: string[] = []) {
  let finished = 0
  const store: VinylSideStore & { rows: Row[]; finished: () => number } = {
    rows,
    finished: () => finished,
    async due(now, limit) {
      return rows.filter((r) => r.status === 'queued' && r.startedAt.getTime() + r.durationS * 1000 <= now.getTime())
        .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime()).slice(0, limit)
    },
    async playing(now) {
      return rows.filter((r) => r.status === 'queued' && r.startedAt <= now
        && r.startedAt.getTime() + r.durationS * 1000 > now.getTime())
        .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0] ?? null
    },
    async isDuplicate(r) { return duplicates.includes(r.trackName) },
    async update(id, patch: QueueUpdate) { Object.assign(rows.find((r) => r.id === id)!, patch) },
    async finishPlays() {
      const done = !rows.some((r) => r.status === 'queued')
      if (done && finished === 0) { finished = 1; return 1 }
      return 0
    },
  }
  return store
}

const accepted = { accepted: true, ignoredCode: null, ignoredMessage: null }

function fakes(scrobbleImpl?: typeof scrobbleTracks) {
  const scrobble = vi.fn(scrobbleImpl ?? (async (tracks) => ({ ok: true as const, outcomes: tracks.map(() => accepted) })))
  const nowPlaying = vi.fn(async () => ({ ok: true as const })) as unknown as typeof updateNowPlaying & ReturnType<typeof vi.fn>
  const notify = vi.fn(async () => true)
  return { scrobble, nowPlaying, notify }
}

describe('runVinylSideQueue', () => {
  beforeEach(() => resetVinylSideAlerts())

  it('does nothing at all without write credentials', async () => {
    const store = memoryStore([row(1, 0, 60)])
    const f = fakes()
    const res = await runVinylSideQueue({ now: new Date(T0 + 600_000), creds: null, store, ...f })
    expect(res.sent).toBe(0)
    expect(f.scrobble).not.toHaveBeenCalled()
  })

  it('sends only tracks that have finished, stamped with their start', async () => {
    const store = memoryStore([row(1, 0, 200), row(2, 200, 180), row(3, 380, 240)])
    const f = fakes()
    const res = await runVinylSideQueue({ now: new Date(T0 + 400_000), creds, store, ...f })
    expect(res).toMatchObject({ sent: 2, nowPlaying: 'Spor 3' })
    const sent = f.scrobble.mock.calls[0][0]
    expect(sent.map((t) => [t.track, t.startedAt.toISOString()])).toEqual([
      ['Spor 1', '2026-12-12T14:00:00.000Z'],
      ['Spor 2', '2026-12-12T14:03:20.000Z'],
    ])
    expect(store.rows.map((r) => r.status)).toEqual(['sent', 'sent', 'queued'])
    expect(store.rows[2].nowPlayingAt).toEqual(new Date(T0 + 400_000))
  })

  it('carries a compilation\'s album artist to the scrobble and to Now Playing', async () => {
    const va = { artistName: 'Justin Hurwitz', albumName: 'La La Land', albumArtist: 'Various Artists' }
    const store = memoryStore([row(1, 0, 60, va), row(2, 60, 300, va)])
    const f = fakes()
    await runVinylSideQueue({ now: new Date(T0 + 90_000), creds, store, ...f })
    expect(f.scrobble.mock.calls[0][0][0]).toMatchObject({ artist: 'Justin Hurwitz', albumArtist: 'Various Artists' })
    expect(f.nowPlaying.mock.calls[0][0]).toMatchObject({ albumArtist: 'Various Artists' })
  })

  it('sets Now Playing once per track, not every tick', async () => {
    const store = memoryStore([row(1, 0, 200)])
    const f = fakes()
    await runVinylSideQueue({ now: new Date(T0 + 10_000), creds, store, ...f })
    await runVinylSideQueue({ now: new Date(T0 + 40_000), creds, store, ...f })
    expect(f.nowPlaying).toHaveBeenCalledTimes(1)
  })

  it('skips a track the archive already has near its stamp', async () => {
    const store = memoryStore([row(1, 0, 60), row(2, 60, 60)], ['Spor 1'])
    const f = fakes()
    const res = await runVinylSideQueue({ now: new Date(T0 + 200_000), creds, store, ...f })
    expect(res).toMatchObject({ sent: 1, duplicates: 1 })
    expect(f.scrobble.mock.calls[0][0].map((t) => t.track)).toEqual(['Spor 2'])
    expect(store.rows[0].status).toBe('duplicate')
  })

  it('keeps a "too new" track for the next tick and marks other refusals ignored', async () => {
    const store = memoryStore([row(1, 0, 60), row(2, 60, 60)])
    const f = fakes(async () => ({
      ok: true as const,
      outcomes: [
        { accepted: false, ignoredCode: 4, ignoredMessage: 'Timestamp too new' },
        { accepted: false, ignoredCode: 1, ignoredMessage: 'Artist ignored' },
      ],
    }))
    const res = await runVinylSideQueue({ now: new Date(T0 + 200_000), creds, store, ...f })
    expect(res).toMatchObject({ retrying: 1, ignored: 1 })
    expect(store.rows.map((r) => [r.status, r.attempts])).toEqual([['queued', 1], ['ignored', 0]])
    expect(store.rows[1].ignoredCode).toBe(1)
  })

  it('retries on a temporary failure and gives up after the limit', async () => {
    const store = memoryStore([row(1, 0, 60, { attempts: MAX_ATTEMPTS - 2 })])
    const f = fakes(async () => ({ ok: false as const, reason: 'temporary' as const, code: 16 }))
    await runVinylSideQueue({ now: new Date(T0 + 200_000), creds, store, ...f })
    expect(store.rows[0]).toMatchObject({ status: 'queued', attempts: MAX_ATTEMPTS - 1, lastError: 'temporary 16' })
    await runVinylSideQueue({ now: new Date(T0 + 230_000), creds, store, ...f })
    expect(store.rows[0].status).toBe('failed')
    expect(f.notify).not.toHaveBeenCalled()
  })

  it('pushes once when Last.fm refuses the session key', async () => {
    const store = memoryStore([row(1, 0, 60)])
    const f = fakes(async () => ({ ok: false as const, reason: 'auth' as const, code: 9, message: 'Invalid session key' }))
    await runVinylSideQueue({ now: new Date(T0 + 200_000), creds, store, ...f })
    await runVinylSideQueue({ now: new Date(T0 + 230_000), creds, store, ...f })
    expect(f.notify).toHaveBeenCalledTimes(1)
    expect(store.rows[0]).toMatchObject({ status: 'queued', attempts: 2 })
  })

  it('finishes the play when its queue is empty', async () => {
    const store = memoryStore([row(1, 0, 60)])
    const f = fakes()
    const res = await runVinylSideQueue({ now: new Date(T0 + 200_000), creds, store, ...f })
    expect(res.finishedPlays).toBe(1)
  })
})
