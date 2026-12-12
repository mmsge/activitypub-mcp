import { runDeliveryWorker } from './deliver.js'
import { refreshStaleActors } from './refresh-actors.js'
import { syncScrobbles } from './sync-scrobbles.js'
import { runScrobbleRace } from './scrobble-race.js'
import { runConvergenceWatch } from './convergence.js'
import { checkRaceNowPlaying } from './scrobble-race-nowplaying.js'
import { syncBookMetadata } from './sync-book-metadata.js'
import { syncBookwyrmShelves } from './sync-bookwyrm-shelves.js'
import { syncNeodbMetadata } from './sync-neodb-metadata.js'
import { syncGigMetadata } from './sync-gig-metadata.js'
import { syncReadingHistory } from './sync-reading-history.js'
import { syncGardenContent } from './sync-garden-content.js'
import { sampleEngagement } from './sample-engagement.js'
import { runPostBreakout } from './post-breakout.js'
import { runBreakoutFastLane } from './breakout-fast-lane.js'
import { runBreakoutDigest } from './breakout-digest.js'
import { pruneActivityLog } from './prune-activity-log.js'
import { publishStatusNote } from './publish-status-note.js'
import { linkTripPosts } from './link-trip-posts.js'
import { syncStations } from './sync-stations.js'
import { syncStationWeather } from './sync-station-weather.js'
import { resolveTripLines } from './resolve-trip-lines.js'
import { syncLinkedinPosts } from './sync-linkedin-posts.js'
import { syncStorygraph } from './sync-storygraph.js'
import { classifyYoutubeShorts } from './classify-youtube-shorts.js'
import { walkThreads } from './walk-threads.js'
import { runVinylSideQueue } from './vinyl-side-queue.js'
import { writeCredentialsFrom } from '../lib/lastfm-write.js'
import { config } from '../config.js'
import { activeRaces } from '../lib/races-config.js'
import { logger } from '../lib/logger.js'
import { runJob } from './job-runs.js'

const SIX_HOURS_MS = 6 * 60 * 60_000

