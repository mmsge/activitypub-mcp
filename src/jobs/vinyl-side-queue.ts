import { config } from '../config.js'
import { logger } from '../lib/logger.js'
import { publishNtfy, type Notifier } from '../lib/ntfy.js'
import {
  scrobbleTracks, updateNowPlaying, writeCredentialsFrom, SCROBBLE_BATCH_MAX,
  type LastfmWriteCredentials,
} from '../lib/lastfm-write.js'
import { dbVinylSideStore, type QueueRow, type VinylSideStore } from '../lib/vinyl-side-store.js'

/**
 * Sends a vinyl side's tracks to Last.fm as they finish playing (ADR 0086).
 *
 * Every tick: tracks whose end has passed go out in one `track.scrobble` call, stamped with
 * when they started; the track playing right now is set as Now Playing once; and a play whose
 * queue is empty gets its `ended_at`. Due tracks are checked against the archive first, so a
 * track Finale already scrobbled (by habit) is not sent twice (open question 4).
 */

/** Last.fm "ignored" codes that are worth trying again: 4 is "timestamp too new". */
const RETRY_IGNORED = new Set([4])
/** After this many failed attempts a track is given up on. At 30 s a tick, about an hour. */
export const MAX_ATTEMPTS = 120

export interface VinylSideQueueDeps {
  now?: Date
  creds?: LastfmWriteCredentials | null
  store?: VinylSideStore
  scrobble?: typeof scrobbleTracks
  nowPlaying?: typeof updateNowPlaying
  notify?: Notifier
}

export interface VinylSideQueueResult {
  sent: number
  ignored: number
  duplicates: number
  retrying: number
  failed: number
  nowPlaying: string | null
  finishedPlays: number
}

// One push per process for a refused session key: the queue keeps retrying every tick, and
// one message is enough to say the key needs minting again.
let authAlerted = false
export function resetVinylSideAlerts() { authAlerted = false }

function retryOrFail(row: QueueRow, error: string): { status: 'queued' | 'failed'; attempts: number; lastError: string } {
  const attempts = row.attempts + 1
  return { status: attempts >= MAX_ATTEMPTS ? 'failed' : 'queued', attempts, lastError: error }
}

export async function runVinylSideQueue(deps: VinylSideQueueDeps = {}): Promise<VinylSideQueueResult> {
  const now = deps.now ?? new Date()
  const creds = deps.creds === undefined ? writeCredentialsFrom(config) : deps.creds
  const store = deps.store ?? dbVinylSideStore
  const scrobble = deps.scrobble ?? scrobbleTracks
  const nowPlaying = deps.nowPlaying ?? updateNowPlaying
  const notify = deps.notify ?? publishNtfy
  const result: VinylSideQueueResult = {
    sent: 0, ignored: 0, duplicates: 0, retrying: 0, failed: 0, nowPlaying: null, finishedPlays: 0,
  }
  if (!creds) return result

  const due = await store.due(now, SCROBBLE_BATCH_MAX)
  const toSend: QueueRow[] = []
  for (const row of due) {
    if (await store.isDuplicate(row)) {
      await store.update(row.id, { status: 'duplicate' })
      result.duplicates++
    } else {
      toSend.push(row)
    }
  }

  if (toSend.length > 0) {
    const res = await scrobble(toSend.map((r) => ({
      artist: r.artistName, track: r.trackName, album: r.albumName, albumArtist: r.albumArtist, startedAt: r.startedAt, durationS: r.durationS,
    })), creds)
    if (!res.ok) {
      const error = `${res.reason}${res.code ? ` ${res.code}` : ''}${res.message ? `: ${res.message}` : ''}`
      for (const row of toSend) {
        const next = retryOrFail(row, error)
        await store.update(row.id, next)
        if (next.status === 'failed') result.failed++
        else result.retrying++
      }
      if (res.reason === 'auth' && !authAlerted) {
        authAlerted = true
        await notify({
          title: 'Vinylsida kjem ikkje til Last.fm',
          body: `Last.fm avviste økta (${error}). Køyr npm run lastfm-auth og set LASTFM_SESSION_KEY på nytt.`,
          tags: ['warning'],
          priority: 'high',
        })
      }
    } else {
      authAlerted = false
      for (const [i, row] of toSend.entries()) {
        const o = res.outcomes[i]
        if (o.accepted) {
          await store.update(row.id, { status: 'sent', sentAt: now, lastError: null })
          result.sent++
        } else if (o.ignoredCode !== null && RETRY_IGNORED.has(o.ignoredCode)) {
          const next = retryOrFail(row, `ignored ${o.ignoredCode}: ${o.ignoredMessage ?? ''}`)
          await store.update(row.id, next)
          if (next.status === 'failed') result.failed++
          else result.retrying++
        } else {
          await store.update(row.id, { status: 'ignored', ignoredCode: o.ignoredCode, lastError: o.ignoredMessage })
          result.ignored++
        }
      }
      logger.info({ sent: result.sent, ignored: result.ignored }, 'Vinyl side scrobbles sent')
    }
  }

  const playing = await store.playing(now)
  if (playing && !playing.nowPlayingAt) {
    const np = await nowPlaying({
      artist: playing.artistName, track: playing.trackName, album: playing.albumName, albumArtist: playing.albumArtist, durationS: playing.durationS,
    }, creds)
    // Marked either way: Now Playing is a hint, and a failed one is not worth a retry storm.
    await store.update(playing.id, { nowPlayingAt: now })
    if (np.ok) result.nowPlaying = playing.trackName
  }

  result.finishedPlays = await store.finishPlays()
  return result
}
