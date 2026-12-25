# activitypub-mcp

## Deployment environment

This service runs on a shared Hetzner VPS (SSH alias `msge`, IP `157.180.66.111`).

| Key | Value |
|-----|-------|
| Server path | `/srv/bot` |
| Domain | `bot.skvip.lol` |
| Host port | `3000` (must be `0.0.0.0:3000`, not `127.0.0.1:3000`) |
| Runtime | Docker Compose |
| Deploy | `make deploy` (pulls latest code, rebuilds app image, restarts) |

## Central ingress — do not manage Caddy here

TLS and routing are handled centrally in **`github.com/mmsge/naustet-server`** — not in this repo.

- The Caddyfile block for this service lives at `naustet-server/Caddyfile`
- Service documentation lives at `naustet-server/services/activitypub-mcp.md`
- To change routing or the domain, edit that repo and run `make reload` on the server

This repo previously had its own bundled Caddy service in `docker-compose.yml` — that was removed (PRs #8/#9) because central Caddy now handles TLS. Do not add a Caddy service back to this repo.

## Other services on the same server

| Service | Domain | Host port |
|---------|--------|-----------|
| skjenelangs.no | skjenelangs.msge.no | 4001 |
| markescence | markescence.msge.no | 4002 |
| daggerheart (river-sky) | rpg.msge.no | 4000 |
| **activitypub-mcp** | bot.skvip.lol | **3000** |
| **meg (offentleg straum)** | meg.msge.no | **3000** (same container) |

**Port 3000 is reserved for this service.** Do not change it without updating the Caddyfile in `naustet-server`.

## Two domains, one container

This app serves **two sites on port 3000**, routed on the `Host` header by a
dispatcher at `serve()` in `src/index.ts`:

| Host | What it is |
|------|------------|
| `bot.skvip.lol` | The ActivityPub actor, the admin UI, MCP and the REST API |
| `meg.msge.no` | A public, unauthenticated stream of Markus' own posts |

They are two separate Hono apps, not route groups — so the actor and the admin UI
are *not mounted* on the public host, and a route added to the bot app cannot leak
onto it. `STREAM_DOMAIN` unset disables the stream entirely. Caddy points both
domains at `172.18.0.1:3000`. See ADR 0018.

## Breakout alerts

When one of Markus' posts beats **his own baseline** (p90 → p99 → personal best of that
account's own recent posts), an ntfy push goes to `n.msge.no` on its own topic
(`NTFY_TOPIC_BREAKOUT`, default `tut-treff`), plus a low-priority digest each evening.
`BREAKOUT_ENABLED` is **off by default** and the first run after arming is silent — it
records where every post already stands rather than replaying the archive. Inspect at
**Admin → Fediverse → Breakouts** (`/admin/k/fediverse?tab=breakouts`) or via `get_post_breakouts`. See ADR 0036.

The one rule not to "simplify" back: every score is the post's **peak** across its whole
snapshot history, never the latest snapshot. Engagement counts go down, and reading the
latest one would let an un-favourite lower the record every other post is measured against.

## Follows

Follows are rows in `follows`, and that table is what the inbox gate reads. Two ways in:
`FOLLOW_ACTORS` (synced on boot) and **Admin → Fediverse → Følgjer**, which can follow by
handle or actor URL, retry a pending or rejected follow, and unfollow. The **Hent utboks**
result offers to follow the actor it just read. See ADR 0074.

- **`FOLLOW_ACTORS` wins on boot.** An unfollow of a listed account comes back at the next
  restart; the admin badges those rows and says so. Remove it from `/srv/bot/.env` too.
- **A follow is still not a sampling permission** (ADR 0058).

## Engagement sampling reaches other people's servers

The hourly sampler and the ten-minute breakout fast lane are the only jobs here that poll
remote instances on a timer, and **`ENGAGEMENT_SAMPLE_ORIGINS` is the list of hosts they
may dial**. It is a politeness list, not a capability one. See ADR 0058.

Rules not to "simplify" back:

- **A follow is not a permission.** The watchlist is every accepted follow, which is every
  service Markus has an account on — `minreol.dk` and `bookwyrm.social` are somebody else's
  machines. Ungated, this polled them 20 times an hour forever; their admin noticed before
  we did.
- **Empty polls NOTHING, never everything.** Unset falls back to `OWNER_INSTANCE` alone,
  and unset with no owner instance logs what to set and returns. Defaulting outward is the
  whole incident.
- **`OWNER_INSTANCE` is always in the set.** The breakout ladder is built on his own
  account, so a list omitting it is a typo, and honouring it silences the alerts while
  everything still looks configured.
- **The gate binds the timers, never `getEngagement`.** An explicit call is a person asking
  about one post, and that was never the rude part.
- **The gate is applied to the POST's host, not the actor's.** The actor filter is the
  cheap pass; the ap_id is the string actually dialled.
- **`skip_unchanged` bounds the TABLE, not the traffic.** An unchanged count is still a
  request. The only lever that reduces outbound load is not asking.
- **A REST 401/403 is not a private post.** `/api/v1/statuses/:id` is a Mastodon route, and
  NeoDB answers 401 for its whole API — so it falls through to the AP object like 404 does.
  A genuinely private post refuses the AP object too, which is the leg that can tell the
  difference.

## Twitter archives are actors that never update

`@MThorr@twitter.com` and `@mvrkws@twitter.com` are imported archives (ADR 0067), stored as
ordinary actors and `objects` rows. `twitter.com` is in `ARCHIVE_DOMAINS`
(`src/lib/archive-actors.ts`); there is no server behind it.

Rules not to "simplify" back:

- **Never dial an archive actor.** `resolveActorByHandle` answers from the table,
  `fetchActor` returns the stored row at any age, and `refreshStaleActors` skips the domain.
  Removing any one of the three brings back a WebFinger call to Twitter or 20 failed
  refreshes per run.
- **Retweets are type `Announce`**, so `object_types: ["Note"]` means the account's own words.
- **The tweet rides along verbatim in `raw.twitterArchive.tweet`.** The importer is an
  upsert precisely so a parser fix is a re-run; do not drop fields from `raw` as "unused".
- **The importer does not go through `ingestObject`.** Its enrichment queues and msge.no
  webhook are for live objects. Derive columns with the same helpers instead.
- **The archive's email, phone, IPs, DMs, likes and follower lists are not imported.**
- **`ARCHIVE_MEDIA_DIR` is never swept** (unlike the image cache): those files are the archive.

## TikTok is an archive actor too

`@markusrote@tiktok.com` is the TikTok account, imported the Twitter way (ADR 0078): one
actor, one `objects` row per post, `Video` (or `Image` for a photo post) at its own page.
`npm run build-tiktok-archive -- ~/Jottacloud/TikTok` runs **on the Mac** and writes
`tiktok-archive.json`; upload that at **Admin → Import → TikTok-arkiv** or run
`npm run import-tiktok-archive -- <file>` in the container. `get_actor_posts` takes
`sort_by` (`views`, `likes`, `shares`, `replies`) and returns `engagement` per post.

Rules not to "simplify" back:

- **Never dial tiktok.com.** `tiktok.com` and `www.tiktok.com` are both in `ARCHIVE_DOMAINS`:
  the handle is on one and every page, the actor's `ap_id` included, on the other. Dropping
  either sends WebFinger or the actor refresh to TikTok. `get_engagement` refuses archive
  hosts for the same reason.
- **Never store the export's CDN links.** `Link` is a signed address that expires in ten
  days. The build counts how many it holds (several means a photo post) and copies none.
- **Never serve a `url` that does not open.** The 64 posts with no yt-dlp metadata have a
  synthetic `ap_id` (`…/@markusrote#arkiv-<UTC second>`) and `url` null. Not the profile,
  not a search.
- **The join is the exact second.** The export has no id; `Date` as UTC equals yt-dlp's
  `timestamp` to the second. No tolerance window, and a shared second pairs nothing.
- **The export stays on the Mac and only the posts list is read.** DMs, searches and watch
  history are in the same file. The build reads `Post.Posts.VideoList` and named fields.
- **The importer does not go through `ingestObject`**, and stores no files. The row helpers
  are shared with the Twitter importer in `src/jobs/archive-objects.ts`.
- **Views live in `raw.tiktokArchive.post.views`.** AS2 has no property for them; likes,
  shares and replies are `totalItems` collections. `metricExpr` and `engagementOf` must agree.
- **A count sort breaks ties newest first in BOTH directions**, and `metricOrderBy` and
  `metricKeysetCondition` read that from one constant. `sort_order` reverses the count only.
  Giving the tie-break the sort's direction looks tidier and makes `asc` and `desc` disagree
  about which of two equal posts comes first; letting ORDER BY and the cursor's WHERE drift
  apart pages past or repeats a post at a tie, and never errors.

## Scrobble races

Two things in the listening history race head-to-head, and a **side is an entity**: an
artist, an album or a track. Races live in **`races.json` at the repo root** (path
overridable with `RACES_CONFIG_PATH`), several run at once, and each carries its own ntfy
`topic`, `milestones`, `endgame_gap` and `nowplaying_gap`. `list_scrobble_races` /
`get_scrobble_race`, `/api/v1/scrobble-races` and `/api/v1/scrobble-race`. See ADR 0051
and 0052.

Rules not to "simplify" back:

- **`albums` and `tracks` are LISTS.** Last.fm files a single under its own album name, so
  `The Good Witch` and `Lost The Breakup` are separate rows for one campaign. A list folds
  them together, and `album_name IN (…)` counts each row once — a sum of per-name counts
  gives the same answer today and double counts the day two names overlap.
- **Matching is EXACT**, unlike `get_scrobble_stats`' substring `ilike`. A countdown that
  reaches zero must not have its finish line moved by a "feat. …" credit, and `lower()`
  would seq-scan the whole table on every 60-second sync tick.
- **The state table keeps its dedupe columns.** `leader_plays`/`challenger_plays`,
  `last_announced_gap` and `last_nowplaying_*` are what keep the watcher quiet;
  `endgame_armed_at` is a timestamp **latch**, not a boolean level (ADR 0022).
- **`overtaken_at` never re-fires and never clears.** A challenger who falls back behind
  after winning leaves the race resolved. A race added *after* its crossover has that
  timestamp reconstructed from the stored plays, not read off the latest one.
- **`races.json` must be in the image** — `Dockerfile` copies it explicitly. Without that
  line the service boots with no races, which looks exactly like the feature working.
- `RACE_LEADER_ARTIST` / `RACE_CHALLENGER_ARTIST` are **deprecated** and honoured for one
  release by the tool only; the notifier reads `races.json`. Remove them from
  `/srv/bot/.env`.

## Vinyl plays

Last.fm cannot say a scrobble came from the turntable, so `vinyl_plays` says it: one row per
play of a record, beside `scrobbles` and never editing them. `get_vinyl_plays`,
`/api/v1/vinyl-plays`, **Admin → Musikk → Vinyl** (log, list, delete), and the writers
`log_vinyl_play`, `delete_vinyl_play` and `POST /vinyl/plays`. See ADR 0079.

Rules not to "simplify" back:

- **Artist and album are the Last.fm spellings**, the two values Finale's
  `finale://album?name=…&artist=…` link takes. Normalising them breaks the sticker link.
- **A log is an upsert on (artist, album, started_at).** A double tap or a re-run backfill
  must correct a play, never add a second one.
- **`POST /vinyl/plays` takes `VINYL_LOG_KEY` only and lives outside `/api/v1`.** That
  router is read-only and every route on it accepts the read key, which other sites hold.
- **The admin form reads its times as Oslo wall clock** (`src/lib/oslo-time.ts`), because
  `datetime-local` sends no zone and the admin shows every time in Europe/Oslo.
- **Candidates are suggestions, never logged automatically** (ADR 0080). `findAlbumRuns`
  cuts a run on a new album, a gap over 25 minutes, or one of the run's first three
  tracks coming back (the record restarting). A repeat further in is a reprise, like the two
  «City of Stars» on *La La Land*, and stays in the run (ADR 0083). A double scrobble
  within a minute counts once.
- **A merge is a log, so it is an upsert** (ADR 0083). Ticked candidates must be one album
  and at most one Tekaren copy. Plays already logged for a ticked run are folded in, in one
  transaction, never left beside the merged one to count the same scrobbles twice.
- **Singles come from the shelf, not a lower minimum** (ADR 0081). `findOwnedRuns` matches
  scrobbles against Tekaren's owned records (`TEKAREN_READ_KEY`) and keeps runs of any
  length; lowering `min_tracks` would list every song streamed on its own. A failed
  Tekaren read must never break the finder.
- **`scrobble_count` is the album rule plus attached, minus excluded** (ADR 0082). The album
  rule still matches on album only, because a featured track is filed under its own artist
  credit ("Maisie Peters & Julia Michaels") on the same album. A double scrobble within a
  minute counts once. The album match ignores case, in `sameAlbum` and in `albumRuleFor`'s
  SQL alike: a side takes Tekaren's spelling and its scrobbles take Last.fm's. The finder's
  "already logged" check and the merge use `sameAlbum` too.
- **Attaching never edits `scrobbles`.** `vinyl_play_scrobbles` has no foreign key to it on
  purpose, and keeps a snapshot, so a scrobble that leaves the archive shows as missing.
- **A scrobble belongs to one play.** The partial unique index and `takenElsewhere` both
  guard it; dropping either lets two plays count the same track.
- **Only «inside» suggestions go in «Legg til alle».** "Like ved", another version and a
  taken scrobble are a person's call: a stream looks exactly like the next track.
- **A compilation matches any artist, but only on its album title** (ADR 0084). A
  «Various Artists» soundtrack is scrobbled under each track's artist. Dropping the album
  guard in `recordFor` lets any artist's song of the same title match it.
- **The shelf counts a play by copy id, else by name** (`get_vinyl_shelf`,
  `/api/v1/vinyl-shelf`, ADR 0084). Side A then side B is ONE play of the record (ADR 0090):
  `plays` folds sides, `side_plays` is the row count. msge.no republishes it, so add nothing private from
  Tekaren to it. `set_vinyl_play_copy` changes only the copy id; do not route it through
  the upsert, which rewrites side, note and end.

## Scrobbling to Last.fm

The bot can write to Last.fm (ADR 0085), for the vinyl side flow only. Three secrets in
`/srv/bot/.env`, never in git: `LASTFM_API_KEY`, `LASTFM_SHARED_SECRET` and
`LASTFM_SESSION_KEY`. The session key is minted once with `npm run lastfm-auth` inside the
container and lasts until the app is revoked on last.fm.

Rules not to "simplify" back:

- **Any one of the three blank means read-only**, and that is the normal unarmed state, not
  an error. `writeCredentialsFrom` is the only gate.
- **Nothing in `lastfm-write.ts` throws.** `auth` means stop and tell Markus; `temporary`
  means try again later. Treating `auth` as retryable hammers Last.fm with a dead key.
- **The archive still learns scrobbles from the sync**, never from what the bot sent.

## Vinyl sides

"Started side A of Florescence" in chat, or a tap on the phone page, logs the play as vinyl
and scrobbles the side's tracks to Last.fm as each ends (ADR 0086). `start_vinyl_side` and
`POST /vinyl/sides` are one function; `vinyl_side_queue` holds the tracks; the worker ticks
every 30 s, and only on a box with Last.fm write access.

Rules not to "simplify" back:

- **A track is sent after it ENDS, stamped with when it STARTED.** Last.fm ignores a stamp
  it thinks is still playing ("too new", code 4). Sending the side at the needle drop loses
  every track but the first.
- **The side comes from the printed numbers, never a guess.** An unknown split is a
  `needs_split` question with a proposal; only Markus's answer (saved in Tekaren with
  `set_record_tracks`, or `track_positions`) starts the side.
