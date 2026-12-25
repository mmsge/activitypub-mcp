import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { config } from '../config.js'
import { logger } from '../lib/logger.js'
import { safeEqual } from '../lib/safe-equal.js'
import { fetchOwnedRecords } from '../lib/tekaren.js'
import { appNow, appShelf } from '../lib/vinyl-app.js'
import { latestSide, undoSide } from '../lib/vinyl-side-store.js'
import { notifyMsgeDebounced } from '../lib/msge-webhook.js'
import { allPlays } from '../mcp/tools/vinyl-shelf.js'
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
  const [owned, plays] = await Promise.all([fetchOwnedRecords(), allPlays()])
  // tekaren_error with no records means the shelf could not be read, not that it is empty.
  return c.json({ tekaren_error: owned.error, records: appShelf(owned.records, plays) })
})

app.get('/now', async (c) => {
  const now = new Date()
  const [latest, owned] = await Promise.all([latestSide(new Date(now.getTime() - LATEST_WINDOW_MS)), fetchOwnedRecords()])
  // server_time lets the phone correct for its own clock.
  return c.json({ server_time: now.toISOString(), now: appNow(latest, owned.records, now) })
})

app.post('/sides', async (c) => {
  const read = await readBody(c, startVinylSideCheckedSchema, { source: 'phone' })
  return 'error' in read ? read.error : c.json(await startVinylSide(read.data))
})

app.post('/sides/stop', async (c) => {
  const read = await readBody(c, stopVinylSideSchema)
  return 'error' in read ? read.error : c.json(await stopVinylSide(read.data))
})

const undoSchema = z.object({ play_id: z.string().uuid() })

app.post('/sides/undo', async (c) => {
  const read = await readBody(c, undoSchema)
  if ('error' in read) return read.error
  const result = await undoSide(read.data.play_id)
  if (result.status === 'undone') notifyMsgeDebounced('plate')
  return c.json(result)
})

export { app as vinylAppRouter }
