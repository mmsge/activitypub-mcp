import { Hono } from 'hono'
import { timingSafeEqual } from 'node:crypto'
import { config } from '../config.js'
import { logger } from '../lib/logger.js'
import { logVinylPlay, logVinylPlaySchema } from '../mcp/tools/vinyl-plays.js'

/**
 * `POST /vinyl/plays`: the one HTTP route that writes (ADR 0079).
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

app.post('/plays', async (c) => {
  if (!config.VINYL_LOG_KEY) {
    return c.json({ error: 'Vinyl logging disabled: VINYL_LOG_KEY not configured' }, 503)
  }
  const authHeader = c.req.header('authorization')
  const bearer = authHeader ? /^Bearer\s+(.+)$/i.exec(authHeader)?.[1]?.trim() : undefined
  const provided = bearer ?? c.req.header('x-api-key')?.trim()
  if (!provided || !safeEqual(provided, config.VINYL_LOG_KEY)) {
    return c.json({ error: 'Unauthorized' }, 401)
  }

  let body: unknown
  try { body = await c.req.json() } catch { return c.json({ error: 'Body must be JSON' }, 400) }
  const withDefault = body && typeof body === 'object' && !Array.isArray(body)
    ? { source: 'nfc', ...(body as Record<string, unknown>) }
    : body
  const parsed = logVinylPlaySchema.safeParse(withDefault)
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

export { app as vinylLogRouter }
