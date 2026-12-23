import { timingSafeEqual } from 'node:crypto'

/** Compare two secrets without leaking, by how long it takes, how much of them matched. */
export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  // timingSafeEqual throws on a length mismatch, so compare lengths first.
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB)
}
