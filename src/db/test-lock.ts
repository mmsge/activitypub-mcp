import postgres from 'postgres'

/**
 * The `*.db.test.ts` files share one database and vitest runs files at the same time, so
 * files that write the same tables take turns. Each holds its lock from its first test to
 * its last. Returns the release.
 */
async function lock(url: string, key: number): Promise<() => Promise<void>> {
  const client = postgres(url, { max: 1 })
  await client`SELECT pg_advisory_lock(${key})`
  return () => client.end()
}

/** For files that write vinyl plays: "the side on now" is whichever file wrote one last. */
export const lockVinylTables = (url: string) => lock(url, 95)

/** For files that write `objects` or `engagement_snapshots`. */
export const lockPostTables = (url: string) => lock(url, 96)
