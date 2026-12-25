import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { getDb } from '../db/client.js'
import { vinylLooseRecords, vinylPlays } from '../db/schema.js'
import { sidesOf, trackSide, type SideRecord } from './vinyl-side.js'

/**
 * Records played without being on the shelf (ADR 0095): scanned, looked up through Tekaren,
 * played once, and remembered so the next scan opens the sides at once.
 *
 * Outside this file such a record is a `SideRecord` whose `record_copy_id` is NEGATIVE, its
 * own id with a minus. Tekaren's ids are positive, so the sign says which list a record is
 * from, and everything that starts, flips and shows a side needs no second kind of record.
 * A play never stores the negative id: it has `loose_record_id` for that.
 */

/** What Tekaren's lookup says to send back to add the record. Passed on, never read closely. */
export const addBodySchema = z.object({ title: z.string().max(300).optional(), barcode: z.string().max(20).optional() })
  .catchall(z.union([z.string().max(300), z.number()]))

export const looseSchema = z.object({
  record: z.object({
    title: z.string().trim().min(1).max(300),
    artist: z.string().trim().min(1).max(300).nullish(),
    year: z.number().int().nullish(),
    cover_url: z.string().url().startsWith('https://').max(500).nullish(),
    format: z.string().max(40).nullish(),
    tracks: z.array(z.object({
      position: z.number().int().positive(),
      number: z.string().max(10).nullish(),
      title: z.string().min(1).max(300),
      length_s: z.number().nonnegative().nullish(),
    })).max(100),
  }),
  add: addBodySchema,
})

/** Sides from A and on, each with its track positions. */
export const splitSchema = z.record(z.string().regex(/^[A-H]$/), z.array(z.number().int().positive()).min(1).max(100))

type LooseRow = typeof vinylLooseRecords.$inferSelect

/** A barcode as 14 digits, so a UPC and the EAN with a zero in front are the same. */
export function gtin14(code: string | null | undefined): string | null {
  const digits = (code ?? '').replace(/\D/g, '')
  return digits.length >= 8 && digits.length <= 14 ? digits.padStart(14, '0') : null
}

export function asSideRecord(row: LooseRow): SideRecord {
  return {
    record_copy_id: -row.id, title: row.title, artist: row.artist, album_title: null, year: row.year,
    cover_url: row.coverUrl, format: row.format, barcode: row.barcode, tracks: row.tracks,
  }
}

export async function looseRows(ids: number[]): Promise<LooseRow[]> {
  return ids.length ? getDb().select().from(vinylLooseRecords).where(inArray(vinylLooseRecords.id, ids)) : []
}

/** Every remembered record that is still not on the shelf. */
export async function looseRecords(): Promise<SideRecord[]> {
  return (await getDb().select().from(vinylLooseRecords).where(isNull(vinylLooseRecords.recordCopyId))).map(asSideRecord)
}

/**
 * The remembered record with this negative id. Once added to the shelf it carries the copy id
 * there instead, for a phone that still holds the old one.
 */
export async function looseRecord(copyId: number): Promise<SideRecord | null> {
  const [row] = await looseRows([-copyId])
  if (!row) return null
  return row.recordCopyId == null ? asSideRecord(row) : { ...asSideRecord(row), record_copy_id: row.recordCopyId }
}

/** What adds a remembered record to the shelf, and its sides when they are known. */
export async function looseToAdd(copyId: number) {
  const [row] = await looseRows([-copyId])
  if (!row) return null
  const record = asSideRecord(row)
  const sides = sidesOf(record)
  return {
    add: addBodySchema.parse(row.addBody),
    split: sides && Object.fromEntries(sides.map((s) =>
      [s, row.tracks.filter((t) => trackSide(t) === s).map((t) => t.position)])),
  }
}

/** Remember a record, or find it again by barcode, else by artist and title. Returns its negative id. */
export async function keepLoose({ record, add }: z.infer<typeof looseSchema>): Promise<number> {
  const barcode = gtin14(add.barcode)
  const row = {
    title: record.title, artist: record.artist ?? null, year: record.year ?? null, coverUrl: record.cover_url ?? null,
    format: record.format ?? 'lp', barcode, addBody: add,
    tracks: record.tracks.map((t) => ({ position: t.position, number: t.number ?? null, title: t.title, length_s: t.length_s ?? null })),
  }
  return getDb().transaction(async (tx) => {
    const sameName = and(
      sql`lower(${vinylLooseRecords.title}) = lower(${row.title})`,
      sql`lower(COALESCE(${vinylLooseRecords.artist}, '')) = lower(${row.artist ?? ''})`,
    )
    const [seen] = await tx.select().from(vinylLooseRecords).where(and(
      isNull(vinylLooseRecords.recordCopyId), sameName,
      barcode ? or(eq(vinylLooseRecords.barcode, barcode), isNull(vinylLooseRecords.barcode)) : undefined,
    )).limit(1)
    // The barcode named another record before; the owner has just said what it really is.
    if (barcode) {
      await tx.update(vinylLooseRecords).set({ barcode: null })
        .where(and(eq(vinylLooseRecords.barcode, barcode), seen ? sql`${vinylLooseRecords.id} <> ${seen.id}` : undefined))
    }
    if (seen) {
      // Its tracks stay: they may carry a split the owner confirmed.
      await tx.update(vinylLooseRecords).set({ barcode: barcode ?? seen.barcode }).where(eq(vinylLooseRecords.id, seen.id))
      return -seen.id
    }
    const [made] = await tx.insert(vinylLooseRecords).values(row).returning({ id: vinylLooseRecords.id })
    return -made.id
  })
}

/**
 * The record is on the shelf now: its earlier plays are plays of that copy. Found by its
 * negative id, or by barcode when it was added from a new lookup.
 */
export async function markAdded(copyId: number | null, barcode: string | undefined, recordCopyId: number): Promise<void> {
  const code = gtin14(barcode)
  if (copyId === null && !code) return
  await getDb().transaction(async (tx) => {
    const [row] = await tx.update(vinylLooseRecords).set({ recordCopyId })
      .where(copyId !== null ? eq(vinylLooseRecords.id, -copyId) : eq(vinylLooseRecords.barcode, code!))
      .returning({ id: vinylLooseRecords.id })
    if (!row) return
    await tx.update(vinylPlays).set({ tekarenRecordCopyId: recordCopyId })
      .where(and(eq(vinylPlays.looseRecordId, row.id), isNull(vinylPlays.tekarenRecordCopyId)))
  })
}

/** The tracks numbered A1, A2, B1 by a confirmed split, or null when it does not cover them all in order. */
export function numberTracks(tracks: LooseRow['tracks'], split: Record<string, number[]>): LooseRow['tracks'] | null {
  const numbers = Object.keys(split).sort().flatMap((side) => split[side].map((position, i) => ({ position, number: `${side}${i + 1}` })))
  if (numbers.length !== tracks.length || numbers.some((n, i) => n.position !== tracks[i].position)) return null
  return tracks.map((t, i) => ({ ...t, number: numbers[i].number }))
}

export async function setLooseSides(copyId: number, split: Record<string, number[]>): Promise<void> {
  const [row] = await looseRows([-copyId])
  const tracks = row && numberTracks(row.tracks, split)
  if (tracks) await getDb().update(vinylLooseRecords).set({ tracks }).where(eq(vinylLooseRecords.id, row.id))
}
