import { describe, it, expect } from 'vitest'
import { vinylFormToInput, mergeSelection, pickedValue } from './vinyl-admin.js'

const form = { artist: ' Janove ', album: 'Spindelvevriff', started_at: '2026-12-01T16:31' }

describe('vinylFormToInput', () => {
  it('reads the times as Oslo wall clock and defaults to a manual play', () => {
    const r = vinylFormToInput({ ...form, ended_at: '2026-12-01T17:01' })
    expect(r).toEqual({
      ok: true,
      input: {
        artist: 'Janove', album: 'Spindelvevriff',
        started_at: '2026-12-01T15:31:00.000Z', ended_at: '2026-12-01T16:01:00.000Z',
        source: 'manual',
      },
    })
  })

  it('takes side, Tekaren id, note and source', () => {
    const r = vinylFormToInput({ ...form, side: 'b', tekaren_record_copy_id: '1', note: 'Signert', source: 'scrobble_match' })
    expect(r.ok && r.input).toMatchObject({ side: 'B', tekaren_record_copy_id: 1, note: 'Signert', source: 'scrobble_match' })
  })

  it('says what is wrong in Nynorsk', () => {
    expect(vinylFormToInput({ ...form, artist: '' })).toEqual({ ok: false, message: 'Artist og album må vere med' })
    expect(vinylFormToInput({ ...form, started_at: '' })).toMatchObject({ ok: false })
    expect(vinylFormToInput({ ...form, ended_at: '2026-12-01T16:00' }))
      .toEqual({ ok: false, message: 'Sluttida kan ikkje vere før starttida' })
    expect(vinylFormToInput({ ...form, side: 'AB' })).toEqual({ ok: false, message: 'Sida må vere éin bokstav, til dømes A' })
    expect(vinylFormToInput({ ...form, tekaren_record_copy_id: 'x' })).toMatchObject({ ok: false })
  })
})

import { finderWindow, finderReturn } from './vinyl-admin.js'

describe('the finder', () => {
  const now = new Date('2026-12-02T17:00:00Z')

  it('defaults to the last seven Oslo days, today included', () => {
    const w = finderWindow(undefined, undefined, now)
    expect(w.fromDay).toBe('2026-11-26')
    expect(w.toDay).toBe('2026-12-02')
    expect(w.from.toISOString()).toBe('2026-11-25T23:00:00.000Z')
    expect(w.to.toISOString()).toBe('2026-12-02T22:59:59.000Z')
  })

  it('takes the days given and swaps a reversed pair', () => {
    expect(finderWindow('2026-12-02', '2026-12-01', now)).toMatchObject({ fromDay: '2026-12-01', toDay: '2026-12-02' })
    expect(finderWindow('nonsense', '', now).fromDay).toBe('2026-11-26')
  })

  it('marks a candidate from its exact instants, not as Oslo wall clock', () => {
    const r = vinylFormToInput({
      artist: 'Janove', album: 'Spindelvevriff', source: 'scrobble_match',
      started_at: '2026-12-01T15:31:58.000Z', ended_at: '2026-12-01T16:00:58.000Z',
    })
    expect(r.ok && r.input.started_at).toBe('2026-12-01T15:31:58.000Z')
  })

  it('carries only well-formed days back to the page', () => {
    expect(finderReturn({ return_from: '2026-12-01', return_to: 'x' })).toEqual({ from: '2026-12-01' })
    expect(finderReturn({ return_q: 'Kaizers' })).toEqual({ q: 'Kaizers' })
    expect(finderReturn({ return_q: 'K' })).toEqual({})
  })
})

describe('mergeSelection', () => {
  const album = 'La La Land (Original Motion Picture Soundtrack)'
  const a = { artist: 'Justin Hurwitz', album, started_at: '2026-12-11T14:43:56.000Z', ended_at: '2026-12-11T15:05:36.000Z', copy: null, play: null }
  const b = { artist: 'Justin Hurwitz', album, started_at: '2026-12-11T15:07:40.000Z', ended_at: '2026-12-11T15:27:01.000Z', copy: 12, play: '6f1c1f6e-6d7a-4c3e-9b4a-1a2b3c4d5e6f' }

  it('spans the ticked runs in any order, with the copy and the logged plays', () => {
    const r = mergeSelection([pickedValue(b), pickedValue(a)])
    expect(r).toEqual({
      ok: true, runs: 2, playIds: [b.play],
      input: {
        artist: 'Justin Hurwitz', album, source: 'scrobble_match', tekaren_record_copy_id: 12,
        started_at: '2026-12-11T14:43:56.000Z', ended_at: '2026-12-11T15:27:01.000Z',
      },
    })
  })

  it('refuses one run, two albums, two copies and a tampered value', () => {
    expect(mergeSelection(pickedValue(a))).toMatchObject({ ok: false, message: 'Vel minst to forslag å slå saman' })
    expect(mergeSelection(undefined)).toMatchObject({ ok: false })
    expect(mergeSelection([pickedValue(a), pickedValue({ ...b, album: 'Florescence' })])).toMatchObject({ ok: false })
    expect(mergeSelection([pickedValue({ ...a, copy: 3 }), pickedValue(b)])).toMatchObject({ ok: false })
    expect(mergeSelection([pickedValue(a), '{"artist":1}'])).toMatchObject({ ok: false })
    expect(mergeSelection([pickedValue(a), pickedValue({ ...b, play: 'x' })])).toMatchObject({ ok: true, playIds: [] })
  })
})