- **Two matching records is a question, never a pick.**
- **The duplicate check reads the archive, not Last.fm.** Finale scrobbles at track start
  (ADR 0030), so by the time a track ends its double is already synced.
- **The shelf is read fresh here.** The five-minute cache would hide a split saved a moment
  ago and ask the same question twice.
- **Play times stay off public pages.** The admin and the authenticated API show them; the
  public stream must not.
- **One turntable, one side** (ADR 0087). A new start cuts the side still going out where
  the new one starts; `stop_vinyl_side` cuts it now. The track cut mid-play counts only past
  half its length or four minutes.
- **The same side again within two minutes is a double tap**, not a restart. Removing that
  guard makes a second tap drop the first play's tracks and log a second play.
- **A finished side that was still going out is only cut**, never queued again.
- **A compilation's artists come from the archive, on its own album only** (ADR 0089). A
  track title matched without the album would take any artist's song of that name. A track
  the archive cannot place is `needs_artists`, a question; never guess it and never skip it.
- **The phone page is `/admin/plate`, behind the admin session** (ADR 0088). It calls the
  tool functions in the process; it never holds `VINYL_LOG_KEY` or sends a token from the
  browser.

## The B-sida app

`/vinyl/app` serves B-sida, the Android app that starts sides (ADR 0094): `shelf`, `now`, `sides`,
`sides/stop`, `sides/undo` and `sides/resume`, in `src/rest/vinyl-app.ts`. `lookup`, `loose` and `records` are for a
sleeve that is not on the shelf (ADR 0095).

