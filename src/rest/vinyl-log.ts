import { Hono, type Context } from 'hono'
import { timingSafeEqual } from 'node:crypto'
import { config } from '../config.js'
import { logger } from '../lib/logger.js'
import { logVinylPlay, logVinylPlaySchema } from '../mcp/tools/vinyl-plays.js'
import { startVinylSide, startVinylSideCheckedSchema, stopVinylSide, stopVinylSideSchema } from '../mcp/tools/vinyl-side.js'

/**
 * `POST /vinyl/plays`: the HTTP route that writes a play (ADR 0079). `POST /vinyl/sides`
 * below starts a side and shares its key (ADR 0086).
 *
 * It exists for the NFC sticker flow: a tap opens a small msge.no link, which posts the
 * play here and then redirects to Finale. It is mounted OUTSIDE `/api/v1` because that
 * router is read-only and every route on it accepts the read key; this one takes only
 * `VINYL_LOG_KEY`. The body is the `log_vinyl_play` tool input, and `source` defaults to
 * 'nfc' here, since that is the caller it was built for.
 */
function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB)
}

const app = new Hono()

/** The write key check shared by both routes: 503 unset, 401 wrong, null when let in. */
function refuse(c: Context): Response | null {
  if (!config.VINYL_LOG_KEY) {
    return c.json({ error: 'Vinyl logging disabled: VINYL_LOG_KEY not configured' }, 503)
  }
  const authHeader = c.req.header('authorization')
  const bearer = authHeader ? /^Bearer\s+(.+)$/i.exec(authHeader)?.[1]?.trim() : undefined
  const provided = bearer ?? c.req.header('x-api-key')?.trim()
  if (!provided || !safeEqual(provided, config.VINYL_LOG_KEY)) {
    return c.json({ error: 'Unauthorized' }, 401)
  }
  return null
}

async function jsonBody(c: Context, defaults: Record<string, unknown>): Promise<{ body: unknown } | { error: Response }> {
  let body: unknown
  try { body = await c.req.json() } catch { return { error: c.json({ error: 'Body must be JSON' }, 400) } }
  return {
    body: body && typeof body === 'object' && !Array.isArray(body)
      ? { ...defaults, ...(body as Record<string, unknown>) }
      : body,
  }
}

app.post('/plays', async (c) => {
  const refused = refuse(c)
  if (refused) return refused
  const read = await jsonBody(c, { source: 'nfc' })
  if ('error' in read) return read.error
  const parsed = logVinylPlaySchema.safeParse(read.body)
  if (!parsed.success) {
    return c.json({ error: 'Invalid request', issues: parsed.error.issues }, 400)
  }

  try {
    return c.json(await logVinylPlay(parsed.data), 200)
  } catch (e) {
    logger.error(e, 'POST /vinyl/plays failed')
    return c.json({ error: 'Internal error' }, 500)
  }
})

/**
 * `POST /vinyl/sides` (ADR 0086): start a side, the same call as the `start_vinyl_side`
 * tool, for the phone page and later the stickers. Same key as `/plays`. The answer is the
 * tool's, with its `status`; a question (`ambiguous`, `needs_split`) is a 200 like a success,
 * because the caller has to read `status` either way.
 */
app.post('/sides', async (c) => {
  const refused = refuse(c)
  if (refused) return refused
  const read = await jsonBody(c, { source: 'phone' })
  if ('error' in read) return read.error
  const parsed = startVinylSideCheckedSchema.safeParse(read.body)
  if (!parsed.success) {
    return c.json({ error: 'Invalid request', issues: parsed.error.issues }, 400)
  }
  try {
    return c.json(await startVinylSide(parsed.data), 200)
  } catch (e) {
    logger.error(e, 'POST /vinyl/sides failed')
    return c.json({ error: 'Internal error' }, 500)
  }
})

/** `POST /vinyl/sides/stop` (ADR 0087): the `stop_vinyl_side` tool, same key. */
app.post('/sides/stop', async (c) => {
  const refused = refuse(c)
  if (refused) return refused
  const read = await jsonBody(c, {})
  if ('error' in read) return read.error
  const parsed = stopVinylSideSchema.safeParse(read.body)
  if (!parsed.success) {
    return c.json({ error: 'Invalid request', issues: parsed.error.issues }, 400)
  }
  try {
    return c.json(await stopVinylSide(parsed.data), 200)
  } catch (e) {
    logger.error(e, 'POST /vinyl/sides/stop failed')
    return c.json({ error: 'Internal error' }, 500)
  }
})

export { app as vinylLogRouter }
