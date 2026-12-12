import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { getActorPostsSchema, getActorPosts } from './tools/actor-posts.js'
import { getActorReadingStatusSchema, getActorReadingStatus } from './tools/actor-reading.js'
import { getActorMediaSchema, getActorMedia } from './tools/actor-media.js'
import { searchActorContentSchema, searchActorContent } from './tools/actor-search.js'
import { getFollowsSchema, getFollows } from './tools/follows.js'
import { getActivityStatsSchema, getActivityStats, getRecentActivitiesSchema, getRecentActivities } from './tools/activity-stats.js'
import { getReadingEventsSchema, getReadingEvents } from './tools/reading-events.js'
import { getReadingStatsSchema, getReadingStats } from './tools/reading-stats.js'
import { getReadingPaceSchema, getReadingPace } from './tools/reading-pace.js'
import { getScrobblesSchema, getScrobbles, getScrobbleStatsSchema, getScrobbleStats } from './tools/scrobbles.js'
import { getScrobbleTimelineSchema, getScrobbleTimeline } from './tools/scrobble-timeline.js'
import { getPagesTimelineSchema, getPagesTimeline } from './tools/pages-timeline.js'
import { getJournalEntriesSchema, getJournalEntries } from './tools/journal-entries.js'
import { getScrobbleRaceSchema, getScrobbleRace } from './tools/scrobble-race.js'
import { listScrobbleRacesSchema, listScrobbleRaces } from './tools/scrobble-races.js'
import { getConvergenceSchema, getConvergence } from './tools/convergence.js'
import { getYoutubeWatchesSchema, getYoutubeWatches, getYoutubeStatsSchema, getYoutubeStats } from './tools/youtube-watches.js'
import { getPostBreakoutsSchema, getPostBreakouts } from './tools/post-breakouts.js'
import { getNowPlayingSchema, getNowPlaying } from './tools/now-playing.js'
import { getTrainTripsSchema, getTrainTrips, getTrainStatsSchema, getTrainStats } from './tools/train-trips.js'
import { getTripPostsSchema, getTripPosts } from './tools/trip-posts.js'
import { getTripWeatherSchema, getTripWeather } from './tools/trip-weather.js'
import { getTripTracksSchema, getTripTracks } from './tools/trip-tracks.js'
import { getStationDiscrepanciesSchema, getStationDiscrepancies } from './tools/station-discrepancies.js'
import { getViaductWaypointsSchema, getViaductWaypoints } from './tools/viaduct-waypoints.js'
import {
  listRailwayLinesSchema, listRailwayLines,
  getLineStatsSchema, getLineStats,
  getLineTripsSchema, getLineTrips,
} from './tools/railway-lines.js'
import { getGardenPagesSchema, getGardenPages } from './tools/garden-pages.js'
import { getGardenPageSchema, getGardenPage } from './tools/garden-page.js'
import { getBookDetailsSchema, getBookDetails } from './tools/book-details.js'
import { getBooksSchema, getBooks } from './tools/books.js'
import { getWatchedSchema, getWatched, getCatalogueDetailsSchema, getCatalogueDetails } from './tools/watched.js'
import { getGigsSchema, getGigs, getGigDetailsSchema, getGigDetails, getGigStatsSchema, getGigStats } from './tools/gigs.js'
import { getTheatreSchema, getTheatre, getTheatreDetailsSchema, getTheatreDetails, getTheatreStatsSchema, getTheatreStats } from './tools/theatre.js'
import { getHashtagStatsSchema, getHashtagStats, getHashtagTrendsSchema, getHashtagTrends } from './tools/hashtag-stats.js'
import { getEngagementSchema, getEngagement, getEngagementTrendsSchema, getEngagementTrends } from './tools/engagement.js'
import { getActorEngagementTrendsSchema, getActorEngagementTrends } from './tools/actor-engagement-trends.js'
import { getTopPostsSchema, getTopPosts } from './tools/top-posts.js'
import { getLinkedinPostsSchema, getLinkedinPosts, getLinkedinPostSchema, getLinkedinPost } from './tools/linkedin-posts.js'
import { getLinkedinStatsSchema, getLinkedinStats } from './tools/linkedin-stats.js'
import { getThreadLeaderboardSchema, getThreadLeaderboard } from './tools/thread-leaderboard.js'
import { getThreadTreeSchema, getThreadTree } from './tools/thread-tree.js'
import {
  getVinylPlaysSchema, getVinylPlays,
  logVinylPlayBaseSchema, logVinylPlaySchema, logVinylPlay,
  deleteVinylPlaySchema, deleteVinylPlay,
  getVinylCandidatesBaseSchema, getVinylCandidatesSchema, getVinylCandidates,
  setVinylPlayCopySchema,
  setVinylPlayCopy,
} from './tools/vinyl-plays.js'
import { getVinylShelfSchema, getVinylShelf } from './tools/vinyl-shelf.js'
import { startVinylSideSchema, startVinylSideCheckedSchema, startVinylSide, stopVinylSideSchema, stopVinylSide } from './tools/vinyl-side.js'

const SERVER_INSTRUCTIONS =
  "Markivaren is Markus' personal archive (formerly activitypub-mcp; the claude.ai connector " +
  'was called Markus_ActivityPub). It keeps his fediverse posts (Mastodon, BookWyrm, Pixelfed, ' +
  'Loops, NeoDB, Gigowl) and much that never touched ActivityPub: books and reading dates, ' +
  'StoryGraph pages, films and TV, theatre, gigs, Last.fm scrobbles and races, train trips ' +
  'with their routes and weather, vinyl plays, YouTube watch history, LinkedIn posts, Tankehav ' +
  'garden pages, and imported Twitter and TikTok archives, plus watchers such as post ' +
  'breakouts and the scrobble/kilometre convergence. Everything is read-only except the ' +
  'vinyl tools: the play tools log, change and delete plays, and the side tools ' +
  '(start_vinyl_side, stop_vinyl_side) also scrobble to Last.fm.'