Rules not to "simplify" back:

- **`VINYL_APP_KEY` opens these routes and nothing else**, and no other key opens them. The NFC link
  holds `VINYL_LOG_KEY`, so sharing it means a lost phone breaks the stickers.
- **Undo stops when the first track has ended**, not when it was sent. The worker may send it at any
  moment after that, and Last.fm has no undo.
- **`cut_at` is exactly the new side's `started_at`.** That is how undo finds the side it cut.
  Rounding either one, or cutting at another time, leaves the cut side dead after an undo.
- **A negative record id is a remembered record that is not on the shelf.** It never goes on a play:
  `tekaren_record_copy_id` stays null and `loose_record_id` says which. msge.no reads the first one.
- **Loose records are never in `/shelf`'s `records`.** They have their own list, `loose`.
- **Only `/vinyl/app` uses `TEKAREN_PHONE_KEY`.** It can add to the shelf; `TEKAREN_READ_KEY` cannot.
- **Run `vinyl-side-undo.db.test.ts` after changing the cut, the undo or the resume, and
  `vinyl-app-loose.db.test.ts` after changing a start or a loose record**: both are skipped without
  `SKIFF_TEST_DATABASE_URL` (an empty, migrated Postgres).

## Convergence watcher

Two monotonic counters over the same archive — `total_scrobbles` and `total_km` — and an
ntfy push the moment they **meet** (priority `high`) or **swap places** (priority
`default`), on its own topic (`NTFY_TOPIC_CONVERGENCE`, default `konvergens`).
`CONVERGENCE_ENABLED` is **on** by default. They have met once, 2020-01-11 at 3,298 each,
and that state held three minutes and ten seconds. Inspect at `get_convergence` or
`/api/v1/convergence`. See ADR 0056.

