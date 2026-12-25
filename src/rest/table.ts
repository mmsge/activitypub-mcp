import type { ZodObject } from 'zod'
import { getActorPostsSchema, getActorPosts } from '../mcp/tools/actor-posts.js'
import { getActorReadingStatusSchema, getActorReadingStatus } from '../mcp/tools/actor-reading.js'
import { getActorMediaSchema, getActorMedia } from '../mcp/tools/actor-media.js'
import { searchActorContentSchema, searchActorContent } from '../mcp/tools/actor-search.js'
import { getFollowsSchema, getFollows } from '../mcp/tools/follows.js'
import {
  getActivityStatsSchema, getActivityStats,
  getRecentActivitiesSchema, getRecentActivities,
} from '../mcp/tools/activity-stats.js'
import { getReadingEventsSchema, getReadingEvents } from '../mcp/tools/reading-events.js'
import { getReadingStatsSchema, getReadingStats } from '../mcp/tools/reading-stats.js'
import { getReadingPaceSchema, getReadingPace } from '../mcp/tools/reading-pace.js'
import {
  getScrobblesSchema, getScrobbles,
  getScrobbleStatsSchema, getScrobbleStats,
} from '../mcp/tools/scrobbles.js'
import { getScrobbleTimelineRestSchema, getScrobbleTimeline } from '../mcp/tools/scrobble-timeline.js'
import { getPagesTimelineRestSchema, getPagesTimeline } from '../mcp/tools/pages-timeline.js'
import { getJournalEntriesSchema, getJournalEntries } from '../mcp/tools/journal-entries.js'
import {
  getYoutubeWatchesSchema, getYoutubeWatches,
  getYoutubeStatsSchema, getYoutubeStats,
} from '../mcp/tools/youtube-watches.js'
import { getNowPlayingSchema, getNowPlaying } from '../mcp/tools/now-playing.js'
import {
  getTrainTripsSchema, getTrainTrips,
  getTrainStatsSchema, getTrainStats,
} from '../mcp/tools/train-trips.js'
import { getTripPostsSchema, getTripPosts } from '../mcp/tools/trip-posts.js'
import { getTripWeatherSchema, getTripWeather } from '../mcp/tools/trip-weather.js'
import { getTripTracksSchema, getTripTracks } from '../mcp/tools/trip-tracks.js'
import { getStationDiscrepanciesSchema, getStationDiscrepancies } from '../mcp/tools/station-discrepancies.js'
import { getViaductWaypointsSchema, getViaductWaypoints } from '../mcp/tools/viaduct-waypoints.js'
import {
  listRailwayLinesSchema, listRailwayLines,
  getLineStatsSchema, getLineStats,
  getLineTripsSchema, getLineTrips,
} from '../mcp/tools/railway-lines.js'
import { publicOnly } from '../mcp/tools/scope.js'
import { getVinylPlaysSchema, getVinylPlays } from '../mcp/tools/vinyl-plays.js'
import { getVinylShelfSchema, getVinylShelf } from '../mcp/tools/vinyl-shelf.js'
import { getGardenPagesSchema, getGardenPages } from '../mcp/tools/garden-pages.js'
import { getGardenPageSchema, getGardenPage } from '../mcp/tools/garden-page.js'
import { getBookDetailsSchema, getBookDetails } from '../mcp/tools/book-details.js'
import { getBooksSchema, getBooks } from '../mcp/tools/books.js'
import { getWatchedSchema, getWatched, getCatalogueDetailsSchema, getCatalogueDetails } from '../mcp/tools/watched.js'
import { getGigsSchema, getGigs, getGigDetailsSchema, getGigDetails, getGigStatsSchema, getGigStats } from '../mcp/tools/gigs.js'
import { getTheatreSchema, getTheatre, getTheatreDetailsSchema, getTheatreDetails, getTheatreStatsSchema, getTheatreStats } from '../mcp/tools/theatre.js'
import {
  getHashtagStatsSchema, getHashtagStats,
  getHashtagTrendsSchema, getHashtagTrends,
} from '../mcp/tools/hashtag-stats.js'
import { getScrobbleRaceSchema, getScrobbleRace } from '../mcp/tools/scrobble-race.js'
import { listScrobbleRacesSchema, listScrobbleRaces } from '../mcp/tools/scrobble-races.js'
import { getConvergenceSchema, getConvergence } from '../mcp/tools/convergence.js'
import { getPostBreakoutsSchema, getPostBreakouts } from '../mcp/tools/post-breakouts.js'
import {
  getEngagementSchema, getEngagement,
  getEngagementTrendsSchema, getEngagementTrends,
} from '../mcp/tools/engagement.js'
import {
  getLinkedinPostsSchema, getLinkedinPosts,
  getLinkedinPostSchema, getLinkedinPost,
} from '../mcp/tools/linkedin-posts.js'
import { getLinkedinStatsSchema, getLinkedinStats } from '../mcp/tools/linkedin-stats.js'
import { getThreadLeaderboardSchema, getThreadLeaderboard } from '../mcp/tools/thread-leaderboard.js'
import { getThreadTreeSchema, getThreadTree } from '../mcp/tools/thread-tree.js'

/**
 * One row per MCP tool. Each REST endpoint reuses the same (schema, handler) pair
 * the MCP server wraps in `src/mcp/server.ts`. `numbers`/`booleans`/`arrays` tell
 * the GET coercion layer which query-string params need converting from strings
 * (the QUERY/POST JSON body needs none).
 *
 * REST path rule: the MCP tool name with `_`→`-`, dropping a leading `get_`.
 *
 * **REST and MCP return identical data except for visibility.** Every endpoint that
 * serves post rows is wrapped in `publicOnly(...)`, which pins it to posts the
 * origin marked public; the MCP tool is unwrapped and sees the whole archive. That
 * is deliberate and is the one place the two surfaces diverge — MCP is Markus
 * reading his own archive, REST is what other sites republish. See ADR 0026.
 *
 * A new endpoint that returns post rows must be wrapped too. The choice is meant to
 * be visible here rather than remembered inside each handler.
 *
 * `/scrobble-timeline` is the OTHER divergence, and it is a narrower one: it diverges in
 * the DEFAULTS applied to an omitted `bucket` and `top_n`, never in what it can see or
 * how it computes. Pass both explicitly and the two surfaces answer identically. ADR
 * 0026 is about what a surface may SEE; ADR 0059 is about what it assumes when a
 * parameter is left out. `/pages-timeline` follows the same convention for the same two
 * parameters (ADR 0062).
 */
