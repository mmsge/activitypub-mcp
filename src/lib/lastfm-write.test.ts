import { describe, it, expect, vi } from 'vitest'
import { createHash } from 'node:crypto'
import {
  signParams, scrobbleTracks, updateNowPlaying, getSession, getAuthToken, authUrl,
  writeCredentialsFrom, SCROBBLE_BATCH_MAX,
} from './lastfm-write.js'

const creds = { apiKey: 'nøkkel', sharedSecret: 'hemmeleg', sessionKey: 'sesjon' }
const md5 = (s: string) => createHash('md5').update(s, 'utf8').digest('hex')

function fakeFetch(body: unknown, status = 200) {
  return vi.fn(async (_url: unknown, _init?: RequestInit) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  ) as unknown as typeof fetch & ReturnType<typeof vi.fn>
}

function sentForm(f: ReturnType<typeof vi.fn>): URLSearchParams {
  const init = f.mock.calls[0][1] as RequestInit
  return new URLSearchParams(init.body as string)
}

describe('signParams', () => {
  it('signs the sorted name-value pairs plus the secret, leaving format out', () => {
    const sig = signParams(
      { token: 'T', method: 'auth.getSession', api_key: 'K', format: 'json' },
      'S',
    )
    expect(sig).toBe(md5('api_keyKmethodauth.getSessiontokenTS'))
  })

  it('signs the raw UTF-8 values, before form encoding', () => {
    expect(signParams({ 'artist[0]': 'Sigrid Ø' }, 'S')).toBe(md5('artist[0]Sigrid ØS'))
  })
})

describe('writeCredentialsFrom', () => {
  it('is null unless all three are set', () => {
    const base = { LASTFM_API_KEY: 'k', LASTFM_SHARED_SECRET: 's', LASTFM_SESSION_KEY: 'sk' }
    expect(writeCredentialsFrom(base)).toEqual({ apiKey: 'k', sharedSecret: 's', sessionKey: 'sk' })
    expect(writeCredentialsFrom({ ...base, LASTFM_SESSION_KEY: ' ' })).toBeNull()
    expect(writeCredentialsFrom({ ...base, LASTFM_SHARED_SECRET: '' })).toBeNull()
  })
})