export function createMcpServer(): McpServer {
  const server = new McpServer(
    {
      name: 'markivaren',
      version: '1.3.0',
    },
    {
      // Agents choose tools from this text, not from the server name (ADR 0091).
      instructions: SERVER_INSTRUCTIONS,
    },
  )

  server.tool(
    'get_actor_posts',
    "Get posts from a specific ActivityPub actor, including the imported archives (@MThorr@twitter.com, @mvrkws@twitter.com, @markusrote@tiktok.com). Defaults to newest-first; set sort_order='asc' with limit=1 to fetch the actor's earliest post in one call, and follow the next_cursor token for deep traversal. sort_by orders by an engagement count instead of the date: 'views', 'likes', 'shares' or 'replies' (comments), highest first by default, posts without the count last in either direction, ties on a count newest first — e.g. actor_handle '@markusrote@tiktok.com', since '2025-01-01', until '2026-01-01', sort_by 'views', limit 1 for the most viewed TikTok of 2025. The sort runs in SQL together with every filter, so limit counts posts in ranked order. Every post carries `engagement` {views, likes, shares, replies}: the counts stored WITH the post, not live. WHICH COUNTS EXIST DEPENDS ON THE SOURCE: TikTok posts carry all four as of the export (the posts the profile no longer shows carry likes only); the Twitter archives carry likes and shares, never views or replies; Mastodon posts carry likes and shares as they stood when the post arrived here (often 0 or null) and never views or replies, since Mastodon publishes no reply count. So sort_by 'views' or 'replies' on a Mastodon or Twitter actor puts every post in the no-count tail, newest first, and ranks nothing — use get_engagement for live Mastodon counts. `url` is the post's own page (a TikTok post opens on tiktok.com) and is null for a TikTok post the profile no longer shows. TikTok videos are type 'Video', photo posts 'Image'.",
    getActorPostsSchema.shape,
    async (input) => {
      const result = await getActorPosts(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_actor_reading_status',
    "Get BookWyrm reading status for an actor by querying the live shelf (use_live: true, default) or local DB. BookWyrm shelf collections are bare Edition objects, so BOTH modes derive started_date/finished_date/rating from the actor's stored public statuses (day granularity: the first \"reading\" status starts a book; a \"read\" status or a review finishes it) — the live mode merges those onto the authoritative shelf rows by Edition URL (title fallback) and adds shelved_date when the shelf carries it. Cover, pages and language are backfilled from the cached book_metadata where that book has been enriched (the live shelf is still ground truth for cover art). Returns title, authors, cover, shelf, started_date, finished_date, rating, bookwyrm_book_url, pages, language, and shelved_date per book.",
    getActorReadingStatusSchema.shape,
    async (input) => {
      const result = await getActorReadingStatus(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_actor_media',
    'Get posts with image or video attachments from an actor',
    getActorMediaSchema.shape,
    async (input) => {
      const result = await getActorMedia(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'search_actor_content',
    'Full-text search across all stored posts from an actor or all followed actors',
    searchActorContentSchema.shape,
    async (input) => {
      const result = await searchActorContent(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_follows',
    "List the actors this server is following, with follow status. Each entry includes `software` (the origin's NodeInfo software name, e.g. 'mastodon', 'pixelfed', 'bookwyrm', 'loops') and a human-facing `service` label (e.g. \"BookWyrm\") so you can tell which followed account belongs to which service — handy for picking the right actor_handle to scope other tools. software/service are null until probed.",
    getFollowsSchema.shape,
    async (input) => {
      const result = await getFollows(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_activity_stats',
    'Get aggregate statistics about stored posts — counts by type, with attachments, etc.',
    getActivityStatsSchema.shape,
    async (input) => {
      const result = await getActivityStats(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_recent_activities',
    'Get the most recently received ActivityPub activities as a feed',
    getRecentActivitiesSchema.shape,
    async (input) => {
      const result = await getRecentActivities(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_reading_events',
    "Get BookWyrm reading events for an actor, derived from stored note posts with a normalized event_type field: started_reading, finished_reading, review, rating, comment, quotation, note, shelved. Every event carries the derived signal dates (started_date/finished_date when THIS event marks a start/finish — a \"read\"-status comment or a review counts as a finish) plus the book's overall derived window (book_started_date/book_finished_date, day granularity from public statuses), where each end says its source in book_started_source/book_finished_source ('bookwyrm' or 'storygraph': an imported StoryGraph read fills a date BookWyrm lacks and never replaces one), and book_reads, one window per read so a reread is two windows rather than one spanning both. Reviews carry rating (inline, coalesced from the raw AP object) and review_title; quotations carry the quoted passage in `quote`; comments/quotations may carry progress/progress_mode when the reader logged a position. Useful for building a reading timeline or finding when a book was started vs finished. Defaults to newest-first; set sort_order='asc' with limit=1 to fetch the earliest reading event in one call, and follow the next_cursor token for deep traversal.",
    getReadingEventsSchema.shape,
    async (input) => {
      const result = await getReadingEvents(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_reading_stats',
    "Aggregate reading statistics for an actor's BookWyrm books: total/average/median page counts, reading span, ratings distribution, and a per-format breakdown, with a top-N breakdown by year, month, format, author, rating, series, or subject (subject is multi-valued: a book counts once per subject). Page/format/year/series/subject data — and each book's canonical title/author — comes from cached BookWyrm Edition metadata (with the parsed status and live shelf as fallbacks); finish dates are derived from the actor's public statuses (a \"read\" comment or a review marks the finish). Defaults to the \"read\" shelf and group_by=year; filter by year/from/to (on finish date), format, author, or rating. Page averages are reported over books with known page counts (see pages_coverage), and avg_pages_prose excludes comics/graphic novels and audiobooks so a comics-heavy span doesn't skew the prose number.",
    getReadingStatsSchema.shape,
    async (input) => {
      const result = await getReadingStats(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_reading_pace',
    "Reading pace and session analytics for an actor's BookWyrm books, computed over derived start→finish reading cycles (day granularity, from public statuses): per finished cycle days_to_finish and pages_per_day (needs a known start date and page count — coverage is reported in start_coverage), reread detection (a book with multiple cycles), overlap periods where 2+ books were being read at once, and summary aggregates (avg/median days to finish, avg pages/day, fastest/slowest, max concurrent books). Every cycle carries the book's title/author, resolved from cached Edition metadata (parsed status and live shelf as fallbacks), so series questions need no extra lookups. Filter by year/from/to on the cycle's finish date; sort by finished (default, most recent first), fastest, or slowest.",
    getReadingPaceSchema.shape,
    async (input) => {
      const result = await getReadingPace(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_scrobbles',
    "Query the locally-stored Last.fm scrobble history. Filter by artist, album, or track (case-insensitive partial match) and/or a played-at time window (from/to/since, ISO datetimes). Defaults to newest-first; set sort_order='asc' with limit=1 to fetch the earliest matching scrobble in one call. For deep traversal, follow the next_cursor token instead of incrementing page.",
    getScrobblesSchema.shape,
    async (input) => {
      const result = await getScrobbles(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_scrobble_stats',
    "Aggregate metrics over the stored Last.fm scrobbles: total play count, listening span (first/last played), and top artists, albums, or tracks by play count. Accepts the same artist/album/track filters as get_scrobbles — when filtered, total_scrobbles and first_played_at/last_played_at reflect only matching rows, so e.g. an artist's first play is answerable in a single call. Optionally bounded by a from/to time window.",
    getScrobbleStatsSchema.shape,
    async (input) => {
      const result = await getScrobbleStats(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_vinyl_plays',
    "Plays of a record on the turntable, newest first (ADR 0079). Last.fm never says where a scrobble came from, so this is the archive's own record of which plays were vinyl: one row per play with artist and album (Last.fm spellings), started_at, ended_at (the start of the last scrobbled track, or null when unknown), source ('scrobble_match', 'nfc', 'manual', or 'chat'/'phone' for a side started with start_vinyl_side), side (null for the whole record), tekaren_record_copy_id, note, finale_url (the finale://album link for the record) and scrobble_count (scrobbles of that album inside the play's window, two hours when ended_at is null, plus scrobbles attached to the play whatever their album tag, minus ones excluded from it; a double scrobble within a minute counts once; ADR 0082). include_scrobbles adds each play's scrobbles in play order (track, artist, album tag, played_at, attached, missing). Filter by artist/album (partial), a from/to window on started_at, or source.",
    getVinylPlaysSchema.shape,
    async (input) => {
      const result = await getVinylPlays(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_vinyl_candidates',
    "Runs of scrobbles that could have been a record on the turntable (ADR 0080): one album played track after track, newest first. A run ends when the album changes, more than 25 minutes pass between two tracks (a side flip fits), or a track already in the run comes back (the record starting over). A double scrobble of the same track within a minute counts once. It also matches scrobbles against the records Markus owns in Tekaren (ADR 0081), so a single of one or two tracks is found too (kind 'owned_record'); an album run of an owned record carries its copy id. With q set, the candidates are instead the scrobbles whose artist or track matches, cut into listening sessions (kind 'search'). Each candidate: kind, artist (the credit most tracks carry), album, started_at, ended_at (start of the last track), track_count, tracks in played order, tekaren_record_copy_id, record_title, record_format and record_track_count (null when no owned record matches), logged_play_id (a vinyl play already logged within 10 minutes of the start, else null) and finale_url. tekaren_error says why the shelf could not be read, if it could not. A candidate is NOT a play: Last.fm cannot tell vinyl from a stream, so confirm with Markus before passing one to log_vinyl_play with source 'scrobble_match'. Window at most 92 days.",
    getVinylCandidatesBaseSchema.shape,
    async (input) => {
      const parsed = getVinylCandidatesSchema.safeParse(input)
      if (!parsed.success) {
        return { content: [{ type: 'text', text: JSON.stringify({ error: parsed.error.issues }, null, 2) }], isError: true }
      }
      const result = await getVinylCandidates(parsed.data)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'log_vinyl_play',
    "Record one play of a record on the turntable (ADR 0079). WRITES to the archive. artist and album must be spelled as Last.fm spells the album; started_at is when the needle went down. Logging the same artist + album + started_at again updates that play instead of adding a second one, so a correction is a re-log. Never touches the scrobbles themselves.",
    logVinylPlayBaseSchema.shape,
    async (input) => {
      const parsed = logVinylPlaySchema.safeParse(input)
      if (!parsed.success) {
        return { content: [{ type: 'text', text: JSON.stringify({ error: parsed.error.issues }, null, 2) }], isError: true }
      }
      const result = await logVinylPlay(parsed.data)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'start_vinyl_side',
    "Start a vinyl side: \"started side A of Florescence\" (ADR 0086). WRITES: logs a vinyl play (source 'chat') and queues the side's tracks, which the bot scrobbles to Last.fm one by one as each ends, stamped with when it started, setting Now Playing as it goes. A track already scrobbled within five minutes (Finale, by habit) is skipped. record is matched against the owned Tekaren shelf; omit it for the record started last within two hours. The start defaults to now minus 20 seconds; pass minutes_ago or started_at when Markus says so. Read status: 'queued' (done; tell Markus when the side ends and mention length_note if present), 'ambiguous' (ask which of candidates, call again with tekaren_record_copy_id), 'needs_split' (Tekaren has no side split: ask Markus to confirm the proposal, save it with Tekaren set_record_tracks using tracklist_lines, then call again; or pass track_positions), 'needs_artists' (a «Various Artists» record whose unplaced tracks the archive has never scrobbled on that album: ask Markus who each is by, then call again with track_artists and the same track_positions, if any; ADR 0089), 'not_found', 'no_such_side', 'no_tracklist', 'no_artist', 'need_record', 'bad_start', 'not_configured', 'tekaren_unavailable', 'already_started' (a double start within two minutes). Only 'queued' and 'finished' wrote anything. preview answers without writing. Starting a side while another is still going out cuts that one where the new one starts (a flip: cut_previous says what was kept and dropped). finished: true is \"just finished side A\": the side is stamped backwards from now (or finished_minutes_ago) and every track goes out at once; if that very side was still going out, it is just cut there ('finished').",
    startVinylSideSchema.shape,
    async (input) => {
      const parsed = startVinylSideCheckedSchema.safeParse(input)
      if (!parsed.success) {
        return { content: [{ type: 'text', text: JSON.stringify({ error: parsed.error.issues }, null, 2) }], isError: true }
      }
      const result = await startVinylSide(parsed.data)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'stop_vinyl_side',
    "Stop the vinyl side still going out to Last.fm (ADR 0087): \"stop\", \"I lifted the needle\", \"I flipped early\" without starting the next side. WRITES. Tracks not started by then are dropped; the track playing then is kept if it played half its length or four minutes, else dropped; tracks already over still go out. Defaults to now; pass minutes_ago or at when Markus says when. status 'stopped' says what was kept and dropped; 'nothing_playing' and 'already_over' changed nothing. The play stays logged: if it was logged by mistake, delete_vinyl_play takes it and its queue away. To flip and go on, call start_vinyl_side for the next side instead; it cuts this one itself.",
    stopVinylSideSchema.shape,
    async (input) => {
      const parsed = stopVinylSideSchema.safeParse(input)
      if (!parsed.success) {
        return { content: [{ type: 'text', text: JSON.stringify({ error: parsed.error.issues }, null, 2) }], isError: true }
      }
      const result = await stopVinylSide(parsed.data)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'delete_vinyl_play',
    'Remove one vinyl play by its id from get_vinyl_plays (ADR 0079). WRITES to the archive. Use it for a play logged by mistake; to correct a play, log it again with the same artist, album and started_at.',
    deleteVinylPlaySchema.shape,
    async (input) => {
      const result = await deleteVinylPlay(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'set_vinyl_play_copy',
    'Link one vinyl play to the Tekaren record copy it was of, or clear the link with null (ADR 0084). WRITES to the archive. Changes nothing else on the play, unlike a re-log with log_vinyl_play. Take the id from get_vinyl_plays and the copy id from get_vinyl_shelf; warning says when the copy is not on the owned shelf (or the shelf could not be read), but the link is set anyway.',
    setVinylPlayCopySchema.shape,
    async (input) => {
      const parsed = setVinylPlayCopySchema.safeParse(input)
      if (!parsed.success) {
        return { content: [{ type: 'text', text: JSON.stringify({ error: parsed.error.issues }, null, 2) }], isError: true }
      }
      const result = await setVinylPlayCopy(parsed.data)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_vinyl_shelf',
    "The records Markus owns in Tekaren (on the shelf or lent out), each with how often it has been played on the turntable (ADR 0084). Per record: record_copy_id, title, artist, album_title, year, cover_url (the public Cover Art Archive front), format (lp, ten_inch, single), status, signed (null when not recorded), track_count, tracklist_source, plays (times on the turntable: side A then side B of one record within an hour is one play, ADR 0090), side_plays (the logged rows behind it), plays_matched_by_name (plays with no copy id that matched on artist and album; set the id with set_vinyl_play_copy), first_played_at and last_played_at. totals counts records, played, never_played, plays and side_plays. unmatched_plays lists logged plays that match no owned record, such as one of a record not in Tekaren yet. tekaren_error says why the shelf could not be read; then records is empty and every play is unmatched. include_tracks adds the tracklists.",
    getVinylShelfSchema.shape,
    async (input) => {
      const result = await getVinylShelf(getVinylShelfSchema.parse(input))
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_scrobble_timeline',
    "A per-bucket scrobble series — play counts by LOCAL calendar day, week or month, broken down by artist, album or track. This is the tool for \"what did his listening look like over time\": get_scrobbles returns raw rows (260 pages for the archive) and get_scrobble_stats collapses the whole range into one ranking, so neither can produce a series. Day is not a group_by value on that tool because group_by there selects the entity being ranked — a bucketing axis is a different thing and you want both at once. DEFAULTS HERE ARE MONTHLY AND TOP 12, which measures ~41 KB; the full archive at daily resolution with every entity is 3,894 buckets and ~1.2 MB, and group_by:'track' with top_n:0 over the whole archive is ~8.5 MB. Pass bucket:'day' when you actually want the series, and prefer a from/to window with it. (The REST endpoint /api/v1/scrobble-timeline defaults to day and top_n 0 instead; those two defaults are the only difference between the surfaces.) FIVE THINGS WORTH KNOWING. (1) BUCKETS ARE CUT IN LOCAL TIME, not on the UTC date. played_at is stored UTC and Norway is UTC+2 in summer, so everything after 22:00 local would otherwise be filed a day late — a day here means the day he lived. Pass an IANA `timezone` to cut them elsewhere; an unknown zone is a validation error, not a query error. (2) `plays` ON A BUCKET IS ITS TRUE TOTAL and does not move with top_n or min_plays, so two calls with different display parameters return comparable series. Overflow past top_n is summed into ONE row whose key the response reports as `other_key` (normally \"Other\", but it steps aside if a real entity is called that). Entities below min_plays are DROPPED rather than folded, which is the one case where `entities` sums to less than `plays`. (3) `top` IS PRECOMPUTED per bucket, so \"who won that day\" needs no scan. It is picked from the raw counts, so it is never the fold key and never changes with top_n, and ties resolve by range-wide plays then alphabetically — the answer is stable between calls. (4) ENTITY METADATA IS HOISTED into `entities`, keyed by entity and carrying range-wide plays plus a representative image; the buckets carry only counts. `entities` lists only the entities some bucket actually shows — every one of them at top_n:0, but a capped call omits the ones that never made a cut, because carrying all ~2,400 was most of the payload. `totals` still describes the whole range either way. Album and track entities are keyed \"<artist> – <name>\" so same-titled records by different artists do not merge, and each entry also carries `artist` and `name` as fields so the key never needs parsing. (5) SILENT BUCKETS ARE EMITTED as zero rows by default: a week of not listening is signal, not missing data. from/to are local calendar dates, inclusive, clamped to the archive's own first day and to today — so a wide-open `from` costs nothing and the future is never reported as silence.",
    getScrobbleTimelineSchema.shape,
    async (input) => {
      const result = await getScrobbleTimeline(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_pages_timeline',
    "Pages read per LOCAL calendar day, week (Monday-start) or month, from Markus' StoryGraph reading journal (pulled nightly from sidetal), broken down by book. The reading sibling of get_scrobble_timeline. DEFAULTS HERE ARE WEEKLY AND TOP 5 so a bare call fits a chat context; pass bucket:'day' for the daily series. (The REST endpoint /api/v1/pages-timeline defaults to day and top_n 0; those two defaults are the only difference between the surfaces.) WHAT THE NUMBERS MEAN. (1) A day's pages are the SUM of StoryGraph's own per-update pages_read deltas for that day — never a difference of page positions. (2) Dates are the day StoryGraph shows: already local, no timezone conversion anywhere, so there is no timezone parameter. (3) Deleted entries, undated entries and entries with no pages_read (a 'started' marker, a percent-only update) contribute nothing; get_journal_entries serves them. Each bucket: date (its first day), pages (TRUE total, unaffected by top_n), entries, active_days (days with pages above zero), active_books, top (the book with most pages, from raw sums, never the overflow row; ties by range-wide pages then title) and books (title → pages, overflow past top_n summed into the row named by other_key). Book metadata (book_id, title, authors, book_pages, range-wide pages and entries) is hoisted into `books`; two different books with one title get an id suffix rather than merging. totals: pages, active_days, avg_pages_per_active_day, distinct_books, entries, buckets, active_buckets. Empty buckets are emitted by default — a day without reading is signal. from/to are inclusive local days, clamped to the first day with pages and to today. Filter to one book with `book` (exact book_id or case-insensitive title substring).",
    getPagesTimelineSchema.shape,
    async (input) => {
      const result = await getPagesTimeline(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_journal_entries',
    "The raw StoryGraph reading-journal entries behind get_pages_timeline, newest day first (undated entries last), from sidetal. Each entry: id, book_id, book_title, date (the local day StoryGraph shows; null when undated), kind (progress | started | finished | percent | dnf — \"Did not finish\"), pages_read (StoryGraph's own per-update delta — sum it, never difference pages_total), pages_total, book_pages, percent, updated_at, deleted_at, first_seen_at, last_seen_at. Filter by from/to (inclusive local days; excludes undated entries), book (exact book_id or case-insensitive title substring) and kind. Deleted entries are left out unless include_deleted:true. Carries total and next_cursor; follow next_cursor to page.",
    getJournalEntriesSchema.shape,
    async (input) => {
      const result = await getJournalEntries(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_youtube_watches',
    "Markus' YouTube watch history: ~96,500 watch events across two Google accounts, 2010-2026, ingested from a Google Takeout-shaped export. NOT the same thing as get_watched, which serves the NeoDB catalogue of films, TV, books and games he has MARKED — this tool is the raw firehose of what he actually opened on YouTube, most of it never marked anywhere. One row per watch, so a rewatched video appears once per watch. Filter by account, channel (case-insensitive partial), title (partial), video_id (exact), a from/to window, year sugar, shorts, and include_unresolved. Newest-first by default; set sort_order='asc' with limit=1 for the earliest match, and follow next_cursor rather than incrementing page — the archive is far too large for offset paging. FIVE THINGS WILL MAKE YOU WRONG IF YOU IGNORE THEM. (1) THERE IS NO WATCH DURATION ANYWHERE. duration_seconds is the VIDEO'S LENGTH, scraped from the page; neither Takeout nor My Activity records how much of a video was actually watched, only that it was opened. Never sum duration_seconds and call it time watched — use get_youtube_stats, which returns three qualified upper bounds instead. (2) SHORTS DOMINATE, AND THE SHORTS FLAG IS DERIVED BY THIS SERVER — IT DOES NOT COME FROM YOUTUBE. The archive carries no Shorts flag at all: every row has a /watch?v= URL, because My Activity does not distinguish them, and the Data API exposes neither a flag nor aspect ratio. So each VIDEO is classified here, and every row reports how: is_short_method is 'duration_rule' (the era rules applied offline), 'api_metadata' (the real upload date from the YouTube API), 'probe' (the /shorts/ URL — the ONLY thing that can CONFIRM a Short), 'unclassifiable' (a deleted or private video, terminal), or NULL when it has not been decided yet and is_short is a GUESS. is_short_source says the same thing in one word: 'classified', 'heuristic', 'unclassifiable' or 'unknown_duration'. The guess is the old flat 'under 180 seconds' rule, which OVER-COUNTS Shorts by roughly 10% of what it catches, because Shorts did not exist before September 2020 and were capped at 60 seconds until 15 October 2024 — so a 90-second video from 2023 is not a Short however short it looks. is_short is NULL, not false, when nothing can decide it. Before quoting any Shorts figure, check shorts_split in get_youtube_stats for how much of it is known versus guessed, and say which you are quoting. Any top-channels or time-spent answer that does not separate Shorts from long form is misleading. (3) 11.4% OF ROWS ARE UNRESOLVED — deleted or private videos with no title and no channel, kept because they are real watch events. They are included by default; the channel and title filters cannot match them, so those filters silently narrow to the resolved 88.6%. (4) THE TWO ACCOUNTS OVERLAP IN TIME. 'mvrkws' runs 2015-2026 and 'rawen100' 2010-2026; 533 rawen100 entries fall AFTER mvrkws started. This is not a switchover on a single date and must not be modelled as one. (5) TIMES ARE EUROPE/OSLO LOCAL WALL CLOCK at minute resolution, seconds always 00. Each row carries watched_at_local (the source's own wall clock — use this for anything calendar-shaped) and watched_at (the resolved UTC instant, for joining against scrobbles, gigs or trips). from/to/year are read as LOCAL time; a timezone suffix on them is ignored.",
    getYoutubeWatchesSchema.shape,
    async (input) => {
      const result = await getYoutubeWatches(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_youtube_stats',
    "Aggregate metrics over the YouTube watch history: total watches, distinct videos, distinct channels, the first and last watch, and a breakdown by channel, year, month, day, weekday, hour_of_day, account or video. Accepts the same filters as get_youtube_watches — when filtered, total_watches and first/last_watched_at_local reflect ONLY matching rows, so 'when did I first watch this channel' is a single call with channel set. EVERY RESPONSE CARRIES ITS OWN CAVEATS, AND YOU MUST PASS THEM ON. watch_time_estimates returns THREE figures, never one, because THIS DATA CONTAINS NO WATCH DURATION AT ALL — only that a video was opened. raw_hours sums full video lengths and is a gross overestimate (an eight-hour livestream left open for two minutes counts as eight hours). capped_20min_hours caps each row at 20 minutes and is the least-bad figure for anything resembling 'time spent'. excluding_shorts_hours counts everything NOT believed to be a Short. All three are UPPER BOUNDS. duration_coverage_pct says what share of the matching rows had a duration at all (about 89% archive-wide) — the rest contribute zero to every estimate, so the true figure is not merely lower, it is unmeasurable. shorts_split IS THE ONE TO READ BEFORE QUOTING ANY SHORTS NUMBER, because the Shorts flag is DERIVED BY THIS SERVER and not supplied by YouTube. Its headline shorts / long_form / unknown are the resolved split, and beneath them known_short and known_long_form are the rows actually decided, while guessed_short and guessed_long_form are the rows still falling back to the flat 'under 180 seconds' rule — which over-counts Shorts, since they did not exist before September 2020 and were capped at 60s until 15 October 2024. by_method breaks the known ones down into duration_rule / api_metadata / probe, and only 'probe' can ever CONFIRM a Short; the other two can only rule one out. unclassifiable counts deleted and private videos, which nothing will ever decide. Quote 'X Shorts' only alongside how many of them are known versus guessed, and never fold unknowns into either side. unresolved_watches and watches_without_channel report how much of the result has no title or channel — about 11.4% archive-wide. WITH group_by='channel', excluded_from_ranking states exactly how many watches the ranking could not include for having no channel; quote it alongside any top-channels answer rather than letting the ranking imply full coverage. distinct_channels counts CHANNEL IDS, with distinct_channel_names beside it: a channel that renamed has one id and two names, so the two numbers answer different questions and neither is a typo. group_by='year'/'month'/'day'/'weekday'/'hour_of_day' return CALENDAR ORDER ascending, bucketed on Europe/Oslo local time; the others rank by watch count descending. 'day' spans ~2,500 buckets archive-wide against a limit of 500, so scope it with year or from/to rather than asking for the whole series; 'weekday' is ISO numbering, 1=Monday through 7=Sunday, labelled with the short day name. group_count says how many buckets exist, so raise `limit` (max 500) rather than assuming `top` is complete — month alone spans ~190 buckets. EVERY top BUCKET also carries distinct_videos, first_watch and last_watch beside its counts, so 'when did this channel start and stop' is answerable for a whole ranking in ONE call rather than one call per channel; first_watch/last_watch are Europe/Oslo local wall clock like every other time here. ONE MORE TRAP: 2025 carries 53,360 watches against 2024's 866, a 62x discontinuity that Shorts alone do not explain and that is far more likely a change in what was being recorded than a change in viewing. Do not present a year-on-year trend across that boundary as a smooth curve — exclude the discontinuity or annotate it explicitly.",
    getYoutubeStatsSchema.shape,
    async (input) => {
      const result = await getYoutubeStats(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_scrobble_race',
    "Head-to-head standings for one scrobble race: exact all-time play counts for both sides, the gap, plays needed to level and to overtake, plays/day over a trailing window, a projected crossover date, and the state of the ntfy watcher. A side is an ARTIST, an ALBUM or a TRACK, so this races two artists, two records, or two songs — see list_scrobble_races for the configured ones and pass `race_id`. Passing bare `leader`/`challenger` strings races those two artists ad hoc; passing them as {type, artist, albums|tracks} objects races any two entities without touching the config. With nothing passed it answers about the first unresolved configured race. Names are matched EXACTLY here, unlike get_scrobble_stats, which does a substring match — and an album side may list SEVERAL album names, because Last.fm files a single under its own album.",
    getScrobbleRaceSchema.shape,
    async (input) => {
      const result = await getScrobbleRace(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_convergence',
    "Where the cumulative scrobble count stands against the cumulative train kilometres, and every time they have met or swapped places. Two monotonic counters over the same archive: one ticks up a play at a time, the other arrives in lumps of up to 1,176 km. Returns both totals, the signed gap (km minus scrobbles), who leads, the per-day rates over a trailing window, a projected next meeting, and the recorded crossings newest first — each with what caused it (a scrobble, with artist/track/album, or a named trip leg), whether it was found retrospectively, and how long an equality held. Kilometres are whole per leg as viaduct stores them, and a leg counts from the moment it departed rather than from a Completed status.",
    getConvergenceSchema.shape,
    async (input) => {
      const result = await getConvergence(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'list_scrobble_races',
    "Every configured scrobble race with its current standings — id, title, whether it is archived, its ntfy topic, both sides (artist, album or track) with their exact play counts, the gap and the result if it has one. Use this to pick a race_id for get_scrobble_race without a second round trip. An archived race is one that is already resolved: it stays queryable and the notifier skips it.",
    listScrobbleRacesSchema.shape,
    async (input) => {
      const result = await listScrobbleRaces(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_post_breakouts',
    "The state of the post-breakout notifier: for each watched account, where its own engagement bar sits (median / p90 / p99 over a rolling window, plus the all-time record), the thresholds a post must actually reach, which posts are armed to fire an alert right now, and which have already been announced. A post's score is favourites*1 + reblogs*3 + replies*2 (configurable) and is always its PEAK across the whole snapshot history, never the latest reading — engagement counts go down, and a withdrawn favourite must not lower the bar or re-arm a spent rung. Baselines, thresholds and `armed` are computed live from the archive rather than read from the notifier's state, so this answers correctly even when notifications are unconfigured: `armed` non-empty with nothing arriving on the phone means the push is failing, not that nothing qualifies. `baseline.established` is false for an account with too few sampled posts for a percentile to mean anything — nothing fires there at all.",
    getPostBreakoutsSchema.shape,
    async (input) => {
      const result = await getPostBreakouts(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_now_playing',
    "Get the Last.fm user's currently-playing track as a live read (not a stored scrobble). Returns { nowPlaying: true, track, artist, album, image, url } when something is playing, { nowPlaying: false } when Last.fm answered and nothing is, and { nowPlaying: null, error } when the upstream read failed or Last.fm is not configured — an outage is never reported as silence. Note this stays false mid-song for a scrobbler that never sends track.updateNowPlaying, which is the common case here.",
    getNowPlayingSchema.shape,
    async (input) => {
      const result = await getNowPlaying(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_train_trips',
    "Query the locally-stored train travel history (imported from viaduct.world CSV exports). Filter by station (origin or destination), journey name, operator, mode (Train/Ferry), status (Completed/Planned), tag, year, or a departure time window. Defaults to newest-first; set sort_order='asc' with limit=1 for the earliest matching trip, and follow next_cursor for deep traversal. Each trip carries the IANA time zone of both ends (fromTz/toTz) and the geocoded station coordinates (fromLat/fromLon/toLat/toLon, null where a station is not geocoded yet).",
    getTrainTripsSchema.shape,
    async (input) => {
      const result = await getTrainTrips(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_train_stats',
    "Aggregate metrics over the stored train trips: total trip count, total distance (km), total time aboard, distinct stations/operators/journeys, and travel span (first/last departure). Accepts the same journey/operator/mode/status/tag filters plus a year scope (defaults to all-time). Returns a top-N breakdown by journey, operator, mode, or year, and the next upcoming planned trip.",
    getTrainStatsSchema.shape,
    async (input) => {
      const result = await getTrainStats(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_trip_posts',
    "The posts Markus made on a given train trip, and the trip a given post was made on — a derived join between the viaduct.world trips and the archived posts, matched on time (see ADR 0023). Each row carries the post plus its trip's stations, operator, rolling stock, distance and delay, and how the post relates to the trip: boarding (the 30 min before departure), aboard, or alighting (the 30 min after arrival). Filter by journey, station, operator, relation, hashtag (e.g. tag=\"togselfie\"), year or time window; with_media_only=true narrows to photos. Answers \"what did I post on Sjælland rundt?\" and \"which train was I on when I posted this?\"",
    getTripPostsSchema.shape,
    async (input) => {
      const result = await getTripPosts(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_trip_weather',
    "The weather Markus travelled through: each train trip joined to the conditions at its origin on the departure date and its destination on the arrival date (local calendar days, from Open-Meteo's ERA5 archive). Answers \"what was the weather on the Bergensbanen that day\", \"how many trips did I take in snow\", \"the coldest journey\". Filter by journey, station, operator, year, time window, condition (Nynorsk: snø/regn/klårvêr…), or a temperature range; with_weather_only drops trips with nothing on record. Every response states coverage, so a thin result reads as not-yet-fetched rather than never-happened.",
    getTripWeatherSchema.shape,
    async (input) => {
      const result = await getTripWeather(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_trip_tracks',
    "The line each train trip drew on the map, from viaduct.world's GPX export, as a GeoJSON FeatureCollection: one MultiLineString Feature per leg ([lon, lat] coordinates; viaduct's segments are not in travel order). Properties carry the joined CSV trip (trip_id, journey, operator, train code, distance, departure/arrival) where one has the same stations and local departure time, and null where none does. Look up one leg by trip_id (from get_train_trips) or viaduct_trip_id, or filter by journey, station, year or matched; with_geometry=false lists what has a route without the coordinates. near_lat/near_lon/near_km (default 5 km) keeps only legs whose route passes that point, with closest_km saying how close. Every response states coverage (ADR 0070).",
    getTripTracksSchema.shape,
    async (input) => {
      const result = await getTripTracks(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_station_discrepancies',
    "Where viaduct.world and the geocoder disagree about a station: every station a trip names, compared with viaduct's own waypoint of the same name from the GPX import (nearest one when viaduct has two). Lists stations at least min_km apart (default 5 km, wrong towns rather than wrong platforms), with both positions and what the geocoder matched; stations the geocoder never placed that viaduct has a position for; and stations viaduct has no waypoint for. Read-only: fixing a row is the pin at Admin → Stations (ADR 0072).",
    getStationDiscrepanciesSchema.shape,
    async (input) => {
      const result = await getStationDiscrepancies(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_viaduct_waypoints',
    "viaduct.world's own station positions from the GPX import: every waypoint as name, latitude and longitude, sorted by name (two rows for one name is normal, metres apart). viaduct's answer, not the geocoder's; compare the two with get_station_discrepancies. Filter by name (partial match). States when the newest row was imported.",
    getViaductWaypointsSchema.shape,
    async (input) => {
      const result = await getViaductWaypoints(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'list_railway_lines',
    "Every named railway line and fixed link the archive knows about: canonical name, aliases, countries, registry length, and whether Markus has travelled it — with his trip count, on-line kilometres, crossing count and first/last traversal for the ones he has. Filter by kind (line/crossing), country code, travelled true/false, or a free-text name search. The registry is curated by hand rather than derived from OpenStreetMap (ADR 0035), so this is also the list of what get_line_stats can answer for.",
    listRailwayLinesSchema.shape,
    async (input) => {
      const result = await listRailwayLines(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_line_stats',
    "Aggregates for one named railway line or crossing: trips, on-line kilometres, time aboard, first and last traversal, and a breakdown by year, operator or journey. Answers \"how many kilometres have I done on Bergensbanen?\" in one call, and for a bridge or tunnel returns a crossing count — each traversal counted once, in either direction, so an out-and-back day trip counts two. Names resolve through aliases, case and diacritics: \"Bergensbanen\", \"Bergen Line\" and \"bergensbana\" are one line, as are \"Öresundsbron\", \"Øresundsbroen\" and \"Öresundsbroa\"; an unknown name comes back with the closest matches. Accepts the usual journey/operator/station/mode/status/tag filters and a year scope. Trips that have not departed are excluded from the totals and listed separately under \"upcoming\", so the trip currently under way counts but next month's does not. Every response states coverage and names any pinned routing behind the numbers.",
    getLineStatsSchema.shape,
    async (input) => {
      const result = await getLineStats(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_line_trips',
    "The individual legs that touched a named line or crossing, each with its prorated on-line distance and duration, its share of the whole trip, and how the routing was decided — so the totals from get_line_stats can be audited leg by leg. Rows carry the unscaled registry kilometres and the scale factor applied to reach the trip's recorded distance, plus the reason for any pinned routing. Same filters as get_line_stats.",
    getLineTripsSchema.shape,
    async (input) => {
      const result = await getLineTrips(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_garden_pages',
    'Get pages from the markus.plus "Tankehav" digital garden (an Obsidian Publish site): title, url, section, excerpt, image and an optional date per page, plus a section roll-up. Filter by section; dated pages sort by date, undated pages sort after alphabetically. Set include_content=true to also receive each page\'s full markdown text (content, frontmatter stripped; null when not yet synced — content_missing reports coverage). For a single page\'s full text (including the home page, path "/", which this list omits) use get_garden_page.',
    getGardenPagesSchema.shape,
    async (input) => {
      const result = await getGardenPages(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_garden_page',
    'Get one markus.plus "Tankehav" garden page with its full markdown text, resolved by path (the permalink, e.g. "/reisar/interrail/2025"; "/" is the home page) or url. Returns title, url, path, section, description, image, date, tags, plus content (the complete note body as markdown, frontmatter stripped) and content_fetched_at. Content is served from a local cache synced every 6h from Obsidian Publish; a missing page is fetched live once. content is null with content_error set if the source is currently unreachable.',
    getGardenPageSchema.shape,
    async (input) => {
      const result = await getGardenPage(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_book_details',
    "Get full enriched metadata for one BookWyrm book from the local cache, resolved by book_url (the Edition AP id), isbn (13 or 10), or a partial title. Returns title, subtitle, author, series, pages, physical_format, isbn13/isbn10, pub_year, language and original_language, publisher, cover_url, description, and subjects — each matched to the edition's resolved ISBN. isbn_source/page_source/source_map record where each value came from (bookwyrm Edition, markus.plus review, OpenLibrary, or Google Books).",
    getBookDetailsSchema.shape,
    async (input) => {
      const result = await getBookDetails(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_books',
    "Browse all cached BookWyrm book metadata as a paginated catalogue. Returns compact rows (book_url, title, subtitle, author, series, pages, physical_format, isbn13/isbn10, pub_year, language, publisher, cover_url, subjects, fetched_at) — call get_book_details for the full record (description, provenance) of one book. Filter by title (partial match), author (partial match), format, language, series (partial match), or subject (partial match against any subject/genre). Most-recently-enriched first by default (sort_order='asc' for oldest first). Each response carries `total` (matching books across all pages) and a `next_cursor` token; pass it back as `cursor` for deep traversal, or use the legacy offset `page`.",
    getBooksSchema.shape,
    async (input) => {
      const result = await getBooks(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_watched',
    "Browse the cached NeoDB catalogue as a paginated table — every item behind this server's stored NeoDB marks (\"finished watching …\", \"played …\", \"listened to …\", \"read …\"), enriched from the catalog item the federated mark only links to. ENGLISH METADATA: film/TV title, description, genre, director and actors are re-read from TMDB in en-US where the item links to TMDB (source_map says 'tmdb'), so they read in English even when NeoDB had them in Chinese. ONE ROW PER WORK: a title marked on more than one NeoDB instance (e.g. minreol.dk and neodb.social) is merged on a shared TMDB link or IMDb id (a TV season only ever on its own season's TMDB link), with marks, dates, comments and status combined across instances and every instance URL in item_urls. Covers ALL categories, filterable by `category`: tv, movie, book, music, game, podcast, performance (and any future one). COMMON fields on every row: item_url, category, item_type, title/display_title/orig_title, year, cover_url, description, genre, language, area, rating, external_resources, fetched_at. FILM/TV columns (null elsewhere): season_number, episode_count, imdb + imdb_url, tmdb_url, director, actors. CATEGORY-SPECIFIC fields live in the `details` object per row — book: author, isbn, pages, publisher (deduped to a BookWyrm Edition via bookwyrm_book_url when the ISBN matches); music: artist, release_date, track_count, barcode; game: developer, publisher, platform, release_date; podcast: host, feed_url; performance: playwright, director, troupe, venue, opening_date. Every row also carries mark_comments: the note(s) the mark(s) carried, verbatim and unparsed (e.g. \"Sett på kino.\" — where a film was seen), newest mark first, duplicates collapsed, [] when none. THE SHELF DATE — when the thing was actually watched/read/played/listened to — is watched_at (ISO timestamp, null when the mark carried none; for an item marked more than once it is the newest of watched_dates, which lists every distinct date, newest first). It is NOT the post timestamp: a 2016 film backfilled today has watched_at 2016 and a get_actor_posts published_at of today. watched_date_unknown:true means Markus marked it as seen with the date explicitly unknown (dated 2000-01-01 on minreol, the sentinel this server decodes): watched_at is then null and the title belongs to no watch year, so never read it as unwatched or as watched on the day it was marked; filter on watched_date_unknown (true/false) to list or drop those. Filter by title (partial), category, item_type, genre (partial), an exact imdb id, or mark_comment (partial match against those notes — \"kino\" finds every film seen at the cinema); narrow to a period with watched_from/watched_to (\"YYYY-MM-DD\" covers the whole day in UTC, or pass a full ISO timestamp) or the watched_year sugar (watched_year:2016 = everything watched in 2016) — an item matches if ANY of its marks falls in the window, so a re-watched film appears under both years; include_unenriched:true also returns pending/failed rows (with fetch_error/fetch_attempts). sort_by:'watched_at' orders by the shelf date, oldest or newest first via sort_order (items with no date sort last either way); the default sort_by:'fetched_at' is enrichment time, which for a backfilled import is only the order the import ran in. Carries `total` and a `next_cursor` (or legacy offset `page`). For one item's full record + per-field provenance use get_catalogue_details; for the mark itself (when/what) use get_actor_posts.",
    getWatchedSchema.shape,
    async (input) => {
      const result = await getWatched(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_catalogue_details',
    "Get one NeoDB catalogue item's full cached record, resolved by item_url (the NeoDB catalog URL, exact) or a partial title (most-recently-enriched wins; pass category to disambiguate). Returns the common fields, mark_comments (the note(s) the mark(s) carried, verbatim), watched_at and watched_dates (the shelf date(s) — when it was watched/read/played/listened to, not when the mark was posted; watched_at is the newest, null when unknown) plus watched_date_unknown (true when Markus marked it as seen with the date explicitly unknown — dated 2000-01-01 on minreol — so a null watched_at with this set is a deliberate unknown, not a missing date), the film/TV columns, and the category-specific `details` object (book: author/isbn/pages/publisher; music: artist/release_date/track_count/barcode; game: developer/publisher/platform/release_date; podcast: host/feed_url; performance: playwright/director/troupe/venue/opening_date), plus bookwyrm_book_url (set when a book deduped to a BookWyrm Edition), source_map (per-field provenance: 'neodb' or 'bookwyrm'), and enrichment status (fetched_at, fetch_error, fetch_attempts, last_attempt_at). The catalogue sibling of get_book_details.",
    getCatalogueDetailsSchema.shape,
    async (input) => {
      const result = await getCatalogueDetails(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_gigs',
    "Browse the concert log as a paginated table — every gig behind this server's stored Gigowl (gigowl.social) attendances, enriched from the concert record the federated Note only links to. Each row carries: concert_url, title, gig_date, start_at, doors_time, concert_status, tour_name, festival_name, notes, a venue object (url/name/city/country), lineup (artistUrl, name, role — headliner/opener/guest — and position), artist_names, rsvp_status + status_source, reviews (the write-up(s), verbatim, newest first, [] when none), photos (with alt text), song_count, logged_at and fetched_at. TWO DATES, NEVER INTERCHANGEABLE: gig_date is the night of the gig and is what you almost always want; logged_at is when the attendance was posted, which for an imported archive is the order the import ran in — a gig from 2022 entered in 2026 has gig_date 2022 and logged_at 2026. sort_by defaults to gig_date, newest first. RSVP STATE (interested/going/attended) comes from status_source: 'tag' or 'property' means the origin published it as data; 'template' means it was read off the generated opening sentence, which is all that attendances logged before the origin published it as data carry — treat those as derived, and note that a state the parser did not recognise is null rather than a guess. Filter by artist (partial, matches support acts too), venue, city, country (ISO alpha-2), festival, tour, song (a title in the setlist), q (free text over title, notes and write-ups), status (RSVP), concert_status (scheduled/cancelled/postponed/completed), a from/to window or the year sugar (all on the NIGHT of the gig), has_review, has_setlist; include_unenriched:true also returns pending/failed rows, include_hidden:true rows an admin hid. SETLISTS are only ever as complete as the origin serves them — song_count is null for a gig nobody recorded one for, which is not the same as a gig with no songs. Carries `total` and a `next_cursor` (or legacy offset `page`). For one gig in full, including the setlist and the venue's own record, use get_gig_details; for aggregates use get_gig_stats.",
    getGigsSchema.shape,
    async (input) => {
      const result = await getGigs(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_gig_details',
    "Get one gig's full record, resolved by concert_url (exact) or a partial title (the most recent match wins). Returns everything get_gigs returns plus: the complete setlists array (per artist, each entry with position, setNumber, isEncore, songTitle, isCover, coverOfArtist and note — encores and covers are the two things a setlist is read for), the venue's own catalogue record when it has been fetched (aka names, coordinates, capacity, timezone, wikidata_qid, is_placeholder — a placeholder venue means the venue was genuinely not announced, not that data is missing), the category-specific `details`, source_map (per-field provenance: 'samklang-ap' or 'samklang-jsonld' — the ActivityPub representation is the more complete of the two and wins wherever it spoke), and enrichment status (fetched_at, enriched_at, fetch_error, fetch_attempts). Returns an `error` field rather than throwing when nothing matches. The gig sibling of get_catalogue_details.",
    getGigDetailsSchema.shape,
    async (input) => {
      const result = await getGigDetails(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_gig_stats',
    "Aggregate the concert log: how many gigs, how many distinct artists, venues, cities and countries, the first and last gig, how many carry a setlist or a write-up, and how many songs are on record. Plus breakdowns — by_status (RSVP), by_year (gigs per calendar year, by the night of the gig), top_artists, top_venues, top_cities and top_songs (the songs heard most often across recorded setlists). Bound it with from/to or the year sugar, narrow to one RSVP state with status, and set `top` for how many entries each breakdown returns (default 10). CAVEAT on top_songs and songs_played: they count only what a setlist records, so they are \"songs I have a record of\", never \"songs I heard\" — a gig nobody wrote a setlist for contributes nothing. Artist and venue totals are keyed on NAME, so two artists sharing a name count once. The gig sibling of get_reading_stats.",
    getGigStatsSchema.shape,
    async (input) => {
      const result = await getGigStats(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_theatre',
    "Markus' theatre log: every NeoDB (minreol) mark on a play (Performance) or on one staging of it (PerformanceProduction), one row per VISIT, newest night first. Each visit: mark_id, item_url, item_type, title, orig_title, seen_at (the NIGHT, the shelf date), seen_date_unknown, status, comment (his own words, verbatim), troupe, venue, playwright, orig_creator (whose work it adapts), director, actor, cast ([{name, role}] where the part is known), composer, choreographer, performer, opening_date, closing_date, official_site, play_url (a production's play), year, language, description, cover_url, mark_url, marked_by, marked_at (when the mark was posted, not the night) and enriched. Wishlist marks are left out unless status='wishlist' is asked for: wanting to see a play is not a visit. seen_date_unknown:true means he saw it and does not know when (dated 2000-01-01 on minreol), so seen_at is null and the visit belongs to no year; never read it as unseen. Filter by title, troupe, venue, person (anyone credited, including the troupe), q (title, description and his comment), status, item_type, a from/to window or year (on the night), seen_date_unknown, has_comment. TROUPE comes from NeoDB's credits, and VENUE only when NeoDB records one; a touring production often has none, so a venue filter narrows to what is known. Carries total and next_cursor. For one play in full, with every visit and its productions, use get_theatre_details; for aggregates get_theatre_stats. The theatre sibling of get_gigs.",
    getTheatreSchema.shape,
    async (input) => {
      const result = await getTheatre(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_theatre_details',
    "One play or production in full, resolved by item_url (exact) or a partial title (the most recently seen match wins; wishlist marks resolve too). Returns the newest visit's fields (as get_theatre), every visit to it (visits, visit_count excluding wishlist), and the link between a play and its stagings: play (for a PerformanceProduction, the play it stages) and productions (for a Performance, the stagings of it he has marked). Plus external_resources, source_map and enrichment status. Returns an error field rather than throwing when nothing matches. The theatre sibling of get_gig_details.",
    getTheatreDetailsSchema.shape,
    async (input) => {
      const result = await getTheatreDetails(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_theatre_stats',
    "Aggregate the theatre log: totals (visits, distinct plays, how many were marked against a specific production, visits with a comment, date_unknown for visits seen on an unknown date, undated, first_seen, last_seen) plus by_year (by the night, UTC), by_status, top_troupes, top_venues, top_playwrights, top_original_creators, top_directors and top_actors (actors and performers). Wishlist marks are left out unless status='wishlist'. Bound with from/to or year; size the breakdowns with top (default 10). Names are keyed on the name, so two people sharing a name count once. A visit with an unknown date is in every total and in no year. The theatre sibling of get_gig_stats.",
    getTheatreStatsSchema.shape,
    async (input) => {
      const result = await getTheatreStats(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_hashtag_stats',
    "Aggregate hashtag usage across stored posts to surface which hashtags an actor uses and how. Scoped by default to your own posts (the configured OWNER_ACTOR) when no actor_handle is given; pass actor_handle to inspect another actor, or a tag to restrict the snapshot to posts carrying that hashtag. Optionally bounded by a from/to/since time window. Returns totals (total_hashtag_uses, distinct_hashtags), a posts-with-hashtags ratio (posts_total, posts_with_hashtags, posts_with_hashtags_pct, avg_hashtags_per_post), top_hashtags with per-tag first_used/last_used, and top_cooccurring_pairs (hashtags frequently used together). Use get_hashtag_trends for usage over time.",
    getHashtagStatsSchema.shape,
    async (input) => {
      const result = await getHashtagStats(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_hashtag_trends',
    "Track hashtag usage over time as a time series. Scoped by default to your own posts (the configured OWNER_ACTOR) when no actor_handle is given. Bucket by group_by=week|month|year (default month) over an optional from/to/since window. Without a tag, each series point reports total hashtag uses and distinct_hashtags for that period; pass a specific tag to chart just that hashtag's count per period. Series runs oldest → newest.",
    getHashtagTrendsSchema.shape,
    async (input) => {
      const result = await getHashtagTrends(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_engagement',
    "Fetch CURRENT favourite/boost/reply counts for one or more public statuses, read live from each status's origin instance (Mastodon REST API first, ActivityPub collection totals as fallback — source: 'ap' counts can under-report). Accepts permalinks (https://host/@user/id), AP object ids, or bare numeric ids (resolved against OWNER_INSTANCE). Each successful read is snapshotted to the engagement_snapshots table (disable with snapshot: false; skip_unchanged: true suppresses writes identical to the latest snapshot), so repeated calls build the history behind get_engagement_trends. Failures are per-item — one dead status never fails the batch. Counts are eventually-consistent and can go DOWN over time.",
    getEngagementSchema.shape,
    async (input) => {
      const result = await getEngagement(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_engagement_trends',
    "Read a status's stored engagement history back as a time series (the read side of get_engagement's snapshots — a status must have been sampled at least once). Buckets snapshots by group_by=hour|day|week|month (default day) over an optional from/to/since window; each bucket carries the latest counts observed in it plus the delta vs the previous bucket (deltas can be negative — un-favourites and undone boosts are real). metric=favourites|reblogs|replies narrows the series to {value, delta} points; 'all' (default) returns every count. Series runs oldest → newest. Note: buckets mixing source: 'rest' and 'ap' snapshots can jitter, as AP collection totals may under-report.",
    getEngagementTrendsSchema.shape,
    async (input) => {
      const result = await getEngagementTrends(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_actor_engagement_trends',
    "Chart engagement (favourites/reblogs/replies) aggregated into time buckets across an actor's posts — the actor-scoped sibling of get_engagement_trends. Joins each qualifying post to its LATEST engagement snapshot and buckets by the post's PUBLISHED date (group_by=day|week|month, default day). By default aggregates across ALL followed actors (every account this server follows — i.e. all your accounts across services); pass actor_handle to narrow to one account. metric=favourites|reblogs|replies|all (default favourites); aggregate=mean|sum|median|max (default mean — 'mean' answers avg-per-post, 'sum' answers total reach). exclude_replies (default true) drops posts with a non-null in_reply_to; object_types (default [\"Note\",\"Question\"]) excludes boosts/announces — widen it (e.g. add \"Image\"/\"Video\") to include photo/video services. Bound by from/to/since on published_at. Each bucket carries post_count plus value/sum/min/max; empty buckets are omitted (client can zero-fill). A `coverage` block reports how many in-window posts actually have a snapshot — posts must be sampled by get_engagement (the background sampler snapshots all followed actors) first, and only sampled posts contribute to the aggregate. Series runs oldest → newest. Counts are eventually-consistent and can go down; AP-collection totals can under-report.",
    getActorEngagementTrendsSchema.shape,
    async (input) => {
      const result = await getActorEngagementTrends(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_top_posts',
    "An actor's most popular posts over a window, ranked by engagement from the stored snapshots, plus the typical post in that window. Use it for 'which of my posts did best this month' and 'how many likes does a post of mine usually get'. sort_by=score (default: favourites*1 + reblogs*3 + replies*2, the breakout weights, the same score get_post_breakouts reports) or favourites|reblogs|replies. Ranking uses each post's PEAK across its snapshot history, so an un-favourite never drops a post from the list; each row also carries its latest counts. By default it ranks across ALL followed actors; pass actor_handle to narrow to one account. exclude_replies (default true) and object_types (default [\"Note\",\"Question\"]) match get_actor_engagement_trends; from/to/since bound published_at. `per_post` gives the mean, median and sum of the latest counts over sampled posts, and `coverage` says how many posts in the window have a snapshot: only sampled posts are ranked or averaged. Unlike get_actor_posts' sort_by likes, which reads the count stored when a Mastodon post arrived (often 0), this reads the live counts the sampler records.",
    getTopPostsSchema.shape,
    async (input) => {
      const result = await getTopPosts(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_linkedin_posts',
    "List Markus' LinkedIn posts with their latest performance numbers attached. Two sources feed this and neither is a subset of the other: post text, visibility and attached link come from LinkedIn's DMA Member Snapshot API (polled weekly); impressions and engagements come from an .xlsx he exports by hand each month. So a post can have text but no numbers yet (posted since the last export, latest_metrics null) or numbers but no text (has_content false — the poller has not reached it); both are listed. latest_metrics carries the MOST RECENT export's figures, not a lifetime total: LinkedIn's impressions are a windowed accumulation, so use get_linkedin_post for the full observation series. engagement_rate is engagements/impressions, computed not stored, and null when impressions are 0 or engagements are unknown (the export's engagement block only covers the top ~14 posts, so lower-reach posts legitimately have impressions and no engagements). Filter with from/to on the publish date (calendar days, Europe/Oslo) and visibility. The archive is tens of posts, so page/limit offset paging is all there is — no cursor.",
    getLinkedinPostsSchema.shape,
    async (input) => {
      const result = await getLinkedinPosts(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_linkedin_post',
    "Fetch one LinkedIn post with its FULL metric history. Accepts either URL form LinkedIn uses — the /feed/update/urn:li:activity:<id> permalink or the /posts/<slug>-ugcPost-<id>-<hash> share link — or the bare numeric post_key; all reduce to the same post. metrics_history is one row per monthly export, oldest first. Because the export's impressions are a windowed accumulation rather than a lifetime total, successive rows are genuinely different observations and the series is a reach-decay curve, NOT a list of corrections to one number: a later row showing fewer impressions means the post stopped being served, not that the earlier figure was wrong. engagement_rate per row is engagements/impressions, null when either is missing.",
    getLinkedinPostSchema.shape,
    async (input) => {
      const result = await getLinkedinPost(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_linkedin_stats',
    "Aggregate LinkedIn performance, including the MEDIAN ENGAGEMENT RATE PER WEEKDAY — the number to use when advising on posting times, in place of any hardcoded weekday ranking. Medians rather than means, because one viral post otherwise decides the ranking; over each post's LATEST observation only, so a post that stayed in the top 50 for four months is counted once, not four times; bucketed by weekday in Europe/Oslo, so a post published at 00:30 CEST is not filed under the previous day. Every by_weekday bucket reports `n` (posts with a usable rate) beside its medians — with an archive this size a weekday can rest on one or two posts, so a ranking that ignores n will overstate what the data supports. totals also carry p25/p75 for impressions and rate, i.e. the middle half of his posts, which is what a single post's result should be judged against. source_health reports the state of the ingest, and the distinction matters before drawing any conclusion from a trend. `ok` — data is flowing. `stale` / `unauthorized` — the numbers STOPPED moving at last_success_at, so a recent dip is about the outage, not the audience. `awaiting_data` — the poller is working but LinkedIn has never yet handed over the posts (it collates the snapshot's activity domains after the profile ones, with no published timing), so the numbers never STARTED: an empty or thin result here means the ingest has not begun, not that he stopped posting. `never_run` — the poller has not been configured. `last_data_at` is when posts actually last arrived, which is a different question from when the job last ran. `last_note` says in one line what the last attempt concluded and on what evidence, including the control-domain probe that separates a refused token from a collation delay — read it before acting on `awaiting_data`, which on its own only means no row has ever arrived. `join_health` says whether the two halves are meeting at all: content and performance are joined on an id extracted from each source's own URL spelling, so `matched: 0` with non-zero counts on both sides means the join is broken rather than that there is a backlog.",
    getLinkedinStatsSchema.shape,
    async (input) => {
      const result = await getLinkedinStats(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_thread_leaderboard',
    "Rank his OWN toots by the size of the conversation they started, from the walked thread trees rather than from `replies_count` — which counts DIRECT children only and so cannot tell a toot that started an argument from one that collected thirteen flat replies. Sort by external_node_count (default), max_depth or external_participant_count. Every `external_*` figure excludes his own replies, so a thread he is talking to himself in scores zero and is not listed at all. `text` is the ROOT toot's own text; NO REPLY TEXT IS RETURNED because none is stored — the walker keeps ids, permalinks, depths and @user@host handles and nothing else, enforced by CHECK constraints rather than by convention. `walk` reports the walker's state: an empty leaderboard because nothing has been walked yet and one because nothing drew a reply look identical without it. A thread is `settled` once its newest node is THREAD_SETTLED_DAYS old, after which only a backfill revisits it.",
    getThreadLeaderboardSchema.shape,
    async (input) => {
      const result = await getThreadLeaderboard(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  server.tool(
    'get_thread_tree',
    "Return one thread's full tree as `nodes` and `edges`, shaped for a visualisation to render directly. Takes the ROOT toot's AP id, permalink or bare numeric id. Each node carries its id, origin-local id, origin host, permalink, @user@host handle, depth and whether it is his; the root is node 0 of its own tree. `participants` lists the distinct external handles. There is NO REPLY TEXT anywhere in the response — only the root's own text — because the store holds the shape of the conversation and never its words; a renderer opens each node live at its own instance. Answers only for threads the walker has already stored.",
    getThreadTreeSchema.shape,
    async (input) => {
      const result = await getThreadTree(input as any)
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
    }
  )

  return server
}
