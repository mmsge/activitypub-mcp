# 0088 — the phone page is a private admin page

**Status:** Accepted
**Date:** 2026-12-12
**Topics:** scrobbles, vinyl, lastfm, admin
**Contributors:** Markus (asked for a page to tap a side on from the phone, and took the
plan's default: a private page on the bot's admin, not a page of its own) + Claude (agent
decisions: one big button per side, an unsplit record's buttons dashed and badged, the
split question answered on the page with the proposal, the page calls the tool functions
in-process rather than `POST /vinyl/sides`)

**Affects:** `src/admin/router.tsx`, `src/admin/plate-admin.ts`, `src/admin/views/plate.tsx`,
`src/admin/views/media-tabs.tsx`, `src/admin/views/layout.tsx`
**Extends:** [0086](0086-a-vinyl-side-is-scrobbled-by-saying-so.md),
[0087](0087-stopping-flipping-and-finished-sides.md)

## Context

0086 and 0087 start and stop a side from chat. At the turntable, with the sleeve in one
hand, typing a sentence is slower than a tap, and the needle drop is the moment the stamps
are taken from.

## Decision

1. **The page is `/admin/plate` ("Platespelar"), behind the admin session.** It writes a
   play and scrobbles to Last.fm, so it has the same gate as every other admin write. The
   Vinyl tab links to it with one wide button.
2. **It calls `startVinylSide` and `stopVinylSide` in the process,** the same functions as
   the MCP tools and `POST /vinyl/sides`. The page holds no `VINYL_LOG_KEY` and sends no
   bearer token from the browser. Plays it logs carry `source = 'phone'`.
3. **The shelf is listed with one button per side.** A record whose printed numbers name
   its sides gets those; one without gets A and B, dashed and badged «Utan sidedeling».
   A search box filters on artist, title and album.
4. **The split question is answered on the page.** A tap on an unsplit side answers
   `needs_split`; the page reloads with the proposed tracks for that side and one button to
   start with them (`track_positions`). Saving the split stays Tekaren's job, as in 0086,
   and the page says so.
5. **"Går no" shows the side still going out** with the track playing and when the last
   one goes to Last.fm, in Europe/Oslo clock time, and a Stopp button. That is the admin,
   so times may show; nothing here reaches the public stream.
6. **Without Last.fm write access the page says so** at the top, and the buttons answer
   `not_configured` and log nothing, as the tool does.

## Consequences

- The admin session lasts a day, so the phone signs in once a day. A home-screen bookmark
  of `/admin/plate` lands on the login page and back.
- There is no second way in to keep in step: a change to the tool's answers shows up here
  through `noticeFor`, and an answer it has no line for falls back to the tool's message.
