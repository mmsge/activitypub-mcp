import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { z } from 'zod'
import { logger } from '../../lib/logger.js'
import { WhenError } from './when.js'

/** A mistake the model or the user can put right. Its message is the whole answer. */
export class ToolError extends Error {}

/** Skiff's compact profile: short descriptions, few arguments, answers as text. */
export const PROFILE = { 'skiff/profile': 'cp/1' }

/**
 * Register a Skiff tool. Every one is read-only and compact, set here so that no tool can
 * forget it, and every failure becomes one sentence that says what to do.
 */
export function skiffTool<S extends z.ZodRawShape>(
  server: McpServer,
  name: string,
  description: string,
  shape: S,
  run: (input: z.infer<z.ZodObject<S>>) => Promise<string>,
): void {
  const handler = async (input: unknown) => {
    try {
      return { content: [{ type: 'text' as const, text: await run(input as z.infer<z.ZodObject<S>>) }] }
    } catch (e) {
      const known = e instanceof ToolError || e instanceof WhenError
      if (!known) logger.error({ err: e, tool: name }, 'Skiff tool failed')
      const text = known ? e.message : "The archive didn't answer. Say so, and suggest trying again in a moment."
      return { isError: true, content: [{ type: 'text' as const, text }] }
    }
  }
  server.registerTool(
    name,
    { description, inputSchema: shape, annotations: { readOnlyHint: true, openWorldHint: false }, _meta: PROFILE },
    handler as never,
  )
}
