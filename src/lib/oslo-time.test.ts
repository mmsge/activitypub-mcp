import { describe, it, expect } from 'vitest'
import { osloWallTimeToDate, toOsloWallTime } from './oslo-time.js'

describe('osloWallTimeToDate', () => {
  it('reads a winter time as UTC+1', () => {
    expect(osloWallTimeToDate('2026-12-01T17:26')?.toISOString()).toBe('2026-12-01T16:26:00.000Z')
  })

  it('reads a summer time as UTC+2', () => {
    expect(osloWallTimeToDate('2026-07-01T12:00')?.toISOString()).toBe('2026-07-01T10:00:00.000Z')
  })

  it('keeps seconds when given, and takes a space for the T', () => {
    expect(osloWallTimeToDate('2026-12-01 16:31:58')?.toISOString()).toBe('2026-12-01T15:31:58.000Z')
  })

  it('answers null for anything else', () => {
    expect(osloWallTimeToDate('')).toBeNull()
    expect(osloWallTimeToDate('yesterday')).toBeNull()
    expect(osloWallTimeToDate('2026-12-01T16:26:00Z')).toBeNull()
  })
})

describe('toOsloWallTime', () => {
  it('round-trips with osloWallTimeToDate', () => {
    for (const v of ['2026-12-01T17:26', '2026-07-01T12:00', '2026-03-29T04:00']) {
      expect(toOsloWallTime(osloWallTimeToDate(v)!)).toBe(v)
    }
  })
})
