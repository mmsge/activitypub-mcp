import postgres from 'postgres'

/**
 * For the `*.db.test.ts` files that write vinyl plays: they share one database, vitest runs
 * files at the same time, and "the side on now" is whichever file wrote one last. Each holds
 * this lock from its first test to its last. Returns the release.
 */
export async function lockVinylTables(url: string): Promise<() => Promise<void>> {
  const client = postgres(url, { max: 1 })
  await client`SELECT pg_advisory_lock(95)`
  return () => client.end()
}