Rules not to "simplify" back:

- **A leg counts from when it DEPARTED, not from `status = 'Completed'`.** Viaduct
  freezes `Planned` on any row imported once and never re-exported — the ADR 0031 trap
  that hid 13 journeys from the public stream. Two legs today (397 km) are departed and
  still `Planned`, and at ~35 km/day that is a week and a half of difference in when the
  counters next meet. `departure_at <= now()` is what "Completed, or departed" means.
- **The dedupe key is `(kind, occurred_at)`, never a row id.** A re-imported leg gets a
  new uuid for the same journey (identity is `from/to/departure_at`, ADR 0048) and the
  post-import walk re-derives every crossing from scratch. Keyed on an id, both would
  read as new and push again.
- **`occurred_at` is the cause's own instant, never detection time.** A backfilled export
  puts a crossing in the past; `historical` is what makes the copy past tense.
- **The watermark is valid for scrobbles and NOT for legs.** `sync-scrobbles` cursors on
  `max(uts) + 1`, so a play can never arrive behind it. An import can insert, correct or
  delete a leg at any date, which shifts the running difference for everything after —
  so the import and prune paths call `runConvergenceWatch({ recompute: true })` and walk
  the whole archive. The tick's fast path exists only because that hazard cannot reach it.
- **A scrobble can never flip the sign without landing on zero.** It steps by one, so it
  always visits `d = 0`. Every crossover is therefore a kilometre lump, and *leaving* an
  equality window is the resolution of a crossing already announced — not a new one.
- **The row is written before the push and stamped after it.** `notified_at` makes the
  table a retry queue: a failed publish leaves the crossing owed and does not advance the
  watermark. The watcher refuses to run without `NTFY_PASSWORD` for the same reason — the
  row is its own "already told you" mark, so anything recorded while unarmed is buried.
- **It evaluates on every tick, not only when the sync wrote rows.** A train departing
  moves the other counter on a clock, with no ingest to react to.
- **Several new crossings collapse into ONE push.** Only a backfill produces more than
  one; announcing each would be a burst about a single edited CSV row.