export function startScheduler(): void {
  // Delivery queue — every 30 seconds
  setInterval(async () => {
    await runJob('delivery', 'Delivery worker error', () => runDeliveryWorker())
  }, 30_000)

  // Vinyl side queue (ADR 0086) — every 30 seconds, and only on a box with Last.fm write
  // access: without it nothing can be queued, so there is nothing to tick for.
  if (writeCredentialsFrom(config)) {
    setInterval(async () => {
      await runJob('vinyl-side-queue', 'Vinyl side queue error', () => runVinylSideQueue())
    }, 30_000)
  }

  // Actor refresh — every hour
  setInterval(async () => {
    await runJob('actor-refresh', 'Actor refresh error', () => refreshStaleActors())
  }, 60 * 60_000)

  // Last.fm scrobble sync — interval configurable via LASTFM_SYNC_INTERVAL_SECONDS
  // (default 60s). The race watcher is chained to the sync rather than given its own
  // timer: it reacts to rows the sync just wrote, so an independent interval would
  // only add a window in which it reads stale counts.
  //
  // The convergence watcher rides the same chain for the same reason, and it must:
  // the one time the scrobble count and the train kilometres have been level, they
  // were level for three minutes and ten seconds. Nothing coarser than this tick can
  // see a window that narrow. It also evaluates on every tick rather than only when
  // the sync wrote something, because a train departing moves the other counter with
  // no ingest of any kind to react to.
  const scrobbleIntervalMs = config.LASTFM_SYNC_INTERVAL_SECONDS * 1_000
  setInterval(async () => {
    await runJob('scrobbles', 'Scrobble sync error', async () => {
      await syncScrobbles()
      await runScrobbleRace()
    })
    await runJob('convergence', 'Convergence watch error', () => runConvergenceWatch())
  }, scrobbleIntervalMs)

  // Live now-playing watch for the endgame of the scrobble race. Outside the endgame
  // this is one indexed row read and no API call, so a short interval is cheap.
  if (activeRaces().some(r => r.nowplayingGap > 0)) {
    setInterval(async () => {
      await runJob('race-nowplaying', 'Scrobble race now-playing error', () => checkRaceNowPlaying())
    }, config.RACE_NOWPLAYING_INTERVAL_SECONDS * 1_000)
  }

  // Reading-history outbox backfill + shelf membership + book metadata enrichment
  // — every 6 hours. History first so newly-ingested books are present when
  // metadata enrichment collects the URLs to fetch; shelves before metadata for
  // the same reason. The shelf pull is what tells a finished book from one put
  // down, and /api/v1/books?shelf= is unanswerable until it has run at least once.
  setInterval(async () => {
    await runJob('reading', 'Reading sync error', async () => {
      await syncReadingHistory()
      await syncBookwyrmShelves()
      await syncBookMetadata()
    })
  }, SIX_HOURS_MS)

  // NeoDB film/TV catalog metadata enrichment — every 6 hours, its own interval
  // and independent of the BookWyrm reading chain.
  setInterval(async () => {
    await runJob('neodb', 'NeoDB metadata sync error', () => syncNeodbMetadata())
  }, SIX_HOURS_MS)

  // Gig catalogue enrichment — every 6 hours, its own interval alongside NeoDB's. A
  // gig's own facts do not move, but a setlist is typically filled in days after the
  // night, so the cache genuinely does need re-reading.
  setInterval(async () => {
    await runJob('gigs', 'Gig metadata sync error', () => syncGigMetadata())
  }, SIX_HOURS_MS)

  // Garden note-body crawl — every 6 hours, its own interval so a slow or
  // failing Obsidian origin never couples with the reading chain.
  setInterval(async () => {
    await runJob('garden', 'Garden content sync error', () => syncGardenContent())
  }, SIX_HOURS_MS)

  // Engagement sampling for the owner's recent posts — skip_unchanged writes
  // keep this cheap, so an hourly default builds smooth trends without bloat.
  //
  // The breakout ladder and its digest are chained to the sampler rather than given
  // their own timers, for the same reason the scrobble race is chained to the scrobble
  // sync: they react to the rows the sampler just wrote, so an independent interval
  // would only add a window in which they read stale counts. Both are DB-only — the
  // fast lane below is the sole part of the feature that talks to remote instances.
  setInterval(async () => {
    // One recorded job, three steps that still fail independently: a sampling error
    // must not stop the ladder reading what the sampler already wrote.
    await runJob('engagement', null, async () => {
      const errors: unknown[] = []
      try { await sampleEngagement() } catch (e) { logger.error(e, 'Engagement sampling error'); errors.push(e) }
      try { await runPostBreakout() } catch (e) { logger.error(e, 'Breakout check error'); errors.push(e) }
      try { await runBreakoutDigest() } catch (e) { logger.error(e, 'Breakout digest error'); errors.push(e) }
      if (errors.length) throw errors[0]
    })
  }, config.ENGAGEMENT_SAMPLE_INTERVAL_MINUTES * 60_000)

  // The breakout fast lane — re-reads engagement for posts published in the last
  // BREAKOUT_FAST_LANE_HOURS so a post taking off is caught while it is still
  // happening. Gated at registration AND inside the job: a disabled deployment pays
  // nothing for the timer, and toggling the env off takes effect without a restart.
  if (config.BREAKOUT_FAST_LANE_MINUTES > 0) {
    setInterval(async () => {
      await runJob('breakout-fast-lane', 'Breakout fast lane error', () => runBreakoutFastLane())
    }, config.BREAKOUT_FAST_LANE_MINUTES * 60_000)
  }

  // YouTube Shorts classification. Gated at registration AND inside the job, the fast
  // lane's idiom: a deployment that has turned it off pays nothing for the timer.
  //
  // Safe to run when there is nothing to do, and that is not a hope — both work queues are
  // partial indexes, so a settled archive costs two index probes and no rows. Stage 1 is
  // additionally bounded per run so a scheduled pass cannot exhaust the daily quota, and
  // stage 2 stays off until YOUTUBE_SHORTS_PROBE_ENABLED says otherwise.
  if (config.YOUTUBE_SHORTS_INTERVAL_HOURS > 0) {
    setInterval(async () => {
      await runJob('youtube-shorts', 'YouTube Shorts classification error', () => classifyYoutubeShorts())
    }, config.YOUTUBE_SHORTS_INTERVAL_HOURS * 60 * 60_000)
  }

  // Request-log retention — every 6 hours. Cheap (one indexed DELETE) and keeps the
  // "we store nothing about actors we don't follow" claim on the profile honest.
  setInterval(async () => {
    await runJob('prune-log', 'Activity-log prune error', () => pruneActivityLog())
  }, SIX_HOURS_MS)

  // The bot's own notes. Checked hourly rather than on the publishing interval itself,
  // because the job decides for itself whether anything is due — the interval is the
  // floor between status notes, not the tick rate — and the pinned intro should pick up
  // a config change without waiting out a whole week.
  setInterval(async () => {
    await runJob('status-note', 'Status-note publish error', () => publishStatusNote())
  }, 60 * 60_000)

  // Bind posts to the trips they were posted on — hourly. Both sides move: a post
  // arrives from Mastodon, or a re-imported CSV corrects an arrival time and
  // re-classifies the posts around it. The job is diff-based, so a tick with
  // nothing to do writes nothing (ADR 0023).
  setInterval(async () => {
    await runJob('trip-posts', 'Trip/post linking error', () => linkTripPosts())
  }, 60 * 60_000)

  // Station geocoding, then the weather at them — every 6 hours, chained so the
  // weather pass runs against coordinates the geocode pass just wrote. Both take a
  // bounded bite per run: Nominatim allows one request a second, and the whole
  // backfill is 115 stations with no deadline (ADR 0028).
  setInterval(async () => {
    await runJob('stations', 'Station/weather sync error', async () => {
      await syncStations()
      await syncStationWeather()
    })
  }, SIX_HOURS_MS)

  // Attribute trips to the named lines they ran on — hourly, alongside the trip/post
  // join for the same reason: a re-imported CSV can change a leg's stations or
  // distance. No external call and no bounded bite here, so a tick either finds
  // stale trips and recomputes them outright or writes nothing (ADR 0035).
  setInterval(async () => {
    await runJob('trip-lines', 'Line resolution error', () => resolveTripLines())
  }, 60 * 60_000)

  // LinkedIn posts from the DMA snapshot — weekly by default. The snapshot is
  // historical and complete on every call rather than a feed of changes, so a long
  // interval misses nothing; there is no cursor to fall behind. Gated on the token
  // so an unconfigured deploy does not tick a job that only logs its own absence.
  //
  // index.ts also runs this once at startup: setInterval's first fire is a full
  // interval away, which at 168 hours means a fresh deploy would ingest nothing
  // for a week.
  if (config.LINKEDIN_DMA_TOKEN) {
    setInterval(async () => {
      await runJob('linkedin', 'LinkedIn sync error', () => syncLinkedinPosts())
    }, config.LINKEDIN_SYNC_INTERVAL_HOURS * 60 * 60_000)
  }

  // StoryGraph reading journal from sidetal — hourly by default. Gated on BOTH the URL
  // and the token, the LinkedIn idiom: this ships before sidetal is deployed, and an
  // unarmed deployment should not tick a job that only logs its own absence. The job
  // repeats the check, so `npm run sync-storygraph` on an unarmed box says so too.
  //
  // index.ts also runs it once at startup, so arming it (fill /srv/bot/.env, redeploy)
  // shows a result immediately rather than an interval later. See ADR 0062.
  if (config.STORYGRAPH_API_URL && config.STORYGRAPH_API_TOKEN) {
    setInterval(async () => {
      await runJob('storygraph', 'StoryGraph sync error', () => syncStorygraph())
    }, config.STORYGRAPH_SYNC_INTERVAL_MINUTES * 60_000)
  }

  // Thread shape — the daily incremental pass. Gated at registration, so a deployment
  // with THREAD_WALK_INTERVAL_HOURS=0 pays nothing for the timer. The gate is
  // deliberately NOT repeated inside the job, unlike the fast lane's: the same function
  // backs `npm run walk-threads`, and a manual backfill must still run on a deployment
  // that has the nightly pass switched off.
  //
  // Only unsettled threads are walked, which is what makes this a daily job rather than
  // a nightly repeat of the backfill: once a thread's newest node is THREAD_SETTLED_DAYS
  // old it is skipped, and a settled thread that quietly gains a reply waits for the next
  // backfill. The bite is bounded by THREAD_MAX_REQUESTS_PER_RUN and paced by
  // THREAD_REQUEST_SPACING_MS, so a run cannot outpace the instance's rate limit however
  // large the backlog is (ADR 0057).
  if (config.THREAD_WALK_INTERVAL_HOURS > 0) {
    setInterval(async () => {
      await runJob('threads', 'Thread walk error', () => walkThreads({ mode: 'incremental' }))
    }, config.THREAD_WALK_INTERVAL_HOURS * 60 * 60_000)
  }

  logger.info({ scrobbleIntervalSeconds: config.LASTFM_SYNC_INTERVAL_SECONDS }, 'Scheduler started')
}
