import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'

/** The train tools against a real Postgres. See posts.db.test.ts for how to run it. */
const url = process.env.SKIFF_TEST_DATABASE_URL
if (url) process.env.DATABASE_URL = url

describe.skipIf(!url)('the train tools in Postgres', async () => {
  const { getDb, closeDb } = await import('../../db/client.js')
  const { findTrainTrips, getTrainTotals } = await import('./trains.js')
  const db = getDb()
  const NOW = new Date('2026-12-23T16:00:00Z')

  const trip = (from: string, to: string, leaves: string, at: string, arrives: string, arrivesAt: string, status: string) => db.execute(sql`
    INSERT INTO train_trips (from_station, to_station, departure_local, departure_at, arrival_local, arrival_at, distance_km, mode, status, raw)
    VALUES (${from}, ${to}, ${leaves}::timestamp, ${at}::timestamptz, ${arrives}::timestamp, ${arrivesAt}::timestamptz, 100, 'Train', ${status}, '{}'::jsonb)`)

  beforeAll(async () => {
    const [{ c }] = [...await db.execute<{ c: string }>(sql`SELECT count(*) AS c FROM train_trips`)]
    if (Number(c) > 0) throw new Error('SKIFF_TEST_DATABASE_URL must be an empty throwaway database')
    // Left, though Viaduct still calls it planned.
    await trip('Oslo S', 'Bergen', '2026-12-06 23:03', '2026-12-06T22:03:00Z', '2026-12-07 06:23', '2026-12-07T05:23:00Z', 'Planned')
    // The clock in London, not in Oslo.
    await trip('London St. Pancras', 'Paris Nord', '2027-05-10 12:31', '2027-05-10T11:31:00Z', '2027-05-10 15:59', '2027-05-10T13:59:00Z', 'Planned')
  })
  afterAll(async () => {
    await db.execute(sql`TRUNCATE train_trips CASCADE`)
    await closeDb()
  })

  it('goes by the departure and not by the status, with the clock at the station', async () => {
    expect(await findTrainTrips({}, NOW)).toMatch(/^You have taken 1 train trip\. Newest first:\n1\. 6 December 2026 23:03: Oslo S to Bergen, arrives 06:23/)
    expect(await findTrainTrips({ when: 'upcoming' }, NOW)).toMatch(/^1 train trip booked, soonest first:\n1\. 10 May 2027 12:31, in 138 days: London St\. Pancras to Paris Nord, arrives 15:59/)
  })

  it('adds up the trips taken', async () => {
    expect(await getTrainTotals({ when: 'this year' }, NOW)).toMatch(/^You have travelled 100 km by train, this year .* on 1 trip, 7 hours and 20 minutes on the train/)
  })
})