## Gigs

Concert attendances federate from **Gigowl** (`@markus@gigowl.social`, software name
`samklang`) as ordinary public Notes whose `tag` carries a `Link` named `Konsert` pointing at
the concert. That link is the discriminator; the concert URL dereferences as an AS2 `Event`
and is the join key. `get_gigs` / `get_gig_details` / `get_gig_stats`, `/api/v1/gigs`,
**Admin → Musikk → Konsertar**, and its own lane on the public stream. See ADR 0037.

The origin used to live at `samklang.msge.no` with Nynorsk paths (`/konsert/`, `/oppmote/`,
`/brukar/`) and moved, in one window, to `gigowl.social` with English ones (`/gig/`,
`/attendance/`, `/user/`) — Gigowl's ADR 0029 and 0030, ours 0038. Two consequences worth
knowing before touching anything gig-shaped:

- **`canonicalGigUri` in `src/lib/gig-attendance.ts` rebases every Gigowl URI on the way in.**
  A stored `raw` payload is kept exactly as delivered, so replaying one is what would
  otherwise reopen the old keys. `npm run rebase-gig-origin` moved the stored rows once.
- **`https://samklang.msge.no/ns#` is NOT the old domain — it is the JSON-LD vocabulary**,
  frozen by the origin and shared by every instance of the software. Nothing may move it;
  the RSVP status tags point at it.

Two more rules not to "simplify" back:

- **`gig_date` is the night of the gig; `published_at` is when it was logged.** The origin
  stamps a Note with the attendance's `updatedAt`, so a decade of concerts imported in one
  afternoon all publish that afternoon. Every gig surface sorts on `gig_date`.
- **Never fetch the origin with an `Accept` header mentioning `text/html`.** Gigowl answers
  HTML for anything ambiguous, so a browser-ish header silently returns a web page and
  looks exactly like a missing ActivityPub representation.

## Thread shape

Every conversation rooted in one of Markus' own toots is walked and stored as a **tree of
ids and links, never of words**: status id, origin, permalink, parent, depth, publish time,
`@user@host` handle, mine-or-theirs. `get_thread_leaderboard` / `get_thread_tree`,
`/api/v1/thread-leaderboard` and `/api/v1/thread-tree`, and **Admin → Fediverse → Trådar**. The daily
pass is `THREAD_WALK_INTERVAL_HOURS` (0 disables); the full pass is
`npm run walk-threads -- --backfill --max-requests=2500`. See ADR 0057.

`replies_count` counts DIRECT children only, which is the whole reason this exists — four
replies that each spawned an argument beat thirteen flat ones on tree size, and the REST
count cannot see it.

Rules not to "simplify" back:

- **No column anywhere can hold reply content, and that is enforced twice.** Every text
  column carries a CHECK constraining it to a handle, a hostname, an id or an https URL —
  `handle` accepts `@user@host` and nothing else — and `src/db/thread-schema.test.ts` pins
  the column set so a new column fails CI. Either layer alone is a convention.
- **The root is a node, at depth 0, and it is his.** So the tree renders from one query.
  Every `external_*` figure excludes it, which is what makes a thread he is only talking to
  himself in score zero rather than one and drop off the leaderboard.
- **An orphan takes its subtree with it.** A reply under a followers-only reply is dropped,
  never promoted to depth 1. Re-parenting would invent an exchange *and* disclose how many
  answers the hidden reply drew.
- **A walk REPLACES the node set in one transaction, and a failed fetch never reaches it.**
  That is how a deleted reply disappears with nothing tombstoned — and why a 404 or a
  timeout writes `walk_error` and leaves the stored tree alone. A failure is therefore
  invisible unless listed, so **Admin → Fediverse → Trådar** lists it.
- **`newest_node_at` falls back to the ROOT's own `published_at`.** Without it a brand-new
  toot reads as settled the moment it is first walked, during exactly the week its replies
  arrive. Settled (newest node ≥ `THREAD_SETTLED_DAYS`) is skipped by the daily pass; only a
  backfill revisits it.
- **The context is read UNAUTHENTICATED first.** An anonymous context can only contain
  public and unlisted statuses, so a followers-only reply never reaches this process at all.
  The token is a fallback for an instance that refuses anonymous reads, not the default.
- **One request per ROOT, not per node.** Mastodon's context endpoint returns the whole
  descendant subtree; walking node by node would be ~40,000 requests for data one call
  already gives.
- **"No actors" is TWO conditions and they are reported separately.** Nothing configured
  (set `THREAD_ACTORS`/`OWNER_ACTOR`) and configured-but-matched-nothing (the handle is
  not spelled the way the archive spells it) have different fixes, and both print the
  stored handles so neither needs a psql session. Unset falls back to accepted follows
  running Mastodon, so a deploy that configures nothing still walks.

## The Skiff endpoint

`/mcp/skiff` is a small second MCP server for the Skiff app and Gemini Nano, in `src/mcp/skiff/`,
behind `SKIFF_MCP_KEY`. See ADR 0093.

Rules not to "simplify" back:

- **Never register a tool that writes, and never let another key in.** `endpoint.test.ts` pins the
  tool list and refuses every other key.
- **Answers are short text, not JSON.** A list stays under 2,000 characters (`MAX_LIST`). Returning
  the handler's object, as `/mcp` does, fills Nano's context.
