import { createMiddleware } from 'hono/factory'
import { timingSafeEqual } from 'node:crypto'
import { config } from '../config.js'
import { verifyAccessToken } from '../oauth/store.js'
import { resourceMetadataUrl } from '../oauth/metadata.js'

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB)
}

/**
 * Build the WWW-Authenticate header that points clients at our protected-resource
 * metadata. This is what makes browser/mobile MCP clients (claude.ai) discover
 * the OAuth flow when they hit /mcp without a token.
 */
function wwwAuthenticate(error: string, description: string): string {
  return `Bearer error="${error}", error_description="${description}", resource_metadata="${resourceMetadataUrl()}"`
}

/**
 * The static key /mcp accepts, or null when there is none.
 *
 * Never REST_API_KEY, not even by way of an .env that gives both the same value: other
 * sites hold that key to read public posts, and /mcp has the write tools and the
 * followers-only posts (ADR 0092). An equal key fails closed.
 */
function mcpStaticKey(): string | null {
  const key = config.MCP_API_KEY
  if (!key || key === config.REST_API_KEY) return null
  return key
}

/**
 * Gate /mcp. Accepts EITHER a valid OAuth access token (used by claude.ai and any
 * client that can log in) OR the static MCP_API_KEY (for clients that can only send
 * a header). On failure, returns 401 with a WWW-Authenticate header that triggers
 * OAuth discovery. OAuth is always available, so /mcp is never public.
 */
export const requireMcpAuth = createMiddleware(async (c, next) => {
  if (c.req.method === 'OPTIONS') return next()

  const authHeader = c.req.header('authorization')
  const bearer = authHeader ? /^Bearer\s+(.+)$/i.exec(authHeader)?.[1]?.trim() : undefined

  // 1. OAuth access token.
  if (bearer) {
    const verified = await verifyAccessToken(bearer)
    if (verified) {
      c.set('oauthClientId', verified.clientId)
      return next()
    }
  }

  // 2. Static shared secret (Bearer or X-API-Key), if configured.
  const staticKey = mcpStaticKey()
  if (staticKey) {
    const provided = bearer ?? c.req.header('x-api-key')?.trim()
    if (provided && safeEqual(provided, staticKey)) return next()
  }

  return c.json(
    { error: 'invalid_token', error_description: 'Authentication required' },
    401,
    { 'WWW-Authenticate': wwwAuthenticate('invalid_token', 'Authentication required') },
  )
})
