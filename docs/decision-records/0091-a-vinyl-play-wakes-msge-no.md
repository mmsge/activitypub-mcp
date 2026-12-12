# 0091 — a vinyl play wakes msge.no

**Status:** Accepted
**Date:** 2026-12-12
**Topics:** vinyl, webhooks, msge.no
**Contributors:** Markus (noticed a side missing from /lyttar/plater, asked for it) + Claude
(agent decisions: a topic of its own, which writes notify, debounced)

**Affects:** `src/lib/msge-webhook.ts`, `src/mcp/tools/vinyl-plays.ts`, `src/lib/vinyl-play-store.ts`
**Extends:** [0053](0053-the-import-wakes-the-profile-it-feeds.md), [0055](0055-a-second-consumer-splits-transport-from-policy.md)

## Context

msge.no reads `/vinyl-plays` and `/vinyl-shelf` every 30 minutes. Side B of a single put on
from the phone page did not show on /lyttar/plater, though the page had refreshed after the
side before it. Nothing told msge.no a play had been logged.

## Decision

Every write to `vinyl_plays` sends `notifyMsgeDebounced('plate')`:

- `logVinylPlay`, which the tools, `POST /vinyl/plays`, the side flow and the admin all use;
- `deleteVinylPlay`;
- `setPlayCopy`, since the copy decides the cover and the shelf count;
- `mergeIntoOnePlay`, after its transaction commits.

`plate` is a topic of its own. `lyttar` would wake every music poller on msge.no, while a
play changes only the turntable page. msge.no registers `plate` on its plater poller in the
same change, so it is not sent ahead of its receiver.

The worker filling `ended_at` and attaching or excluding scrobbles do not notify. The public
page shows neither a time nor a scrobble count.

## Consequences

- A side shows on msge.no within about ten seconds of the tap (the debounce).
- Scrobbles stay un-notified (0053's reasoning holds for them). A turntable logs a few plays a
  day, so this costs a handful of POSTs, not one a minute.
- A failed or unconfigured webhook costs the old 30-minute wait and nothing else.