- **Dates come in as words** through `parseWhen`. Asking the model for ISO dates gets wrong dates.
- **`fold()` and `foldSql()` must agree.** Run the database tests after changing either, or any
  query there: they are skipped without `SKIFF_TEST_DATABASE_URL` (an empty, migrated Postgres).

## Webhooks out

This service wakes two others on the box when data lands, so neither has to wait out
its own timer. Both are **fire-and-forget optimisations**: every receiver still
re-reads on its own schedule, so a dropped, failed or unconfigured notification costs
latency and nothing else.

| Receiver | Module | Config pair | Fired by |
|----------|--------|-------------|----------|
| `bartenderen` (`/webhook/tog`) | `src/lib/trip-webhook.ts` | `BARTENDEREN_WEBHOOK_*` | the train-trip import and prune |
| `msge.no` (`/webhook/:emne`) | `src/lib/msge-webhook.ts` | `MSGE_WEBHOOK_*` | trip + YouTube imports, the trip **prune**, the garden sync, every ingested object, and every vinyl play written (`plate`) |

The three rules live once, in **`src/lib/webhook-post.ts`**: never throw (a failed
notification must not fail the import that triggered it), never retry (every receiver
already re-reads on a timer, and a retry loop here is a second worse implementation
of it), and never stay quiet about a failure (naustet-server ADR 0011 — weeks of
silently-401ing ntfy pushes behind `curl -sf … || true`). ADR 0053 predicted a second
consumer would want its own config pair and its own call rather than a fan-out, and
that held — what it did not anticipate is that those three are **transport, not
policy**. ADR 0055 records the split.

Rules not to "simplify" back:

- **Scrobbles are deliberately NOT notified.** Both sides tick at 60 s, so the saving
  is under 30 seconds — against a POST every minute forever, and a permanently
  occupied rate-limit slot on the receiver. ADR 0053's value was collapsing a
  four-hour worst case; here the worst case is one minute.
- **`ingestObject` is debounced, and the debounce has a CEILING.** It fires once per
  object and a NeoDB repair or outbox re-crawl pushes hundreds through in seconds. A
  trailing debounce with no ceiling is reset by every new object, so a long backfill
  would send *nothing at all* — `MAX_DELAY_MS` is not optional. The timer is
  `unref()`d, or a pending debounce holds a short-lived script (and vitest) open.
- **The topic is the upstream event, not the page.** `tog`, `tuben`, `bok`, `film`,
  `tut`, `bilete`, `tankehav`, `lyttar`, `poppis`, `plate`. Which pollers each wakes is
  msge.no's business, declared in its own registry, so it can add a page without a
  change here.
- **A NeoDB *book* mark is `bok`, not `film`.** msge.no's `/film` is built from
  `/watched`, which is film and TV; routing a book there wakes a poller that will
  never show it. `isNeodbBookUrl` is already imported in `create.ts` for enrichment
  routing, so the check is free.
- **A vinyl play is `plate`, not `lyttar`** (ADR 0091). `lyttar` wakes every music
  poller on msge.no; a side going on the turntable changes only /lyttar/plater. Unlike
  scrobbles it IS notified: a few plays a day, against a 30-minute wait for the page.
- **`msge.no` must be dialled on `172.18.0.1:4003`.** Its receiver refuses anything
  carrying `X-Forwarded-*`, so going through `https://msge.no` answers 404 by design.
- **Gig attendances map to `tut`** until msge.no grows a gig page — inventing a topic
  nothing listens to would be a wake that always 400s.

## NeoDB marks with an unknown watch date

A backlog film or series Markus has seen but cannot date is dated **2000-01-01 on minreol**.
That is the whole convention: the picker insists on a date, the mark's comment is never
parsed (ADR 0008), and the archive holds nothing real within a decade of it. The parser
decodes the sentinel to `watched_at = NULL` plus `watched_date_unknown = true`; `get_watched`
/ `get_catalogue_details` / `/api/v1/watched` report the flag and take it as a three-way
filter, the admin Watched tab shows a badge, and the public stream keeps the mark on the day
it was marked worded "hadde sett". See ADR 0060.

Rules not to "simplify" back:

- **The FLAG carries "unknown", never the date.** Decoding to null is what makes every
  existing consumer (sort last, no `watched_dates`, no `watched_year`) right for free. Keeping
  the sentinel in the column instead would need every date expression to know about it.
- **The window is ±1 day on the INSTANT, in one constant (`SENTINEL_WINDOW`).** minreol's own
  picker sends `1999-12-31T22:00:00+00:53`, which is 21:07 UTC on 31 December; a single-day
  check in any one zone misses the picker's own shape. The backfill SQL and the migration are
  built from those two strings and a test reads the migration to keep them in step.
- **It is a year-2000 sentinel, not "any 1 January".** `2014-01-01T12:00Z` is a real importer
  placeholder on several marks.
- **The upsert's null-fill arm checks `NOT watched_date_unknown`.** minreol federates a Create
  dated today and then the sentinel Update; a redelivered Create, or `reprocessStoredMarks`
  replaying it out of `objects.raw`, would otherwise refill the cleared date as "watched today".
- **`WATCHED_AT_BACKFILL` skips flagged rows.** The sentinel is still in `raw`, and a forced
  repair would read it straight back into the column.
