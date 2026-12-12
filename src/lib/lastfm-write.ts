import { createHash } from 'node:crypto'
import { logger } from './logger.js'

/**
 * Writing to Last.fm: the bot's first write to a service it otherwise only reads (ADR 0085).
 *
 * Last.fm's write methods are signed. Every call carries the app's `api_key`, the user's
 * session key `sk`, and `api_sig`, an md5 over the sorted parameters plus the app's shared
 * secret. The session key is minted ONCE by `npm run lastfm-auth` and does not expire until
 * Markus revokes the app at last.fm/settings/applications; there is no refresh flow.
 *
 * Like the readers in fetch-lastfm.ts, nothing here throws: a failure comes back as
 * `ok: false` with a `reason` the caller can act on. `auth` means the key or session is no
 * longer good and retrying will not help; `temporary` means Last.fm asked us to come back.
 */

const API_BASE = 'https://ws.audioscrobbler.com/2.0/'

/** Last.fm takes at most 50 scrobbles per `track.scrobble` call. */
export const SCROBBLE_BATCH_MAX = 50

export interface LastfmWriteCredentials {
  apiKey: string
  sharedSecret: string
  sessionKey: string
}

/**
 * The write credentials from config, or null when any of the three is blank. Null is the
 * normal state of a box that has not been armed: callers say so rather than fail.
 */
export function writeCredentialsFrom(cfg: {
  LASTFM_API_KEY: string
  LASTFM_SHARED_SECRET: string
  LASTFM_SESSION_KEY: string
}): LastfmWriteCredentials | null {
  const apiKey = cfg.LASTFM_API_KEY.trim()
  const sharedSecret = cfg.LASTFM_SHARED_SECRET.trim()
  const sessionKey = cfg.LASTFM_SESSION_KEY.trim()
  return apiKey && sharedSecret && sessionKey ? { apiKey, sharedSecret, sessionKey } : null
}

export type LastfmWriteFailure = {
  ok: false
  reason: 'network' | 'http' | 'auth' | 'temporary' | 'api'
  code?: number
  message?: string
}

/**
 * The signature: every parameter except `format` and `callback`, sorted by name, written as
 * name then value with no separators, then the shared secret, md5 as lowercase hex. The
 * values are the raw UTF-8 strings, before any form encoding.
 */
export function signParams(params: Record<string, string>, sharedSecret: string): string {
  const base = Object.keys(params)
    .filter((k) => k !== 'format' && k !== 'callback')
    .sort()
    .map((k) => `${k}${params[k]}`)
    .join('')
  return createHash('md5').update(base + sharedSecret, 'utf8').digest('hex')
}

// Error codes from https://www.last.fm/api/errorcodes.
const AUTH_CODES = new Set([4, 9, 10, 14, 15, 26])
const TEMPORARY_CODES = new Set([8, 11, 16, 29])

function failureFor(code: number, message: string | undefined): LastfmWriteFailure {
  if (AUTH_CODES.has(code)) return { ok: false, reason: 'auth', code, message }
  if (TEMPORARY_CODES.has(code)) return { ok: false, reason: 'temporary', code, message }
  return { ok: false, reason: 'api', code, message }
}

type AnyObject = Record<string, unknown>

/** POST a signed call. Returns the parsed body, or a failure. */
export async function signedCall(
  method: string,
  params: Record<string, string>,
  creds: { apiKey: string; sharedSecret: string; sessionKey?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; data: AnyObject } | LastfmWriteFailure> {
  const all: Record<string, string> = { ...params, method, api_key: creds.apiKey }
  if (creds.sessionKey) all.sk = creds.sessionKey
  all.api_sig = signParams(all, creds.sharedSecret)
  all.format = 'json'

  let res: Response
  try {
    res = await fetchImpl(API_BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams(all).toString(),
    })
  } catch (e) {
    logger.warn({ error: e, method }, 'Last.fm write: network error')
    return { ok: false, reason: 'network' }
  }

  let data: AnyObject | null = null
  try {
    data = (await res.json()) as AnyObject
  } catch {
    data = null
  }
  // Last.fm answers API errors with a 4xx AND a JSON body naming the code; read the code first.
  if (data && typeof data.error === 'number') {
    const failure = failureFor(data.error, typeof data.message === 'string' ? data.message : undefined)
    logger.warn({ method, code: failure.code, message: failure.message }, 'Last.fm write refused')
    return failure
  }
  if (!res.ok || !data) {
    logger.warn({ method, status: res.status }, 'Last.fm write: non-OK status')
    return res.status >= 500 ? { ok: false, reason: 'temporary' } : { ok: false, reason: 'http' }
  }
  return { ok: true, data }
}

