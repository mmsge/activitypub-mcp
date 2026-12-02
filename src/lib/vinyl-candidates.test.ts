import { describe, it, expect } from 'vitest'
import { findAlbumRuns, type CandidateScrobble } from './vinyl-candidates.js'

const t0 = Date.parse('2026-12-01T15:31:58Z')
const at = (min: number) => new Date(t0 + min * 60_000)
const s = (min: number, track: string, album: string | null = 'Spindelvevriff', artist = 'Janove'): CandidateScrobble =>
  ({ playedAt: at(min), track, artist, album })

const SIDE = ['Spindelvevriff', 'En Større Dag', 'Bak En Sky Heim', 'Scenario', 'Et Hjerte Som Sloss', 'Marlene', 'En Til Som Deg']

describe('findAlbumRuns', () => {
  it('finds one whole album as one run, across a side flip', () => {
    const rows = SIDE.map((n, i) => s(i * 4 + (i >= 4 ? 3 : 0), n))
    const runs = findAlbumRuns(rows)
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ album: 'Spindelvevriff', artist: 'Janove', tracks: SIDE })
    expect(runs[0].startedAt).toEqual(at(0))
  })

  it('splits the same album played twice in a row where track one comes back', () => {
    const first = SIDE.map((n, i) => s(i * 4, n))
    const second = SIDE.map((n, i) => s(54 + i * 4, n))
    const runs = findAlbumRuns([...first, ...second])
    expect(runs).toHaveLength(2)
    expect(runs[1].startedAt).toEqual(at(54))
  })

  it('splits when the album changes or a gap is too long', () => {
    const rows = [
      ...SIDE.slice(0, 5).map((n, i) => s(i * 4, n)),
      s(21, 'Other song', 'Other album'),
      ...SIDE.slice(0, 5).map((n, i) => s(100 + i * 4, n)),
      ...SIDE.slice(5).map((n, i) => s(200 + i * 4, n)),
    ]
    const runs = findAlbumRuns(rows)
    expect(runs.map((r) => r.tracks.length)).toEqual([5, 5])
  })

  it('drops short runs and scrobbles without an album', () => {
    expect(findAlbumRuns([s(0, 'A'), s(3, 'B'), s(6, 'C'), s(9, 'D')])).toEqual([])
    expect(findAlbumRuns(SIDE.map((n, i) => s(i * 4, n, null)))).toEqual([])
    expect(findAlbumRuns([s(0, 'A'), s(3, 'B'), s(6, 'C'), s(9, 'D')], 4)).toHaveLength(1)
  })

  it('treats a double scrobble as one play, but a later repeat as a restart', () => {
    const rows = [s(0, 'A'), s(0.1, 'A'), s(3, 'B'), s(6, 'C'), s(9, 'D'), s(12, 'E')]
    const runs = findAlbumRuns(rows)
    expect(runs).toHaveLength(1)
    expect(runs[0].tracks).toEqual(['A', 'B', 'C', 'D', 'E'])
  })

  it('names the run after the credit most tracks carry', () => {
    const rows = ['A', 'B', 'C', 'D', 'E'].map((n, i) =>
      s(i * 3, n, 'Florescence', i === 2 ? 'Maisie Peters & Julia Michaels' : 'Maisie Peters'))
    expect(findAlbumRuns(rows)[0].artist).toBe('Maisie Peters')
  })
})