- **The repair decodes AFTER it fills.** `backfillMarkWatchedDates()` then
  `decodeUnknownDateSentinels()`, never the other order.
- **"0 rows decoded" on deploy is correct.** Verified empty on 2026-09-25; here the suspicious
  number would be anything else.

## One work per title

Markus marks on more than one NeoDB instance (`minreol.dk`, then `neodb.social` from
13 November 2026), and each gives a title its own catalogue URL. `catalog_metadata.work_key`
says which rows are one work, and `get_watched` / `get_catalogue_details` serve one row per
work with marks merged across instances and every instance URL in `item_urls`. See ADR 0075.

Rules not to "simplify" back:

- **A season never matches on IMDb.** NeoDB gives seasons the show's IMDb id, so an IMDb
  match would fold season 1, season 2 and the show into one row. A season matches only on
  a TMDB link naming its own season.
- **Nothing merges on title.** A row with no TMDB link or IMDb id is its own work.
- **The representative is stable, not "newest".** Enriched beats a stub, then the lowest
  item URL. Twins refresh on separate clocks, so newest-enriched would swap the served row.
- **The regrouping runs at the end of every metadata sync pass.** The upsert can only join
  one stored twin; folding two works a later row bridges needs the whole table.

## English metadata from TMDB

neodb.social fills film and TV credits and descriptions from Douban, in Chinese. After NeoDB
enrichment, every item with a TMDB link is re-read from the TMDB API in `en-US`, and TMDB's
values win where present (`source_map` says `tmdb`). `TMDB_API_TOKEN` (Streaming Guide's
key) blank disables it; `npm run refine-tmdb` backfills. See ADR 0076.

Rules not to "simplify" back:

- **A failed TMDB call never blocks the mark.** NeoDB's values are stored, `tmdb_error` is
  set and the periodic sync retries, up to 5 attempts. A 404 is final.
- **A season reads the season AND the show.** Genres and creators live only on the show.
- **Only a link naming the item's own kind.** A season carrying the show's TMDB link is left
  alone, through the same `tmdbKey` as ADR 0075.
- **Every pass writes `tmdb_refined_at`.** A pass that did not refine clears it, so it never
  claims a refinement NeoDB's values have since overwritten.
- **The refiner reads the stored row, never NeoDB** (ADR 0077). `refine-tmdb` and the sync's
  refine pass ask TMDB only. Going through `enrichOne` re-fetched every item from NeoDB first,
  and minreol.dk answers 404 for all of them.
- **A NeoDB 404 on a stored row is `source_gone_at`, not `fetch_error`.** The record stands and
  is asked about once per `NEODB_STALE_DAYS`. As an error it was re-fetched every pass.

## Theatre

Markus logs theatre on minreol as NeoDB `Performance` (a play) and `PerformanceProduction`
(one staging of it) marks, category `performance`. `get_theatre` / `get_theatre_details` /
`get_theatre_stats`, `/api/v1/theatre*`, **Admin → Sjåing → Teater**, the stream kind
`theatre` ("såg på teater") and the msge.no topic `teater`. See ADR 0061.

Rules not to "simplify" back:

- **A URL is never a title.** NeoDB titles an item drafted from a web page with that page's
  address until someone names it, and a mark made in that window federates it as the tag
  name. The mapper skips URL-shaped titles and writes the row with `fetch_error` set, so
  the next periodic pass re-reads it. Dropping that error makes the URL title fresh for
  `NEODB_STALE_DAYS`. Applies to every category, not only theatre.
- **The troupe lives in `credits`.** NeoDB has no flat troupe field on a performance;
  `credits[].role = "troupe"` is the only place the company appears. Reading the flat
  arrays alone drops it.
- **A visit is a mark.** The theatre tools start from `neodb_marks` and LEFT JOIN the
  catalogue: an unenriched item is still an evening out, and an unmarked one is not.
  Wishlist is out unless asked for. The SQL hand-qualifies `m.`/`c.` because the two
  tables share column names.
- **`teater` is sent ahead of its receiver.** msge.no must register it; until then each
  theatre mark costs one logged 4xx and nothing else.

## StoryGraph pages (sidetal)

Markus' StoryGraph reading journal is scraped nightly by **sidetal**
(`mmsge/storygraph-leser`) on the same box and served as bearer-token JSON at
`http://172.18.0.1:4008`. `sync-storygraph` pulls it into `storygraph_journal_entries` and
`storygraph_books`; `get_pages_timeline` / `get_journal_entries`, `/api/v1/pages-timeline`
and `/api/v1/journal-entries` serve it. See ADR 0062.

Rules not to "simplify" back:

- **No timezone conversion, anywhere.** `entry_date` is already Markus' local day — sidetal
  stores the day StoryGraph shows. It is a Postgres `date` in string mode and never becomes
  a JS `Date`, a `timestamptz` or an `AT TIME ZONE` expression. The SQL goes through
  `::timestamp` (WITHOUT time zone) before `date_trunc`/`to_char`, because a bare date picks
  their `timestamptz` overloads and reads the session zone. Only "today" (the range clamp)
  is a zone question, and it is `osloDay(now)` in JS. The scrobble timeline's rule (ADR 0059)
  is the opposite case; do not copy its `AT TIME ZONE` here.
- **Never recompute `pages_read`.** It is StoryGraph's own per-update delta and a day's pages
  are `SUM(pages_read)` over live, dated entries. `pages_total` is a position that goes
  backwards on an edition change or a correction; differencing it invents spikes.
