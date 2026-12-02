import { describe, it, expect } from 'vitest'
import { vinylFormToInput } from './vinyl-admin.js'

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
