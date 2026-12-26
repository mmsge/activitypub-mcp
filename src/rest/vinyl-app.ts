import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { config } from '../config.js'
import { logger } from '../lib/logger.js'
import { safeEqual } from '../lib/safe-equal.js'
import { fetchOwnedRecords, resetOwnedRecordsCache, tekarenPhone } from '../lib/tekaren.js'
import { appLoose, appNow, appShelf } from '../lib/vinyl-app.js'
import {
  addBodySchema, keepLoose, looseToAdd, looseRecord, looseRecords, looseSchema, markAdded, setLooseSides, splitSchema,
} from '../lib/vinyl-loose.js'
import { deletePlay, history } from '../lib/vinyl-history.js'
import { latestSide, resumeSide, undoSide } from '../lib/vinyl-side-store.js'
import { currentStylus, fitStylus, fitStylusSchema, removeStylus, removeStylusSchema } from '../lib/vinyl-stylus.js'
import { notifyMsgeDebounced } from '../lib/msge-webhook.js'
import { allPlays } from '../mcp/tools/vinyl-shelf.js'
import { logPastSides, logPastSidesSchema } from '../mcp/tools/vinyl-past.js'
import { startVinylSide, startVinylSideCheckedSchema, stopVinylSide, stopVinylSideSchema } from '../mcp/tools/vinyl-side.js'

/**
 * `/vinyl/app`: everything the B-sida app on the phone calls (ADR 0094), behind
 * `VINYL_APP_KEY`, which opens nothing else. Start and stop are the MCP tools' own functions.
 * An answer with a `status` is a 200 whatever the status, as on `/vinyl/sides`.
 */

/** A side older than this is not on the turntable any more. */
const LATEST_WINDOW_MS = 6 * 60 * 60_000

/** The key, or null when closed. A value shared with another key counts as none (ADR 0093). */
function appKey(): string | null {
  const key = config.VINYL_APP_KEY
  const others = [config.REST_API_KEY, config.MCP_API_KEY, config.SKIFF_MCP_KEY, config.VINYL_LOG_KEY]
  return key && !others.includes(key) ? key : null
}

const app = new Hono()

app.use('*', async (c, next) => {
  const key = appKey()
  if (!key) return c.json({ error: 'App routes closed: VINYL_APP_KEY is not set, or equals another key' }, 503)
  const bearer = /^Bearer\s+(.+)$/i.exec(c.req.header('authorization') ?? '')?.[1]?.trim()
  if (!bearer || !safeEqual(bearer, key)) return c.json({ error: 'Unauthorized' }, 401)
  c.header('Cache-Control', 'no-store')
  return next()
})

app.onError((e, c) => {
  logger.error(e, `${c.req.method} ${c.req.path} failed`)
  return c.json({ error: 'Internal error' }, 500)
})

async function readBody<S extends z.ZodTypeAny>(c: Context, schema: S, fixed: Record<string, unknown> = {}): Promise<{ data: z.output<S> } | { error: Response }> {
  let body: unknown
  try { body = await c.req.json() } catch { return { error: c.json({ error: 'Body must be JSON' }, 400) } }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: c.json({ error: 'Body must be a JSON object' }, 400) }
  const parsed = schema.safeParse({ ...body, ...fixed })
  return parsed.success ? { data: parsed.data } : { error: c.json({ error: 'Invalid request', issues: parsed.error.issues }, 400) }
}

app.get('/shelf', async (c) => {
  const [owned, plays, loose, stylus] = await Promise.all([fetchOwnedRecords(), allPlays(), looseRecords(), currentStylus()])
  // tekaren_error with no records means the shelf could not be read, not that it is empty.
  return c.json({ tekaren_error: owned.error, records: appShelf(owned.records, plays), loose: appLoose(loose, plays), stylus })
})

app.get('/now', async (c) => {
  const now = new Date()
  const [latest, owned] = await Promise.all([latestSide(new Date(now.getTime() - LATEST_WINDOW_MS)), fetchOwnedRecords()])
  const loose = latest?.copyId != null && latest.copyId < 0 ? await looseRecord(latest.copyId) : null
  // server_time lets the phone correct for its own clock.
  return c.json({ server_time: now.toISOString(), now: appNow(latest, loose ? [loose, ...owned.records] : owned.records, now) })
})

app.post('/sides', async (c) => {
  const read = await readBody(c, startVinylSideCheckedSchema.and(z.object({ split: splitSchema.optional() })), { source: 'phone' })
  if ('error' in read) return read.error
  const { split, ...input } = read.data
  // The split the owner just confirmed, saved so the question is asked once. The start does
  // not wait for it to succeed: `track_positions` already says what is on this side.
  if (split && input.tekaren_record_copy_id !== undefined) await saveSplit(input.tekaren_record_copy_id, split)
  return c.json(await startVinylSide(input))
})

app.post('/sides/stop', async (c) => {
  const read = await readBody(c, stopVinylSideSchema)
  return 'error' in read ? read.error : c.json(await stopVinylSide(read.data))
})

const playSchema = z.object({ play_id: z.string().uuid() })

app.post('/sides/undo', async (c) => {
  const read = await readBody(c, playSchema)
  if ('error' in read) return read.error
  const result = await undoSide(read.data.play_id)
  if (result.status === 'undone') notifyMsgeDebounced('plate')
  return c.json(result)
})