describe('scrobbleTracks', () => {
  const started = new Date('2026-12-12T14:05:20Z')

  it('sends indexed, signed parameters and maps outcomes in order', async () => {
    const f = fakeFetch({
      scrobbles: {
        '@attr': { accepted: 1, ignored: 1 },
        scrobble: [
          { track: { '#text': 'Florescence' }, ignoredMessage: { code: '0', '#text': '' } },
          { track: { '#text': 'Two' }, ignoredMessage: { code: '4', '#text': 'Timestamp too new' } },
        ],
      },
    })
    const res = await scrobbleTracks([
      { artist: 'Maisie Peters', track: 'Florescence', album: 'Florescence', startedAt: started, durationS: 204 },
      { artist: 'Maisie Peters', track: 'Two', startedAt: new Date(started.getTime() + 204_000) },
    ], creds, f)

    expect(res).toEqual({
      ok: true,
      outcomes: [
        { accepted: true, ignoredCode: null, ignoredMessage: null },
        { accepted: false, ignoredCode: 4, ignoredMessage: 'Timestamp too new' },
      ],
    })
    const form = sentForm(f)
    expect(form.get('method')).toBe('track.scrobble')
    expect(form.get('sk')).toBe('sesjon')
    expect(form.get('artist[0]')).toBe('Maisie Peters')
    expect(form.get('timestamp[0]')).toBe(String(started.getTime() / 1000))
    expect(form.get('timestamp[1]')).toBe(String(started.getTime() / 1000 + 204))
    expect(form.get('duration[0]')).toBe('204')
    expect(form.has('album[1]')).toBe(false)
    expect(form.get('format')).toBe('json')
    const signed = Object.fromEntries([...form].filter(([k]) => k !== 'api_sig'))
    expect(form.get('api_sig')).toBe(signParams(signed, 'hemmeleg'))
  })

  it('sends the album artist only when given, as on a compilation', async () => {
    const f = fakeFetch({ scrobbles: { scrobble: [{ ignoredMessage: { code: '0' } }, { ignoredMessage: { code: '0' } }] } })
    await scrobbleTracks([
      { artist: 'Justin Hurwitz', track: 'Mia & Sebastian’s Theme', album: 'La La Land', albumArtist: 'Various Artists', startedAt: started },
      { artist: 'Maisie Peters', track: 'Two', startedAt: started },
    ], creds, f)
    const form = sentForm(f)
    expect(form.get('albumArtist[0]')).toBe('Various Artists')
    expect(form.has('albumArtist[1]')).toBe(false)
  })

  it('reads a single scrobble answered as an object, not a list', async () => {
    const f = fakeFetch({ scrobbles: { scrobble: { ignoredMessage: { code: '0' } } } })
    const res = await scrobbleTracks([{ artist: 'A', track: 'T', startedAt: started }], creds, f)
    expect(res).toEqual({ ok: true, outcomes: [{ accepted: true, ignoredCode: null, ignoredMessage: null }] })
  })

  it('refuses more than one batch before any request', async () => {
    const f = fakeFetch({})
    const many = Array.from({ length: SCROBBLE_BATCH_MAX + 1 }, () => ({ artist: 'A', track: 'T', startedAt: started }))
    const res = await scrobbleTracks(many, creds, f)
    expect(res.ok).toBe(false)
    expect(f).not.toHaveBeenCalled()
  })

  it('calls an invalid session key an auth failure, which a retry will not fix', async () => {
    const res = await scrobbleTracks([{ artist: 'A', track: 'T', startedAt: started }], creds,
      fakeFetch({ error: 9, message: 'Invalid session key' }, 403))
    expect(res).toEqual({ ok: false, reason: 'auth', code: 9, message: 'Invalid session key' })
  })

  it('calls an unavailable service temporary', async () => {
    const res = await scrobbleTracks([{ artist: 'A', track: 'T', startedAt: started }], creds,
      fakeFetch({ error: 16, message: 'try again' }, 503))
    expect(res).toMatchObject({ ok: false, reason: 'temporary', code: 16 })
  })

  it('never throws on a network error', async () => {
    const f = vi.fn(async () => { throw new Error('ECONNRESET') }) as unknown as typeof fetch
    const res = await scrobbleTracks([{ artist: 'A', track: 'T', startedAt: started }], creds, f)
    expect(res).toEqual({ ok: false, reason: 'network' })
  })
})

describe('updateNowPlaying', () => {
  it('sends the track signed with the session', async () => {
    const f = fakeFetch({ nowplaying: {} })
    expect(await updateNowPlaying({ artist: 'A', track: 'T', durationS: 180 }, creds, f)).toEqual({ ok: true })
    const form = sentForm(f)
    expect(form.get('method')).toBe('track.updateNowPlaying')
    expect(form.get('duration')).toBe('180')
    expect(form.get('sk')).toBe('sesjon')
    expect(form.has('albumArtist')).toBe(false)
  })

  it('names the album artist on a compilation track', async () => {
    const f = fakeFetch({ nowplaying: {} })
    await updateNowPlaying({ artist: 'Justin Hurwitz', track: 'T', album: 'La La Land', albumArtist: 'Various Artists' }, creds, f)
    expect(sentForm(f).get('albumArtist')).toBe('Various Artists')
  })
})

describe('auth flow', () => {
  it('gets a token without a session key and builds the approval link', async () => {
    const f = fakeFetch({ token: 'tok' })
    expect(await getAuthToken({ apiKey: 'K', sharedSecret: 'S' }, f)).toEqual({ ok: true, token: 'tok' })
    expect(sentForm(f).has('sk')).toBe(false)
    expect(authUrl('K', 'tok')).toBe('https://www.last.fm/api/auth/?api_key=K&token=tok')
  })

  it('trades the token for a session', async () => {
    const f = fakeFetch({ session: { name: 'mvrkws', key: 'abc', subscriber: 0 } })
    expect(await getSession('tok', { apiKey: 'K', sharedSecret: 'S' }, f))
      .toEqual({ ok: true, name: 'mvrkws', key: 'abc' })
    expect(sentForm(f).get('token')).toBe('tok')
  })

  it('reports an unapproved token as an auth failure', async () => {
    const res = await getSession('tok', { apiKey: 'K', sharedSecret: 'S' },
      fakeFetch({ error: 14, message: 'This token has not been authorized' }, 403))
    expect(res).toMatchObject({ ok: false, reason: 'auth', code: 14 })
  })
})
