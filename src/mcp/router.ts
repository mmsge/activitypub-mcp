import { Hono } from 'hono'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Context } from 'hono'
import { createMcpServer } from './server.js'
import { requireMcpAuth } from './auth.js'
import { createSkiffServer } from './skiff/server.js'
import { requireSkiffKey } from './skiff/auth.js'
import { logger } from '../lib/logger.js'

const app = new Hono()

// Gate the MCP endpoint: a valid OAuth access token (browser/mobile clients) or
// the static MCP_API_KEY (header-only clients). Runs before the handler, so
// unauthenticated requests get 401 (with a WWW-Authenticate header that triggers
// OAuth discovery) and never reach the MCP server or transport.
app.use('/mcp', requireMcpAuth)

// The Skiff endpoint has a key of its own, and '/mcp' above does not match it (ADR 0093).
app.use('/mcp/skiff', requireSkiffKey)

app.all('/mcp', (c) => serve(c, createMcpServer))
app.all('/mcp/skiff', (c) => serve(c, createSkiffServer))

async function serve(c: Context, create: () => McpServer) {
  try {
    const server = create()
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined, // stateless
    })
    await server.connect(transport)
    const response = await transport.handleRequest(c.req.raw)
    return response
  } catch (e) {
    logger.error(e, 'MCP error')
    return c.json({ error: 'MCP error' }, 500)
  }
}

export { app as mcpRouter }