- **`since_updated` includes deletions.** The cursor is `max(source_updated_at)` minus a
  one-second overlap, and sidetal returns soft-deleted rows for it so a deletion propagates
  as `deleted_at`. Rows are filtered, never hard-deleted. The upsert only moves a row
  forwards in sidetal time and never rewrites `first_seen_at`.
- **A failed fetch is never an empty page.** 401/503/timeout/off-contract 200 is
  `recordFailure` (401/403 latches one ntfy), not a clean zero-row run.
- **Deploy-then-arm.** Blank `STORYGRAPH_API_URL` or `STORYGRAPH_API_TOKEN` disables the
  job. Arm by filling both in `/srv/bot/.env`, `make deploy`, then `npm run sync-storygraph`
  inside the container.

## StoryGraph read dates

BookWyrm federates a start only when a "started reading" status was posted, so many books
have a finish and no start and rereads fold into one window. Uploading a **StoryGraph library
export** at **Admin → Import** fills the gaps from its `Dates Read` column, one row per read in
`storygraph_reads`, matched to the BookWyrm book by ISBN-13 and then by normalised title with
an agreeing author. The merge runs in `loadCollapsedBooks`, so every reading tool sees it;
`get_reading_events` serves `book_reads` (one window per read) and a `*_source` beside every
date. See ADR 0063.

Rules not to "simplify" back:

- **BookWyrm always wins.** A StoryGraph date only ever fills a missing one. A date both sides
  have that differs is a conflict, logged and listed on the result page, and BookWyrm's is
  served. A start that would fall after BookWyrm's finish is refused the same way.
- **A reread is a second row, never a widened first one.** Identity is (actor, book_key,
  range_key), which is also what makes a re-import of the same file write nothing.
- **An export is complete for the books it lists, and only for those.** A read no longer
  listed for a book in the file is deleted; a book absent from the file is left alone.
- **An ambiguous title matches nothing.** A read on the wrong volume of a series is worse than
  one listed as unmatched. Unmatched rows are stored and reported, not shown.
- **Only dates.** Ratings, reviews, moods and the rest of the export are not read, and no
  column can hold them.
- **The dates are local days**, stored as DATEs verbatim — ADR 0062's rule.
- **A book is one collapse key across all its statuses** (ADR 0064). A comment often names
  only the Edition URL; keying it apart from the titled generatednote split one book into an
  unstarted half and an unfinished one, and made every title match ambiguous.

## Train routes (GPX)

viaduct.world's GPX export is its own upload at **Admin → Import → Train Routes (GPX)**,
writing `trip_tracks` (one row per leg, keyed on viaduct's trip id) and `viaduct_waypoints`.
`get_trip_tracks` / `/api/v1/trip-tracks` serve GeoJSON. See ADR 0070.

Rules not to "simplify" back:

- **The two imports never write each other's tables.** The CSV owns `train_trips`, the
  geocoder and admin own `stations`; the GPX owns its two tables.
- **The join is `(from_station, to_station, departure_local)`, at query time.** The GPX desc
  is the origin's wall clock, so no zone is involved, and there is no foreign key to go stale
  when a trip is pruned or the GPX arrives before its CSV. `tripTrackMatchSql` is the one
  spelling of it.
- **The file is the complete set, and an empty one is refused.** Replace-everything is
  Markus' choice; the refusal is what keeps a broken export from emptying the table.
- **Segments are kept in viaduct's order**, which is not travel order. A MultiLineString,
  never a guessed path.
- **Waypoints are compared with `stations`, never merged into it** (ADR 0072). Admin →
  Stations pins one at a time, only to a stored waypoint of that exact name, as a manual row.
- **`measured_km` is reported, never counted** (ADR 0071). It sums each segment and never
  bridges a gap, so it undercounts; no total, stat or the convergence watcher may read it.

## Stack

Hono + TypeScript, PostgreSQL. The `db` service (postgres) is internal-only and not exposed to the host. The `app` service exposes port 3000 to the host so central Caddy can reach it.

## Environment

Requires `.env` on the server at `/srv/bot/.env`.
Never commit `.env` to git.

## Station geocoding: a timezone is not a country

viaduct.world exports **`Europe/Paris` for every CET station** (Oslo S, Bergen, Göteborgs
central, Praha hl.n. …) and `Europe/London` for the UK ones: one zone per offset rule, not
per station. Read as a country, that put Bergen in Picardy. See ADR 0065.

Rules not to "simplify" back:

- **Never derive a country from `train_trips.from_tz`/`to_tz`.** The geocoder uses the leg's
  zone only to refuse hits whose clock disagrees with it.
- **A hit in a country with no zone in `COUNTRY_TZ` is refused** when the leg's zone is
  known (ADR 0066). Letting it through put Bangor in Maine and Tirano in Tirana. A new
  country the trips reach goes into the table; Albania and the Americas stay out.
- **`train_trips.from_tz`/`to_tz` stay verbatim.** `departure_at` is computed from them and
  the next import writes them back. The station's real zone is `stations.timezone`, derived
  from its geocoded country, and the trip API prefers it.
- **`source = 'manual'` rows are never re-geocoded**, by the scheduler or by
  `npm run regeocode-stations`. Pinning a row is the fix for a station Nominatim gets wrong.
