import { createMiddleware } from 'hono/factory'
import { config } from '../../config.js'
import { safeEqual } from '../../lib/safe-equal.js'

/**
 * The key /mcp/skiff accepts, or null when the endpoint is closed.
 *
 * One key per audience (ADR 0092, 0093). A value shared with another key would let the
 * holder of that one in, so it counts as no key at all.
 */
function skiffKey(): string | null {
  const key = config.SKIFF_MCP_KEY
  const others = [config.REST_API_KEY, config.MCP_API_KEY, config.VINYL_LOG_KEY, config.VINYL_APP_KEY]
  return key && !others.includes(key) ? key : null
}

/**
 * Gate /mcp/skiff: SKIFF_MCP_KEY as a bearer token, and nothing else. No OAuth, since
 * Skiff can't log in, and no pointer to it in the 401, since that login would not open
 * this endpoint.
 */
export const requireSkiffKey = createMiddleware(async (c, next) => {
  const key = skiffKey()
  if (!key) {
    return c.json({ error: 'Skiff endpoint closed: SKIFF_MCP_KEY is not set, or equals another key' }, 503)
  }
  const bearer = /^Bearer\s+(.+)$/i.exec(c.req.header('authorization') ?? '')?.[1]?.trim()
  if (!bearer || !safeEqual(bearer, key)) {
    return c.json({ error: 'Authentication required' }, 401, { 'WWW-Authenticate': 'Bearer' })
  }
  return next()
})