app.post('/sides/resume', async (c) => {
  const read = await readBody(c, playSchema)
  if ('error' in read) return read.error
  const result = await resumeSide(read.data.play_id)
  if (result.status === 'resumed') notifyMsgeDebounced('plate')
  return c.json(result)
})

// ---- What has been played, and correcting it (ADR 0097) ---------------------------------

app.get('/plays', async (c) => {
  const [owned, loose] = await Promise.all([fetchOwnedRecords(), looseRecords()])
  return c.json({ plays: await history(owned.records, loose) })
})

app.post('/plays', async (c) => {
  const read = await readBody(c, logPastSidesSchema)
  if ('error' in read) return read.error
  const result = await logPastSides(read.data)
  // Saved once the play is, so a time that is refused saves nothing.
  if (result.status === 'logged' && read.data.split) await saveSplit(read.data.tekaren_record_copy_id, read.data.split)
  return c.json(result)
})

app.post('/plays/delete', async (c) => {
  const read = await readBody(c, playSchema)
  if ('error' in read) return read.error
  const result = await deletePlay(read.data.play_id)
  if (result.status === 'deleted') notifyMsgeDebounced('plate')
  return c.json(result)
})

// ---- The stylus (ADR 0098). How long it has played comes with the shelf. ------------------

app.post('/stylus', async (c) => {
  const read = await readBody(c, fitStylusSchema)
  return 'error' in read ? read.error : c.json(await fitStylus(new Date(read.data.fitted_at)))
})

app.post('/stylus/delete', async (c) => {
  const read = await readBody(c, removeStylusSchema)
  return 'error' in read ? read.error : c.json(await removeStylus(read.data.stylus_id))
})

// ---- A record that is not on the shelf (ADR 0095) ---------------------------------------

const lookupSchema = z.object({
  barcode: z.string().trim().min(8).max(20).optional(),
  artist: z.string().trim().min(1).max(300).optional(),
  title: z.string().trim().min(1).max(300).optional(),
  release_id: z.string().uuid().optional(),
  release_group_id: z.string().uuid().optional(),
}).refine((v) => v.barcode || v.title || v.release_id || v.release_group_id, { message: 'give a barcode, a title or an id' })

app.post('/lookup', async (c) => {
  const read = await readBody(c, lookupSchema)
  return 'error' in read ? read.error : c.json(await tekarenPhone('lookup', read.data))
})

app.post('/loose', async (c) => {
  const read = await readBody(c, looseSchema)
  return 'error' in read ? read.error : c.json({ status: 'kept', record_copy_id: await keepLoose(read.data) })
})

const addSchema = z.union([
  z.object({ add: addBodySchema }),
  z.object({ record_copy_id: z.number().int().negative() }),
])

app.post('/records', async (c) => {
  const read = await readBody(c, addSchema)
  if ('error' in read) return read.error
  const looseId = 'record_copy_id' in read.data ? read.data.record_copy_id : null
  const remembered = looseId === null ? null : await looseToAdd(looseId)
  const add = 'add' in read.data ? read.data.add : remembered?.add
  if (!add) return c.json({ status: 'not_found' })
  const answer = await tekarenPhone('', add)
  if (typeof answer.record_copy_id === 'number') {
    // A split confirmed while it was only played once goes along, so it is not asked again.
    if (answer.status === 'added' && remembered?.split) await saveSplit(answer.record_copy_id, remembered.split)
    resetOwnedRecordsCache()
    await markAdded(looseId, add.barcode, answer.record_copy_id)
    notifyMsgeDebounced('plate')
  }
  return c.json(answer)
})

/** `replaces` is the barcode the owner saw and agreed to replace. Without it Tekaren keeps the old one. */
const barcodeSchema = z.object({
  record_copy_id: z.number().int().positive(),
  barcode: z.string().trim().min(8).max(20),
  replaces: z.string().trim().min(1).max(300).optional(),
})

app.post('/records/barcode', async (c) => {
  const read = await readBody(c, barcodeSchema)
  if ('error' in read) return read.error
  const { record_copy_id, ...body } = read.data
  const answer = await tekarenPhone(`${record_copy_id}/barcode`, body)
  // Whatever it said: `has_other` and `in_use` mean the phone was shown an old shelf.
  resetOwnedRecordsCache()
  return c.json(answer)
})

/** What a lookup said to send back, and the format wanted. None means any. */
const wishSchema = z.object({ add: addBodySchema, wanted_format: z.enum(['lp', 'ten_inch', 'single']).optional() })

app.get('/wishes', async (c) => c.json(await tekarenPhone('wishes')))

app.post('/wishes', async (c) => {
  const read = await readBody(c, wishSchema)
  if ('error' in read) return read.error
  const { add, wanted_format } = read.data
  return c.json(await tekarenPhone('wishes', { ...add, wanted_format }))
})

async function saveSplit(copyId: number, split: Record<string, number[]>) {
  if (copyId < 0) return setLooseSides(copyId, split)
  const answer = await tekarenPhone(`${copyId}/sides`, { sides: split })
  if (answer.status !== 'saved') logger.warn({ status: answer.status }, 'the split was not saved in Tekaren')
}

export { app as vinylAppRouter }