export interface ScrobbleInput {
  artist: string
  track: string
  album?: string | null
  /** The album's own artist when it is not the track's: «Various Artists» on a soundtrack. */
  albumArtist?: string | null
  /** When the track STARTED playing. Last.fm ignores a stamp in the future. */
  startedAt: Date
  durationS?: number | null
}

export interface ScrobbleOutcome {
  accepted: boolean
  /** Last.fm's ignored code when not accepted (1 artist, 2 track, 3 too old, 4 too new, 5 daily limit). */
  ignoredCode: number | null
  ignoredMessage: string | null
}

function str(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object') {
    const t = (value as AnyObject)['#text']
    if (typeof t === 'string') return t
  }
  return null
}

/**
 * Scrobble up to 50 tracks in one call. Outcomes come back in input order, so the caller can
 * mark each queued track sent or ignored. A batch over 50 is a programming error and is
 * refused before any request.
 */
export async function scrobbleTracks(
  tracks: ScrobbleInput[],
  creds: LastfmWriteCredentials,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; outcomes: ScrobbleOutcome[] } | LastfmWriteFailure> {
  if (tracks.length === 0) return { ok: true, outcomes: [] }
  if (tracks.length > SCROBBLE_BATCH_MAX) {
    return { ok: false, reason: 'api', message: `at most ${SCROBBLE_BATCH_MAX} scrobbles per call` }
  }
  const params: Record<string, string> = {}
  tracks.forEach((t, i) => {
    params[`artist[${i}]`] = t.artist
    params[`track[${i}]`] = t.track
    params[`timestamp[${i}]`] = String(Math.floor(t.startedAt.getTime() / 1000))
    if (t.album) params[`album[${i}]`] = t.album
    if (t.albumArtist) params[`albumArtist[${i}]`] = t.albumArtist
    if (t.durationS && t.durationS > 0) params[`duration[${i}]`] = String(Math.round(t.durationS))
    params[`chosenByUser[${i}]`] = '1'
  })
  const res = await signedCall('track.scrobble', params, creds, fetchImpl)
  if (!res.ok) return res

  const scrobbles = res.data.scrobbles as AnyObject | undefined
  const raw = scrobbles?.scrobble
  const list = (Array.isArray(raw) ? raw : raw ? [raw] : []) as AnyObject[]
  if (list.length !== tracks.length) {
    logger.warn({ sent: tracks.length, answered: list.length }, 'Last.fm scrobble: answer count differs')
    return { ok: false, reason: 'api', message: 'Last.fm answered for a different number of tracks' }
  }
  const outcomes = list.map((s) => {
    const ignored = s.ignoredMessage as AnyObject | undefined
    const code = Number(ignored?.code ?? 0)
    return {
      accepted: !code,
      ignoredCode: code || null,
      ignoredMessage: code ? str(ignored) : null,
    }
  })
  return { ok: true, outcomes }
}

/**
 * Set Now Playing. It is a hint, not a record: Last.fm clears it by itself after the
 * duration, and a failure here costs a live display and nothing else.
 */
export async function updateNowPlaying(
  track: { artist: string; track: string; album?: string | null; albumArtist?: string | null; durationS?: number | null },
  creds: LastfmWriteCredentials,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true } | LastfmWriteFailure> {
  const params: Record<string, string> = { artist: track.artist, track: track.track }
  if (track.album) params.album = track.album
  if (track.albumArtist) params.albumArtist = track.albumArtist
  if (track.durationS && track.durationS > 0) params.duration = String(Math.round(track.durationS))
  const res = await signedCall('track.updateNowPlaying', params, creds, fetchImpl)
  return res.ok ? { ok: true } : res
}

/** Step one of the desktop auth flow: a request token the user then approves in a browser. */
export async function getAuthToken(
  creds: { apiKey: string; sharedSecret: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; token: string } | LastfmWriteFailure> {
  const res = await signedCall('auth.getToken', {}, creds, fetchImpl)
  if (!res.ok) return res
  const token = res.data.token
  return typeof token === 'string' && token
    ? { ok: true, token }
    : { ok: false, reason: 'api', message: 'no token in the answer' }
}

/** The page where the user approves a request token. */
export function authUrl(apiKey: string, token: string): string {
  const url = new URL('https://www.last.fm/api/auth/')
  url.searchParams.set('api_key', apiKey)
  url.searchParams.set('token', token)
  return url.toString()
}

/** Step two: trade an approved token for the long-lived session key. */
export async function getSession(
  token: string,
  creds: { apiKey: string; sharedSecret: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; name: string; key: string } | LastfmWriteFailure> {
  const res = await signedCall('auth.getSession', { token }, creds, fetchImpl)
  if (!res.ok) return res
  const session = res.data.session as AnyObject | undefined
  const name = session?.name
  const key = session?.key
  return typeof name === 'string' && typeof key === 'string' && key
    ? { ok: true, name, key }
    : { ok: false, reason: 'api', message: 'no session in the answer' }
}