export type RestEndpoint = {
  path: string
  name: string
  description: string
  schema: ZodObject<any>
  handler: (input: any) => Promise<unknown>
  numbers: string[]
  booleans: string[]
  arrays: string[]
}

export const endpoints: RestEndpoint[] = [
  {
    path: '/actor-posts',
    name: 'get_actor_posts',
    description: "Get posts from a specific ActivityPub actor, including the imported Twitter and TikTok archives. Defaults to newest-first; set sort_order=asc with limit=1 for the earliest post, and follow next_cursor for deep traversal. sort_by=views|likes|shares|replies orders by that engagement count, posts without it last in either direction, ties newest first. Every post carries `engagement` {views, likes, shares, replies} as stored with the post, not live: TikTok posts carry all four, the Twitter archives likes and shares, Mastodon posts likes and shares as of arrival; views and replies exist only on TikTok posts.",
    schema: getActorPostsSchema,
    handler: publicOnly(getActorPosts),
    numbers: ['limit'],
    booleans: [],
    arrays: ['object_types'],
  },
  {
    path: '/actor-reading-status',
    name: 'get_actor_reading_status',
    description: 'Get BookWyrm reading status for an actor by querying the live shelf (use_live: true, default) or local DB. BookWyrm shelf collections are bare Edition objects, so BOTH modes derive started_date/finished_date/rating from the actor\'s stored public statuses (day granularity; a "read" comment or a review marks the finish) — live mode merges those onto the authoritative shelf rows by Edition URL (title fallback) and adds shelved_date when present. Cover, pages and language are backfilled from the cached book_metadata for enriched books (the live shelf remains ground truth for cover art). Returns title, authors, cover, shelf, started_date, finished_date, rating, bookwyrm_book_url, pages, language, and shelved_date per book. `shelf` has four values, not three — `stopped-reading` is the BookWyrm shelf for books started and put down without finishing.',
    schema: getActorReadingStatusSchema,
    handler: getActorReadingStatus,
    numbers: ['limit'],
    booleans: ['use_live', 'include_hidden'],
    arrays: [],
  },
  {
    path: '/actor-media',
    name: 'get_actor_media',
    description: 'Get posts with image or video attachments from an actor',
    schema: getActorMediaSchema,
    handler: publicOnly(getActorMedia),
    numbers: ['limit'],
    booleans: [],
    arrays: [],
  },
  {
    path: '/search-actor-content',
    name: 'search_actor_content',
    description: 'Full-text search across all stored posts from an actor or all followed actors',
    schema: searchActorContentSchema,
    handler: publicOnly(searchActorContent),
    numbers: ['limit'],
    booleans: [],
    arrays: ['object_types'],
  },
  {
    path: '/follows',
    name: 'get_follows',
    description: 'List the actors this server is following, with follow status',
    schema: getFollowsSchema,
    handler: getFollows,
    numbers: [],
    booleans: [],
    arrays: [],
  },
  {
    path: '/activity-stats',
    name: 'get_activity_stats',
    description: 'Get aggregate statistics about stored posts — counts by type, with attachments, etc.',
    schema: getActivityStatsSchema,
    handler: getActivityStats,
    numbers: [],
    booleans: [],
    arrays: [],
  },
  {
    path: '/recent-activities',
    name: 'get_recent_activities',
    description: 'Get the most recently received ActivityPub activities as a feed',
    schema: getRecentActivitiesSchema,
    handler: getRecentActivities,
    numbers: ['limit'],
    booleans: [],
    arrays: ['types'],
  },
  {
    path: '/reading-events',
    name: 'get_reading_events',
    description: 'Get BookWyrm reading events for an actor, derived from stored note posts with a normalized event_type field: started_reading, finished_reading, stopped_reading, review, rating, comment, quotation, note, shelved. Events carry derived signal dates (started_date/finished_date), the book\'s overall window (book_started_date/book_finished_date) with each end\'s source (book_started_source/book_finished_source: bookwyrm | storygraph), book_reads (one window per read, so rereads stay separate), inline rating, review_title, quote (for quotations), and progress/progress_mode when present. Defaults to newest-first; set sort_order=asc with limit=1 for the earliest event, and follow next_cursor for deep traversal.',
    schema: getReadingEventsSchema,
    handler: getReadingEvents,
    numbers: ['limit'],
    booleans: [],
    arrays: [],
  },
  {
    path: '/reading-stats',
    name: 'get_reading_stats',
    description: "Aggregate reading statistics for an actor's BookWyrm books: total/average/median page counts, reading span, ratings distribution, a per-format breakdown, and a top-N breakdown by year, month, format, author, rating, series, or subject (subject is multi-valued: a book counts once per subject). Defaults to the read shelf and group_by=year; filter by year/from/to (on finish date), format, author, or rating. Page averages report coverage (pages_coverage), and avg_pages_prose excludes comics and audiobooks.",
    schema: getReadingStatsSchema,
    handler: getReadingStats,
    numbers: ['limit', 'year', 'rating'],
    booleans: ['include_hidden'],
    arrays: [],
  },
  {
    path: '/reading-pace',
    name: 'get_reading_pace',
    description: "Reading pace and session analytics over derived start→finish reading cycles (day granularity, from public statuses): per finished cycle days_to_finish and pages_per_day, reread detection, overlap periods where 2+ books were open at once, and summary aggregates (avg/median days to finish, avg pages/day, fastest/slowest, max concurrent books, start_coverage). Filter by year/from/to on the cycle's finish date; sort=finished (default) | fastest | slowest.",
    schema: getReadingPaceSchema,
    handler: getReadingPace,
    numbers: ['limit', 'year'],
    booleans: ['include_hidden'],
    arrays: [],
  },
  {
    path: '/scrobbles',
    name: 'get_scrobbles',
    description: 'Query the locally-stored Last.fm scrobble history. Filter by artist, album, or track (case-insensitive partial match) and/or a played-at time window (from/to/since, ISO datetimes). Returns scrobbles newest-first by default; pass sort_order=asc with limit=1 to get the earliest match, and paginate deeply via the next_cursor token.',
    schema: getScrobblesSchema,
    handler: getScrobbles,
    numbers: ['limit', 'page'],
    booleans: [],
    arrays: [],
  },
  {
    path: '/scrobble-stats',
    name: 'get_scrobble_stats',
    description: 'Aggregate metrics over the stored Last.fm scrobbles: total play count, listening span (first/last played), and top artists, albums, or tracks by play count. Accepts the same artist/album/track filters as /scrobbles, so first_played_at/last_played_at/total_scrobbles can be scoped to one artist. Optionally bounded by a from/to time window.',
    schema: getScrobbleStatsSchema,
    handler: getScrobbleStats,
    numbers: ['limit'],
    booleans: [],
    arrays: [],
  },
  {
    path: '/vinyl-plays',
    name: 'get_vinyl_plays',
    description: "Plays of a record on the turntable, newest first (ADR 0079): artist, album (Last.fm spellings), started_at, ended_at, source ('scrobble_match', 'nfc', 'manual', or 'chat'/'phone' for a side started with start_vinyl_side), side, tekaren_record_copy_id, note, not_owned (the record's title and cover when Markus played it without owning it, else null; ADR 0095), finale_url and scrobble_count (the album's scrobbles in the play's window, plus attached ones, minus excluded ones, a double scrobble counted once; ADR 0082). include_scrobbles=true adds each play's scrobbles (track, artist, album tag, played_at, attached, missing). Filter by artist/album (partial), from/to on started_at, or source. Read only; plays are written through the MCP tool log_vinyl_play or POST /vinyl/plays.",
    schema: getVinylPlaysSchema,
    handler: getVinylPlays,
    numbers: ['limit'],
    booleans: ['include_scrobbles'],
    arrays: [],
  },
  {
    path: '/vinyl-shelf',
    name: 'get_vinyl_shelf',
    description: "The records Markus owns in Tekaren, each with its turntable plays (ADR 0084): record_copy_id, title, artist, album_title, year, cover_url (public Cover Art Archive front), format, status, signed, track_count, tracklist_source, plays, plays_matched_by_name, first_played_at, last_played_at; totals; unmatched_plays (logged plays matching no owned record); tekaren_error (why the shelf could not be read, then records is empty). include_tracks=true adds tracklists. Nothing private from Tekaren: no price, notes, provenance or loans.",
    schema: getVinylShelfSchema,
    handler: (input: any) => getVinylShelf(input),
    numbers: [],
    booleans: ['include_tracks'],
    arrays: [],
  },
  {
    path: '/scrobble-timeline',
    name: 'get_scrobble_timeline',
    description: 'A per-bucket scrobble series: play counts by local calendar day, week or month, broken down by artist, album or track, with per-entity metadata hoisted out of the buckets. REST defaults to bucket=day and top_n=0 (the full series, every entity) — the MCP tool defaults to month and 12 so a bare call fits a chat context; see ADR 0059. Buckets are cut in `timezone` (IANA, default Europe/Oslo), NOT on the UTC date: `played_at` is stored UTC, so evening listening after 22:00 local in summer would otherwise be filed a day late. An unknown zone is a 400. `from`/`to` are local calendar dates, inclusive, and are clamped to the archive\'s own bounds and to today. Each bucket carries `plays` (its TRUE total, unaffected by top_n and min_plays), a precomputed `top` (tie-broken by range-wide plays then alphabetically, so it is stable between calls), and `entities`; overflow past top_n is summed into one row whose key the envelope reports as `other_key`. Entities below min_plays are dropped rather than folded, which is when `entities` sums to less than `plays`. artist/album/track are the same substring filters as /scrobbles.',
    schema: getScrobbleTimelineRestSchema,
    handler: getScrobbleTimeline,
    numbers: ['top_n', 'min_plays'],
    booleans: ['include_empty_buckets'],
    arrays: [],
  },
  {
    path: '/pages-timeline',
    name: 'get_pages_timeline',
    description: "Pages read per local calendar day, week (Monday-start) or month from the StoryGraph reading journal (via sidetal), broken down by book. REST defaults to bucket=day and top_n=0 (the full daily series, every book); the MCP tool defaults to week and 5 — the only difference between the surfaces (the ADR 0059 convention; see ADR 0062). A day's pages are the SUM of StoryGraph's own per-update pages_read deltas; dates are already local days, so there is no timezone parameter and none is applied. Deleted, undated and pages-less entries (started markers, percent-only updates) count for nothing here; /journal-entries serves them. Each bucket carries pages (true total), entries, active_days, active_books, a precomputed top book and the per-book breakdown folded to top_n under other_key. Book metadata is hoisted into books. from/to are inclusive local days clamped to the data and to today; book matches the exact book_id or a title substring.",
    schema: getPagesTimelineRestSchema,
    handler: getPagesTimeline,
    numbers: ['top_n'],
    booleans: ['include_empty_buckets'],
    arrays: [],
  },
  {
    path: '/journal-entries',
    name: 'get_journal_entries',
    description: "The raw StoryGraph reading-journal entries (via sidetal), newest day first, undated last: id, book_id, book_title, date (local day, null when undated), kind (progress|started|finished|percent|dnf), pages_read (per-update delta), pages_total, book_pages, percent, updated_at, deleted_at, first_seen_at, last_seen_at. Filter by from/to (inclusive local days), book (exact book_id or title substring) and kind; deleted entries only with include_deleted=true. Carries total and next_cursor.",
    schema: getJournalEntriesSchema,
    handler: getJournalEntries,
    numbers: ['limit'],
    booleans: ['include_deleted'],
    arrays: [],
  },
  {
    path: '/youtube-watches',
    name: 'get_youtube_watches',
    description: "Markus' YouTube watch history: ~96,500 watch events across two Google accounts, 2010-2026, from a Google Takeout-shaped export. Distinct from /watched, which serves the NeoDB catalogue of things he MARKED — this is the raw record of what he opened. One row per watch, so a rewatched video appears once per watch. Filter by account, channel (partial), title (partial), video_id (exact), from/to, year, shorts (include|exclude|only) and include_unresolved. Newest-first by default; paginate deeply via next_cursor. Caveats that change the answer: duration_seconds is the VIDEO'S LENGTH, not how much was watched — no watch duration exists in this data; Shorts dominate and are detected only by the duration < 180s heuristic, so is_short is null when the duration is unknown; 11.4% of rows are unresolved with no title and no channel, which the channel and title filters therefore cannot match; and the two accounts overlap in time rather than succeeding one another. Times are Europe/Oslo local wall clock at minute resolution — watched_at_local is the source's own value and from/to/year are read as local.",
    schema: getYoutubeWatchesSchema,
    handler: getYoutubeWatches,
    numbers: ['limit', 'page', 'year'],
    booleans: ['include_unresolved'],
    arrays: [],
  },
  {
    path: '/youtube-stats',
    name: 'get_youtube_stats',
    description: "Aggregate metrics over the YouTube watch history: total watches, distinct videos and channels, first/last watch, and a breakdown by channel, year, month, day, weekday, hour_of_day, account or video. Accepts the same filters as /youtube-watches, so totals and first/last reflect only matching rows. Every response carries its own caveats and they are not optional garnish: watch_time_estimates returns THREE upper bounds (raw, capped at 20 min, Shorts-excluded) because this data contains NO watch duration at all, with duration_coverage_pct saying what share of rows even had a length; shorts_split keeps unknown_duration as its own bucket rather than folding it into either side; unresolved_watches and watches_without_channel report how much of the result has no title or channel; and with group_by=channel, excluded_from_ranking states how many watches the ranking could not include. distinct_channels counts channel IDS, with distinct_channel_names beside it, since a renamed channel has one id and two names. year/month/day/weekday/hour_of_day come back in calendar order on Europe/Oslo local time; group_count shows whether `limit` truncated the breakdown. `day` spans ~2,500 buckets archive-wide against a limit of 500, so scope it with year or from/to; `weekday` is ISO numbering, 1=Monday through 7=Sunday. Every `top` bucket carries distinct_videos, first_watch and last_watch beside its counts, so a per-channel lifecycle is one call rather than one call per channel.",
    schema: getYoutubeStatsSchema,
    handler: getYoutubeStats,
    numbers: ['limit', 'year'],
    booleans: ['include_unresolved'],
    arrays: [],
  },
  {
    path: '/convergence',
    name: 'get_convergence',
    description: 'Where the cumulative scrobble count stands against the cumulative train kilometres, and every time they have met or swapped places. Two monotonic counters over the same archive: one ticks up a play at a time, the other arrives in lumps of up to 1,176 km. Returns both totals, the signed gap (km minus scrobbles), who leads, the per-day rates over a trailing window, a projected next meeting, and the recorded crossings newest first — each with what caused it (a scrobble, with artist/track/album, or a named trip leg), whether it was found retrospectively, and how long an equality held. Kilometres are whole per leg as viaduct stores them, and a leg counts from the moment it departed rather than from a Completed status.',
    schema: getConvergenceSchema,
    handler: getConvergence,
    // Both are z.number(), so they MUST be listed here — coerceQuery only converts the
    // keys it is told about, and an omitted one 400s every GET that carries it.
    numbers: ['limit', 'pace_days'],
    booleans: [],
    arrays: [],
  },
  {
    path: '/scrobble-races',
    name: 'list_scrobble_races',
    description: 'Every configured scrobble race with its current standings: id, title, archived, ntfy topic, both sides (artist, album or track) with exact play counts, the gap and the result if it has one. Pick a race_id here, then ask /scrobble-race about it.',
    schema: listScrobbleRacesSchema,
    handler: listScrobbleRaces,
    numbers: [],
    booleans: ['include_archived'],
    arrays: [],
  },
  {
    path: '/scrobble-race',
    name: 'get_scrobble_race',
    description: 'Head-to-head standings for one scrobble race: exact all-time play counts for both sides, the gap, plays needed to level and to overtake, plays/day over a trailing window, and a projected crossover date. A side is an artist, an album or a track. Pass race_id for a configured race, or leader/challenger to race two artists ad hoc. Entity (object) sides need POST — a GET query string cannot carry them. Names are matched EXACTLY here, unlike /scrobble-stats.',
    schema: getScrobbleRaceSchema,
    handler: getScrobbleRace,
    numbers: ['pace_days'],
    booleans: [],
    arrays: [],
  },
  {
    path: '/post-breakouts',
    name: 'get_post_breakouts',
    description: "The state of the post-breakout notifier: for each watched account, where its own engagement bar sits (median / p90 / p99 over a rolling window, plus the all-time record), the thresholds a post must reach, which posts are armed to fire right now, and which have already been announced. A post's score is favourites*1 + reblogs*3 + replies*2 (configurable) and is always its PEAK across the whole snapshot history, never the latest reading. Computed live from the archive rather than from the notifier's state, so it answers correctly even when notifications are unconfigured. NOTE: this endpoint is public-only, so the percentiles and lists here are computed over public posts alone and can differ from the MCP tool's, which sees the whole archive.",
    schema: getPostBreakoutsSchema,
    // Carries post text and URLs, so it is bound to the public-only scope like every
    // other REST endpoint that serves post rows. See ADR 0026.
    handler: publicOnly(getPostBreakouts),
    numbers: ['days', 'limit'],
    booleans: [],
    arrays: [],
  },
  {
    path: '/now-playing',
    name: 'get_now_playing',
    description: "Get the Last.fm user's currently-playing track as a live read (not a stored scrobble). Returns { nowPlaying: true, track, artist, album, image, url } when something is playing, { nowPlaying: false } when Last.fm answered and nothing is, and { nowPlaying: null, error } when the upstream read failed or Last.fm is not configured — an outage is never reported as silence. Note this stays false mid-song for a scrobbler that never sends track.updateNowPlaying, which is the common case here.",
    schema: getNowPlayingSchema,
    handler: getNowPlaying,
    numbers: [],
    booleans: [],
    arrays: [],
  },
  {
    path: '/train-trips',
    name: 'get_train_trips',
    description: 'Query the locally-stored train travel history (imported from viaduct.world CSV exports). Filter by station (origin or destination), journey, operator, mode, status, tag, year, or a departure time window. Newest-first by default; pass sort_order=asc with limit=1 for the earliest match, and paginate deeply via next_cursor. Each trip carries the IANA time zone of both ends (fromTz/toTz) and the geocoded station coordinates (fromLat/fromLon/toLat/toLon, null where a station is not geocoded yet).',
    schema: getTrainTripsSchema,
    handler: getTrainTrips,
    numbers: ['limit', 'page', 'year'],
    booleans: [],
    arrays: [],
  },
  {
    path: '/train-stats',
    name: 'get_train_stats',
    description: 'Aggregate metrics over the stored train trips: total count, total km, total time aboard, distinct stations/operators/journeys, travel span, a top-N breakdown (by journey, operator, mode, or year), and the next upcoming planned trip. Accepts journey/operator/mode/status/tag filters and a year scope.',
    schema: getTrainStatsSchema,
    handler: getTrainStats,
    numbers: ['limit', 'year'],
    booleans: [],
    arrays: [],
  },
  {
    path: '/trip-posts',
    name: 'get_trip_posts',
    description: 'The posts made on a given train trip, and the trip a given post was made on — a derived join between the viaduct.world trips and the archived posts, matched on time. Each row carries the post plus its trip\'s stations, operator, rolling stock, distance and delay, and how the post relates to the trip: boarding (the 30 min before departure), aboard, or alighting (the 30 min after arrival). Filter by journey, station, operator, relation, hashtag (e.g. tag=togselfie), year or time window; with_media_only=true narrows to posts carrying an image or video.',
    schema: getTripPostsSchema,
    handler: publicOnly(getTripPosts),
    numbers: ['limit', 'page', 'year'],
    booleans: ['with_media_only'],
    arrays: [],
  },
  {
    path: '/trip-weather',
    name: 'get_trip_weather',
    description: "The weather Markus travelled through: each train trip joined to the conditions at its origin on the departure date and its destination on the arrival date, from Open-Meteo's ERA5 archive. Filter by journey, station, operator, year, time window, condition (Nynorsk: snø/regn/klårvêr…), or a temperature range; with_weather_only drops trips with nothing on record. Every response states coverage.",
    schema: getTripWeatherSchema,
    handler: getTripWeather,
    numbers: ['limit', 'page', 'year', 'min_temp', 'max_temp'],
    booleans: ['with_weather_only'],
    arrays: [],
  },
  {
    path: '/trip-tracks',
    name: 'get_trip_tracks',
    description: "The line each train trip drew on the map, from viaduct.world's GPX export, as a GeoJSON FeatureCollection: one MultiLineString Feature per leg, [lon, lat], segments not in travel order. Properties carry the joined CSV trip where one has the same stations and local departure time. Look up by trip_id or viaduct_trip_id, or filter by journey, station, year or matched; with_geometry=false omits the coordinates. near_lat/near_lon/near_km (default 5 km) keeps only legs whose route passes that point, with closest_km saying how close. Every response states coverage.",
    schema: getTripTracksSchema,
    handler: getTripTracks,
    numbers: ['limit', 'page', 'year', 'near_lat', 'near_lon', 'near_km'],
    booleans: ['matched', 'with_geometry'],
    arrays: [],
  },
  {
    path: '/station-discrepancies',
    name: 'get_station_discrepancies',
    description: "Where viaduct.world and the geocoder disagree about a station: each station compared with viaduct's own waypoint of the same name. Lists stations at least min_km apart (default 5), with both positions; stations not geocoded that viaduct can place; and stations with no waypoint. Read-only.",
    schema: getStationDiscrepanciesSchema,
    handler: getStationDiscrepancies,
    numbers: ['min_km'],
    booleans: ['include_manual'],
    arrays: [],
  },
  {
    path: '/viaduct-waypoints',
    name: 'get_viaduct_waypoints',
    description: "viaduct.world's own station positions from the GPX import: every waypoint as name, latitude and longitude, sorted by name; two rows for one name is normal. Filter by name (partial match). States when the newest row was imported.",
    schema: getViaductWaypointsSchema,
    handler: getViaductWaypoints,
    numbers: [],
    booleans: [],
    arrays: [],
  },
  {
    path: '/railway-lines',
    name: 'list_railway_lines',
    description: 'Every named railway line and fixed link the archive knows about: canonical name, aliases, countries, registry length, and whether Markus has travelled it — with trip count, on-line kilometres, crossing count and first/last traversal for the ones he has. Filter by kind (line/crossing), country code, travelled true/false, or a free-text name search. The registry is curated by hand rather than derived from OpenStreetMap.',
    schema: listRailwayLinesSchema,
    handler: listRailwayLines,
    numbers: ['limit'],
    booleans: ['travelled'],
    arrays: [],
  },
  {
    path: '/line-stats',
    name: 'get_line_stats',
    description: 'Aggregates for one named railway line or crossing: trips, on-line kilometres, time aboard, first and last traversal, and a breakdown by year, operator or journey. For a bridge or tunnel it returns a crossing count — each traversal counted once, in either direction. Names resolve through aliases, case and diacritics, and an unknown name comes back with the closest matches. Trips that have not departed are excluded from the totals and listed separately under "upcoming". Every response states coverage and names any pinned routing behind the numbers.',
    schema: getLineStatsSchema,
    handler: getLineStats,
    numbers: ['limit', 'year'],
    booleans: ['include_planned'],
    arrays: [],
  },
  {
    path: '/line-trips',
    name: 'get_line_trips',
    description: "The individual legs that touched a named line or crossing, each with its prorated on-line distance and duration, its share of the whole trip, and how the routing was decided — so the totals from /line-stats can be audited leg by leg. Rows carry the unscaled registry kilometres and the scale factor applied to reach the trip's recorded distance, plus the reason for any pinned routing.",
    schema: getLineTripsSchema,
    handler: getLineTrips,
    numbers: ['limit', 'page', 'year'],
    booleans: ['include_planned'],
    arrays: [],
  },
  {
    path: '/garden-pages',
    name: 'get_garden_pages',
    description: 'Get pages from the markus.plus "Tankehav" digital garden (an Obsidian Publish site): title, url, section, excerpt, image and an optional date per page, plus a section roll-up. Filter by section; dated pages sort by date, undated pages sort after alphabetically. Set include_content=true to also receive each page\'s full markdown text (content, frontmatter stripped; null when not yet synced — content_missing reports coverage). For a single page\'s full text (including the home page, path "/", which this list omits) use /garden-page.',
    schema: getGardenPagesSchema,
    handler: getGardenPages,
    numbers: ['limit'],
    booleans: ['include_content'],
    arrays: [],
  },
  {
    path: '/garden-page',
    name: 'get_garden_page',
    description: 'Get one markus.plus "Tankehav" garden page with its full markdown text, resolved by path (the permalink, e.g. "/reisar/interrail/2025"; "/" is the home page) or url. Returns title, url, path, section, description, image, date, tags, plus content (the complete note body as markdown, frontmatter stripped) and content_fetched_at. Content is served from a local cache synced every 6h from Obsidian Publish; a missing page is fetched live once. content is null with content_error set if the source is currently unreachable.',
    schema: getGardenPageSchema,
    handler: getGardenPage,
    numbers: [],
    booleans: [],
    arrays: [],
  },
  {
    path: '/book-details',
    name: 'get_book_details',
    description: "Get full enriched metadata for one BookWyrm book from the local cache, resolved by book_url (the Edition AP id), isbn (13 or 10), or a partial title. Returns title, subtitle, author, series, pages, physical_format, isbn13/isbn10, pub_year, language, original_language, publisher, cover_url, description, and subjects — each matched to the edition's resolved ISBN, with isbn_source/page_source/source_map provenance.",
    schema: getBookDetailsSchema,
    handler: getBookDetails,
    numbers: [],
    booleans: ['include_hidden'],
    arrays: [],
  },
  {
    path: '/books',
    name: 'get_books',
    description: "Browse all cached BookWyrm book metadata as a paginated catalogue. Returns compact rows (book_url, title, subtitle, author, series, pages, physical_format, isbn13/isbn10, pub_year, language, publisher, cover_url, subjects, shelf, shelves, fetched_at) — call get_book_details for the full record (description, provenance) of one book. Filter by title (partial match), author (partial match), format, language, series (partial match), subject (partial match against any subject/genre), or `shelf`. NOTE ON `shelf`: this endpoint is a per-edition BIBLIOGRAPHIC cache, not a shelf — unfiltered it returns every book ever enriched, including ones still being read and ones started and put down. Pass shelf=read for finished books only; the other values are reading, to-read, stopped-reading, and `unknown` for cached editions with no live shelf membership. A shelf filter errors rather than returning an empty page when shelf membership has not been synced yet, because an empty page is indistinguishable from 'nothing is on that shelf'. Most-recently-enriched first by default (sort_order='asc' for oldest first). Each response carries `total` (matching books across all pages) and a `next_cursor` token; pass it back as `cursor` for deep traversal, or use the legacy offset `page`.",
    schema: getBooksSchema,
    handler: getBooks,
    numbers: ['limit', 'page'],
    booleans: ['include_hidden'],
    arrays: [],
  },
  {
    path: '/watched',
    name: 'get_watched',
    description: "Browse the cached NeoDB catalogue (ALL categories) as a paginated table — every item behind this server's stored NeoDB marks, enriched from the linked catalog item. Filter by `category`: tv, movie, book, music, game, podcast, performance. ONE ROW PER WORK: a title marked on more than one NeoDB instance (e.g. minreol.dk and neodb.social) is merged on a shared TMDB link or IMDb id (a TV season only ever on its own season's TMDB link), with marks, dates, comments and status combined across instances and every instance URL in item_urls. Common fields on every row (item_url, category, item_type, title/display_title/orig_title, year, cover_url, description, genre, language, area, rating, external_resources, fetched_at); film/TV columns (season_number, episode_count, imdb/imdb_url, tmdb_url, director, actors); and a per-category `details` object (book author/isbn/pages/publisher + bookwyrm_book_url; music artist/release_date/track_count/barcode; game developer/publisher/platform; podcast host/feed_url; performance playwright/director/troupe/venue/opening_date). Every row also carries mark_comments (the note(s) the mark(s) carried, verbatim and unparsed, newest first), the mark's shelf state (status: wishlist | progress | complete | dropped, from the NEWEST live mark, plus status_raw verbatim and statuses newest-first), and the shelf date: watched_at (when it was actually watched/read/played/listened to — NOT the post timestamp; the newest date when an item was marked more than once) plus watched_dates (every distinct date, newest first). Filter by title/category/item_type/genre/mark_comment (partial) or exact imdb id; narrow by shelf state with `status` (positive — REQUIRES a tracked mark, so items enriched before the mark store existed are excluded) or `exclude_status` (negative — drops only what is positively known, keeping untracked items; exclude_status=dropped,progress is the honest way to ask for only-what-I-actually-finished); narrow to a period with watched_from/watched_to (YYYY-MM-DD, UTC, both ends inclusive) or watched_year=2016 sugar; watched_date_unknown=true lists titles seen with the date explicitly unknown (dated 2000-01-01 on minreol; their watched_at is null and they belong to no watch year), =false drops them; include_unenriched=true also returns pending/failed rows. sort_by=watched_at orders by the shelf date (sort_order=asc for oldest first) — the default sort_by=fetched_at is enrichment time, which for a backfilled import is just the order the import ran in. Carries `total` and `next_cursor` (or legacy offset `page`). Use /catalogue-details for one item's full record + provenance.",
    schema: getWatchedSchema,
    handler: getWatched,
    numbers: ['limit', 'page', 'watched_year'],
    booleans: ['include_unenriched', 'include_hidden', 'watched_date_unknown'],
    arrays: ['exclude_status'],
  },
  {
    path: '/catalogue-details',
    name: 'get_catalogue_details',
    description: "Get one NeoDB catalogue item's full cached record, resolved by item_url (exact) or a partial title (pass category to disambiguate). Returns the common fields, mark_comments (the note(s) the mark(s) carried, verbatim), watched_at/watched_dates (the shelf date(s) — when it was watched/read/played, not when the mark was posted) and watched_date_unknown (true when it was marked as seen with the date explicitly unknown, so watched_at is null on purpose), film/TV columns, and the category-specific `details` object, plus bookwyrm_book_url (book↔BookWyrm dedup link), source_map (per-field 'neodb'|'bookwyrm' provenance), and enrichment status (fetched_at, fetch_error, fetch_attempts, last_attempt_at). The catalogue sibling of /book-details.",
    schema: getCatalogueDetailsSchema,
    handler: getCatalogueDetails,
    numbers: [],
    booleans: ['include_hidden'],
    arrays: [],
  },
  {
    path: '/gigs',
    name: 'get_gigs',
    description: "Browse the concert log as a paginated table — every gig behind this server's stored Gigowl (gigowl.social) attendances, enriched from the linked concert record. Each row: concert_url, title, gig_date, start_at, doors_time, concert_status, tour_name, festival_name, notes, a venue object (url/name/city/country), lineup (artistUrl, name, role — headliner/opener/guest — position), artist_names, rsvp_status + status_source, reviews (write-ups, verbatim, newest first), photos with alt text, song_count, logged_at, fetched_at. TWO DATES, NEVER INTERCHANGEABLE: gig_date is the night of the gig (the default sort, newest first); logged_at is when the attendance was posted, which for an imported archive says nothing about when anything happened. status_source tells you whether the RSVP state was published as data by the origin ('tag'/'property') or read off the generated opening sentence ('template'). Filter by artist/venue/city/country/festival/tour/song/q (partial), status, concert_status, from/to or year (all on the night of the gig), has_review, has_setlist; include_unenriched=true also returns pending/failed rows. Carries `total` and `next_cursor` (or legacy offset `page`). Use /gig-details for one gig's full record including its setlist.",
    schema: getGigsSchema,
    handler: getGigs,
    numbers: ['limit', 'page', 'year'],
    booleans: ['has_review', 'has_setlist', 'include_unenriched', 'include_hidden'],
    arrays: [],
  },
  {
    path: '/gig-details',
    name: 'get_gig_details',
    description: "Get one gig's full record, resolved by concert_url (exact) or a partial title. Returns everything /gigs returns plus the complete setlists array (per artist; each entry with position, setNumber, isEncore, songTitle, isCover, coverOfArtist, note), the venue's own catalogue record when fetched (aka, coordinates, capacity, timezone, wikidata_qid, is_placeholder), the `details` object, source_map (per-field 'samklang-ap'|'samklang-jsonld' provenance), and enrichment status. The gig sibling of /catalogue-details.",
    schema: getGigDetailsSchema,
    handler: getGigDetails,
    numbers: [],
    booleans: ['include_hidden'],
    arrays: [],
  },
  {
    path: '/gig-stats',
    name: 'get_gig_stats',
    description: "Aggregate the concert log: totals (gigs, distinct artists/venues/cities/countries, first and last gig, gigs with a setlist or a write-up, songs on record) plus breakdowns by_status, by_year, top_artists, top_venues, top_cities and top_songs. Bound with from/to or year, narrow with status, size the breakdowns with `top` (default 10). top_songs and songs_played count only what a setlist records — \"songs I have a record of\", not \"songs I heard\". The gig sibling of /reading-stats.",
    schema: getGigStatsSchema,
    handler: getGigStats,
    numbers: ['top', 'year'],
    booleans: ['include_hidden'],
    arrays: [],
  },
  {
    path: '/theatre',
    name: 'get_theatre',
    description: "Markus' theatre log: every NeoDB (minreol) mark on a play (Performance) or on one staging of it (PerformanceProduction), one row per VISIT, newest night first. Each visit: mark_id, item_url, item_type, title, orig_title, seen_at (the NIGHT, the shelf date), seen_date_unknown, status, comment (his own words, verbatim), troupe, venue, playwright, orig_creator (whose work it adapts), director, actor, cast ([{name, role}] where the part is known), composer, choreographer, performer, opening_date, closing_date, official_site, play_url (a production's play), year, language, description, cover_url, mark_url, marked_by, marked_at (when the mark was posted, not the night) and enriched. Wishlist marks are left out unless status='wishlist' is asked for: wanting to see a play is not a visit. seen_date_unknown:true means he saw it and does not know when (dated 2000-01-01 on minreol), so seen_at is null and the visit belongs to no year; never read it as unseen. Filter by title, troupe, venue, person (anyone credited, including the troupe), q (title, description and his comment), status, item_type, a from/to window or year (on the night), seen_date_unknown, has_comment. TROUPE comes from NeoDB's credits, and VENUE only when NeoDB records one; a touring production often has none, so a venue filter narrows to what is known. Carries total and next_cursor. For one play in full, with every visit and its productions, use /theatre-details; for aggregates /theatre-stats. The theatre sibling of /gigs.",
    schema: getTheatreSchema,
    handler: getTheatre,
    numbers: ['limit', 'page', 'year'],
    booleans: ['seen_date_unknown', 'has_comment', 'include_hidden'],
    arrays: [],
  },
  {
    path: '/theatre-details',
    name: 'get_theatre_details',
    description: "One play or production in full, resolved by item_url (exact) or a partial title (the most recently seen match wins; wishlist marks resolve too). Returns the newest visit's fields (as /theatre), every visit to it (visits, visit_count excluding wishlist), and the link between a play and its stagings: play (for a PerformanceProduction, the play it stages) and productions (for a Performance, the stagings of it he has marked). Plus external_resources, source_map and enrichment status. Returns an error field rather than throwing when nothing matches. The theatre sibling of /gig-details.",
    schema: getTheatreDetailsSchema,
    handler: getTheatreDetails,
    numbers: [],
    booleans: ['include_hidden'],
    arrays: [],
  },
  {
    path: '/theatre-stats',
    name: 'get_theatre_stats',
    description: "Aggregate the theatre log: totals (visits, distinct plays, how many were marked against a specific production, visits with a comment, date_unknown for visits seen on an unknown date, undated, first_seen, last_seen) plus by_year (by the night, UTC), by_status, top_troupes, top_venues, top_playwrights, top_original_creators, top_directors and top_actors (actors and performers). Wishlist marks are left out unless status='wishlist'. Bound with from/to or year; size the breakdowns with top (default 10). Names are keyed on the name, so two people sharing a name count once. A visit with an unknown date is in every total and in no year. The theatre sibling of /gig-stats.",
    schema: getTheatreStatsSchema,
    handler: getTheatreStats,
    numbers: ['top', 'year'],
    booleans: ['include_hidden'],
    arrays: [],
  },
  {
    path: '/hashtag-stats',
    name: 'get_hashtag_stats',
    description: "Aggregate hashtag usage across stored posts to surface which hashtags an actor uses and how. Scoped by default to your own posts (the configured OWNER_ACTOR) when no actor_handle is given; pass actor_handle to inspect another actor, or a tag to restrict the snapshot to posts carrying that hashtag. Optionally bounded by a from/to/since time window. Returns totals (total_hashtag_uses, distinct_hashtags), a posts-with-hashtags ratio (posts_total, posts_with_hashtags, posts_with_hashtags_pct, avg_hashtags_per_post), top_hashtags with per-tag first_used/last_used, and top_cooccurring_pairs (hashtags frequently used together). Use /hashtag-trends for usage over time.",
    schema: getHashtagStatsSchema,
    handler: getHashtagStats,
    numbers: ['limit'],
    booleans: [],
    arrays: [],
  },
  {
    path: '/hashtag-trends',
    name: 'get_hashtag_trends',
    description: "Track hashtag usage over time as a time series. Scoped by default to your own posts (the configured OWNER_ACTOR) when no actor_handle is given. Bucket by group_by=week|month|year (default month) over an optional from/to/since window. Without a tag, each series point reports total hashtag uses and distinct_hashtags for that period; pass a specific tag to chart just that hashtag's count per period. Series runs oldest → newest.",
    schema: getHashtagTrendsSchema,
    handler: getHashtagTrends,
    numbers: ['limit'],
    booleans: [],
    arrays: [],
  },
  {
    path: '/engagement',
    name: 'get_engagement',
    description: "Fetch CURRENT favourite/boost/reply counts for one or more public statuses, read live from each status's origin instance (Mastodon REST first, ActivityPub totals as fallback). Accepts permalinks, AP object ids, or bare numeric ids (OWNER_INSTANCE). NOTE: unless snapshot=false, every call — including GET — writes a snapshot row per status; skip_unchanged=true suppresses writes identical to the latest snapshot. Failures are per-item, never the whole batch.",
    schema: getEngagementSchema,
    handler: getEngagement,
    numbers: [],
    booleans: ['snapshot', 'skip_unchanged'],
    arrays: ['statuses'],
  },
  {
    path: '/engagement-trends',
    name: 'get_engagement_trends',
    description: "Read a status's stored engagement history as a time series (needs at least one prior get_engagement sample). Buckets by group_by=hour|day|week|month (default day) over an optional from/to/since window; each bucket carries the latest observed counts plus the delta vs the previous bucket (negative deltas are real: un-favourites happen). metric narrows to {value, delta} points. Series runs oldest → newest.",
    schema: getEngagementTrendsSchema,
    handler: getEngagementTrends,
    numbers: ['limit'],
    booleans: [],
    arrays: [],
  },
  // LinkedIn. `publicOnly` here means LinkedIn's own visibility field, not the
  // ActivityPub addressing `scopeCondition` reads — same rule as ADR 0026, applied
  // to the vocabulary this source actually uses. A post whose visibility could not
  // be read is withheld rather than assumed public, so metric rows that arrived
  // before the poller ingested the post stay off this surface until it has.
  {
    path: '/linkedin-posts',
    name: 'get_linkedin_posts',
    description: "Markus' LinkedIn posts with their latest performance numbers attached. Post text comes from LinkedIn's DMA snapshot API, impressions/engagements from a monthly .xlsx export, joined on the post id. latest_metrics is the most recent export's figures, not a lifetime total. Filter with from/to on publish date (calendar days, Europe/Oslo), visibility, and has_metrics. Offset paging via page/limit. REST serves publicly-visible posts only.",
    schema: getLinkedinPostsSchema,
    handler: publicOnly(getLinkedinPosts),
    numbers: ['limit', 'page'],
    booleans: ['has_metrics'],
    arrays: [],
  },
  {
    path: '/linkedin-post',
    name: 'get_linkedin_post',
    description: "One LinkedIn post with its full metric history. Accepts either URL form (the /feed/update/urn:li:activity: permalink or the /posts/…-ugcPost-<id>-<hash> share link) or the bare numeric post_key. metrics_history is one row per monthly export, oldest first — a reach-decay series, since the export's impressions are a windowed accumulation rather than a running total. REST serves publicly-visible posts only.",
    schema: getLinkedinPostSchema,
    handler: publicOnly(getLinkedinPost),
    numbers: [],
    booleans: [],
    arrays: [],
  },
  {
    path: '/linkedin-stats',
    name: 'get_linkedin_stats',
    description: "Aggregate LinkedIn performance, including the median engagement rate per weekday (Europe/Oslo, over each post's latest observation). Every by_weekday bucket carries `n` so thin buckets are visible. totals carry p25/p75 for impressions and rate. source_health reports whether the DMA token is still working, with last_note carrying the last attempt's verdict and evidence; join_health reports whether the content and performance halves are actually meeting. REST aggregates publicly-visible posts only, so its figures can differ from MCP's.",
    schema: getLinkedinStatsSchema,
    handler: publicOnly(getLinkedinStats),
    numbers: [],
    booleans: [],
    arrays: [],
  },
  {
    path: '/thread-leaderboard',
    name: 'get_thread_leaderboard',
    description: "Markus' own toots ranked by the size of the conversation they started, from walked thread trees rather than `replies_count` (which counts direct children only). Sort by external_node_count (default), max_depth or external_participant_count; every external_* figure excludes his own replies, so a thread of only his own replies scores zero and is not listed. `text` is the root toot's own text — no reply text is returned, because none is stored. REST serves publicly-visible roots only.",
    schema: getThreadLeaderboardSchema,
    handler: publicOnly(getThreadLeaderboard),
    numbers: ['limit', 'days'],
    booleans: [],
    arrays: [],
  },
  {
    path: '/thread-tree',
    name: 'get_thread_tree',
    description: "One thread's stored shape as nodes and edges, ready for a visualisation. Takes the root toot's AP id, permalink or bare numeric id. Each node carries its id, permalink, @user@host handle, depth and whether it is Markus' own; the root is node 0. No reply text is returned, because none is stored — a renderer opens each node live at its own instance. NOTE: this endpoint does serve the handles of the external people who replied. REST serves publicly-visible roots only.",
    schema: getThreadTreeSchema,
    handler: publicOnly(getThreadTree),
    numbers: [],
    booleans: [],
    arrays: [],
  },
]
