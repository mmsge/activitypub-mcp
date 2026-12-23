# 0092 — the REST key does not open MCP

**Status:** Accepted
**Date:** 2026-12-23
**Topics:** auth, MCP, REST, visibility
**Contributors:** Markus (chose to fix it before the Skiff endpoint) + Claude (found it while
planning that endpoint; agent decisions: a separate key, equal keys fail closed)

**Affects:** `src/mcp/auth.ts`, `src/config.ts`
**Extends:** [0026](0026-rest-serves-public-posts-only.md), [0079](0079-a-vinyl-play-is-a-row-beside-the-scrobbles.md)

## Context

`REST_API_KEY` is described as read-only, and the sites that republish the archive hold it.
ADR 0026 limits it to public posts, and ADR 0079 gave the vinyl log a key of its own because
of who holds this one. But `/mcp` accepted it too, as the header path for the Claude Code CLI.
MCP serves followers-only posts on purpose, and since 0079 it also has write tools. So the
read-only key could log and delete vinyl plays, start a side that scrobbles to Last.fm, and
read followers-only posts.

## Decision

`/mcp` accepts an OAuth access token or `MCP_API_KEY`, and refuses `REST_API_KEY`.

- `MCP_API_KEY` is optional and blank by default. Claude Code can log in with OAuth, so most
  setups never need it.
- An `MCP_API_KEY` equal to `REST_API_KEY` is ignored. Copying the old value across is the easy
  way to get a broken client working again, and it would reopen the hole without a sign.

## Consequences

- **Breaking**, hence 2.0.0: a client that sends `REST_API_KEY` to `/mcp` gets `401` until it
  logs in with OAuth or gets `MCP_API_KEY`.
- The REST API, its key and every site that reads it are unchanged.
- One key per audience: REST for the sites, `VINYL_LOG_KEY` for the vinyl writers,
  `MCP_API_KEY` for the owner's own clients.
