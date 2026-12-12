import { describe, expect, it } from 'vitest'
import { artistsFrom, filterRecords, noticeFor, parsePositions, parseTrackArtists, plateNow, proposalFrom } from './plate-admin.js'
import type { ActiveSide } from '../lib/vinyl-side-store.js'
import type { SideRecord } from '../lib/vinyl-side.js'

const t0 = new Date('2026-12-12T11:00:00Z') // 12:00 in Oslo

function row(position: number, trackName: string, startOffsetS: number, durationS: number) {
  return {
    id: `q${position}`,
    playId: 'p1',
    position,
    trackNumber: `A${position}`,
    artistName: 'Maisie Peters',
    trackName,
    albumName: 'Florescence',
    startedAt: new Date(t0.getTime() + startOffsetS * 1000),
    durationS,
    attempts: 0,
    nowPlayingAt: null,
  }
}

const active: ActiveSide = {
  playId: 'p1',
  copyId: 5,
  side: 'A',
  artistName: 'Maisie Peters',
  albumName: 'Florescence',
  startedAt: t0,
  queued: [row(2, 'Watch', 200, 180), row(3, 'Lost The Breakup', 380, 200)],
}

describe('plateNow', () => {
  it('names the track playing and when the side ends, in Oslo time', () => {
    const now = plateNow(active, new Date(t0.getTime() + 250_000))
    expect(now).toEqual({ playId: 'p1', album: 'Florescence', side: 'A', track: 'Watch', endsLocal: '12:09' })
  })

  it('has no track between tracks or before the first queued one', () => {
    expect(plateNow(active, new Date(t0.getTime() + 100_000))?.track).toBeNull()
  })

  it('is nothing once the last track has ended, or with nothing queued', () => {
    expect(plateNow(active, new Date(t0.getTime() + 600_000))).toBeNull()
    expect(plateNow({ ...active, queued: [] }, t0)).toBeNull()
    expect(plateNow(null, t0)).toBeNull()
  })
})

describe('filterRecords', () => {
  const rec = (title: string, artist: string | null) => ({ title, artist, tracks: [] }) as unknown as SideRecord
  const shelf = [rec('Florescence', 'Maisie Peters'), rec('Blue', 'Joni Mitchell'), rec('The Good Witch', 'Maisie Peters')]

  it('keeps every record for an empty search', () => {
    expect(filterRecords(shelf, '  ')).toHaveLength(3)
  })

  it('needs every word, across artist and title, in shelf order', () => {
    expect(filterRecords(shelf, 'maisie').map((r) => r.title)).toEqual(['Florescence', 'The Good Witch'])
    expect(filterRecords(shelf, 'maisie witch').map((r) => r.title)).toEqual(['The Good Witch'])
    expect(filterRecords(shelf, 'joni witch')).toEqual([])
  })
})

describe('parsePositions', () => {
  it('reads a comma list of positive integers', () => {
    expect(parsePositions('1, 2,3')).toEqual([1, 2, 3])
  })

  it('refuses anything else', () => {
    expect(parsePositions('')).toBeUndefined()
    expect(parsePositions('1,x')).toBeUndefined()
    expect(parsePositions('0,1')).toBeUndefined()
    expect(parsePositions(undefined)).toBeUndefined()
    expect(parsePositions(Array.from({ length: 41 }, (_, i) => i + 1).join(','))).toBeUndefined()
  })
})

describe('noticeFor', () => {
  it('says what was logged and when the last track goes out', () => {
    expect(noticeFor({ status: 'queued', side: 'A', record: { title: 'Florescence' }, ends_local: '12:15' }))
      .toBe('Side A av Florescence er logga. Siste spor går til Last.fm om lag 12:15.')
  })

  it('names the side a new start cut', () => {
    const n = noticeFor({ status: 'queued', side: 'B', record: { title: 'Blue' }, ends_local: '12:40', cut_previous: { album: 'Florescence', side: 'A' } })
    expect(n.startsWith('Side A av Florescence er stoppa. ')).toBe(true)
  })

  it('tells a stop that kept a track from one that kept none', () => {
    expect(noticeFor({ status: 'stopped', kept: ['Watch'] })).toBe('Stoppa. 1 spor går framleis til Last.fm.')
    expect(noticeFor({ status: 'stopped', kept: [] })).toBe('Stoppa. Ingenting meir går til Last.fm.')
  })

  it('falls back to the message for an answer it has no line for', () => {
    expect(noticeFor({ status: 'ambiguous', message: 'Two records match.' })).toBe('Two records match.')
    expect(noticeFor({ status: 'odd' })).toBe('Uventa svar: odd')
  })
})

describe('proposalFrom', () => {
  const answer = {
    status: 'needs_split',
    record: { tekaren_record_copy_id: 11, title: 'The Good Witch' },
    proposal: { A: [1, 2], B: [3] },
    tracks: [
      { position: 1, title: 'Coming Of Age' },
      { position: 2, title: 'Watch' },
      { position: 3, title: 'Lost The Breakup' },
    ],
  }

  it('turns the proposed side into titled positions', () => {
    expect(proposalFrom(answer, 'A')).toEqual({
      copyId: 11,
      title: 'The Good Witch',
      side: 'A',
      tracks: [{ position: 1, title: 'Coming Of Age' }, { position: 2, title: 'Watch' }],
    })
  })

  it('is nothing for another answer or a side the proposal lacks', () => {
    expect(proposalFrom({ status: 'queued' }, 'A')).toBeNull()
    expect(proposalFrom(answer, 'C')).toBeNull()
  })
})

describe('the compilation artist question (ADR 0089)', () => {
  const answer = {
    status: 'needs_artists', side: 'A',
    record: { tekaren_record_copy_id: 9, title: 'La La Land' },
    unplaced: [{ position: 2, number: 'A2', title: 'Someone in the Crowd' }],
    placed: [{ position: 1, title: 'Another Day of Sun', artist: 'La La Land Cast' }],
  }

  it('carries the confirmed split through to the form', () => {
    expect(artistsFrom(answer, [1, 2])).toEqual({
      copyId: 9, title: 'La La Land', side: 'A', positions: '1,2',
      unplaced: answer.unplaced, placed: answer.placed,
    })
    expect(artistsFrom(answer, undefined)?.positions).toBe('')
    expect(artistsFrom({ status: 'queued' }, undefined)).toBeNull()
  })

  it('reads the artist fields by position, leaving blanks and other fields out', () => {
    expect(parseTrackArtists({ copy: '9', artist_3: ' Justin Hurwitz ', artist_2: 'Emma Stone', artist_4: '  ', artist_x: 'no' }))
      .toEqual([{ position: 2, artist: 'Emma Stone' }, { position: 3, artist: 'Justin Hurwitz' }])
    expect(parseTrackArtists({ copy: '9' })).toBeUndefined()
  })

  it('has a line for the answer', () => {
    expect(noticeFor({ status: 'needs_artists' })).toMatch(/Ingenting er logga/)
  })
})
