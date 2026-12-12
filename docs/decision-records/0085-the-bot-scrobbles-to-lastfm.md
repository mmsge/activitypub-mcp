# 0085 — the bot scrobbles to Last.fm

**Status:** Accepted
**Date:** 2026-12-12
**Topics:** scrobbles, vinyl, lastfm, write-path, secrets
**Contributors:** Markus (asked and answered: scrobble a vinyl side by saying so in chat or
tapping a phone page, with the bot holding Last.fm write access) + Claude (agent decisions:
the desktop auth flow in a script, the three-secret gate, the failure classes)

**Affects:** `src/lib/lastfm-write.ts`, `scripts/lastfm-auth.ts`, `src/config.ts`,
`.env.example`

## Context

Until now the bot only read Last.fm (`user.getRecentTracks`, ADR 0016). Scrobbling came from
Finale on the phone. To scrobble a vinyl side from chat, the bot must write: Last.fm's write
methods (`track.scrobble`, `track.updateNowPlaying`) take a user session key and are signed
with the app's shared secret ([API docs](https://www.last.fm/api/show/track.scrobble)).

## Decision

1. **Three secrets, all in `/srv/bot/.env`, none in git:** `LASTFM_API_KEY` (already there),
   `LASTFM_SHARED_SECRET` and `LASTFM_SESSION_KEY`. Any one blank leaves the bot read-only,
   which is the state every box starts in. `writeCredentialsFrom` is the one gate.
2. **The session key is minted once, by hand**, with `npm run lastfm-auth` in the container:
   the desktop flow (`auth.getToken`, approve in a browser, `auth.getSession`). The script
   prints the key and stores nothing. Last.fm session keys do not expire, so there is no
   refresh path to maintain; revoking the app at last.fm/settings/applications is the off
   switch, and re-running the script is the fix.
3. **Nothing throws.** Like the readers, a call returns `ok: false` with `reason`: `auth`
   (bad key or session, retrying will not help), `temporary` (Last.fm said come back: codes
   8, 11, 16, 29, or a 5xx), `network`, `http` or `api`. The caller decides what to keep.
4. **A scrobble's outcome is per track**, in input order, with Last.fm's ignored code, so a
   queue can tell "accepted", "too new, try later" and "never" apart.

## Consequences

- The bot now changes something outside the box on Markus's behalf. Only the vinyl side flow
  (ADR 0086) calls it; nothing scrobbles on a timer from data it did not just queue.
- Scrobbles the bot sends come back through the ordinary sync (`sync-scrobbles`) like any
  other, so the archive is still built from what Last.fm holds, never from what we sent.
