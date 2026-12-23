import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import pkg from '../../../package.json' with { type: 'json' }
import { registerMusicTools } from './music.js'
import { registerPostTools } from './posts.js'
import { registerStageTools } from './stage.js'
import { registerTrainTools } from './trains.js'

/**
 * The server Skiff connects to, at /mcp/skiff: a few read-only tools with short text
 * answers, for Gemini Nano on a phone. The full server at /mcp is a separate one, and
 * nothing registered there shows up here. Never register a tool that writes (ADR 0093).
 */
export function createSkiffServer(): McpServer {
  const server = new McpServer({ name: 'ActivityPub', version: pkg.version })
  registerPostTools(server)
  registerStageTools(server)
  registerMusicTools(server)
  registerTrainTools(server)
  return server
}
