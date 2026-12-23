# 0093 — Skiff has an endpoint of its own

**Status:** Accepted
**Date:** 2026-12-23
**Topics:** MCP, Skiff, auth, visibility, search
**Contributors:** Markus (asked for Skiff tools; chose the subjects, read only, and followers-only
posts shown and marked) + Claude (agent decisions: a second endpoint, its key, the text format,
`when` in words, word search with folded letters)

**Affects:** `src/mcp/skiff/`, `src/mcp/router.ts`, `src/config.ts`, `src/lib/thread-store.ts`
**Extends:** [0026](0026-rest-serves-public-posts-only.md), [0092](0092-the-rest-key-does-not-open-mcp.md)

## Context

Skiff is a chat app on Android with Gemini Nano as its model. It offers a model at most 20 tools a
turn, and Nano does badly with long descriptions, many arguments, nested JSON and date sums. `/mcp`
has 63 tools made for Claude, and answers such as ten gigs in 21,744 characters.

## Decision

`/mcp/skiff` is a second MCP server in the same process, over the same database.

- **Few tools, one question each.** At most four arguments, descriptions of at most 100
  characters, plain text answers with the answer on the first line. Every tool declares
  `skiff/profile: cp/1` and is marked read-only.
- **Its own key.** `SKIFF_MCP_KEY` opens this endpoint only, and no other key or OAuth token opens
  it. A lost phone costs one key. A value shared with another key counts as none.
- **No write function is registered here.** A test pins the exact list of tools.
- **`when` is words**, turned into Oslo dates by the server.
- **Search folds letters and matches each word**, unlike `search_actor_content`'s exact phrase.
- **Followers-only posts are included and marked.** The reader is the owner, as on `/mcp` (0026).

Trimming the tools on `/mcp` instead was rejected: Claude uses what Nano can't.

## Consequences

- A tool is added in `src/mcp/skiff/` by hand. A new tool on `/mcp` does not appear for Skiff.
- Folding letters in SQL means no index helps the search. Measured on 60,000 posts it is well
  inside Skiff's ten seconds.
- `fold()` and `foldSql()` must agree. `posts.db.test.ts` checks that, and the other queries,
  against a real Postgres. It is skipped unless `SKIFF_TEST_DATABASE_URL` names an empty one, so CI
  does not run it. Run it when changing a query here.
