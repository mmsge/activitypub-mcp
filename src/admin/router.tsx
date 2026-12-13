/** @jsxImportSource hono/jsx */
import { Hono, type Context } from 'hono'
import { setCookie, getCookie, deleteCookie } from 'hono/cookie'
import { bodyLimit } from 'hono/body-limit'
import { requireAuth } from './middleware.js'
import { verifyAdminPassword, createSession, deleteSession } from './auth.js'
import { getDb } from '../db/client.js'
import { activities, objects, follows, activityLog, linkedinPosts, scrobbles, trainTrips, actors } from '../db/schema.js'
import { and, desc, eq, gt, gte, count, isNull, isNotNull, or, sql } from 'drizzle-orm'
import { LoginPage } from './views/login.js'
import { DashboardPage } from './views/dashboard.js'
import { LogsPage, LogRows, logFilterOf } from './views/logs.js'
import { pinStationToWaypoint } from '../jobs/pin-station.js'
import { config } from '../config.js'
import {
  ImportListPage,
  ImportKindPage,
  ImportResultPage,
  TripImportResultPage,
  TripPruneResultPage,
  YoutubeImportResultPage,
  StorygraphImportResultPage,
  TripTrackImportResultPage,
  TiktokImportResultPage,
} from './views/import.js'
import { mediaRouter } from './media-router.js'
import { importKind } from './import-kinds.js'
import { recordImportRun, lastImportRuns } from './import-runs.js'
import { stashUpload, takeUpload, notePending, type FormBody } from './import-pending.js'
import { dryRun } from '../db/client.js'
import { categoryRouter, linkedinStaleMs } from './category-router.js'
import { categoryHref, redirectFor } from './categories.js'
import { mediaCounts } from './media-query.js'
import { parseYoutubeWatchHistory } from '../lib/parse-youtube-takeout.js'
import { parseStorygraphCsv } from '../lib/parse-storygraph-csv.js'
import { importStorygraphReads } from '../jobs/import-storygraph-reads.js'
import { importYoutubeWatches } from '../jobs/import-youtube-watches.js'
import { parseViaductGpx } from '../lib/parse-viaduct-gpx.js'
import { importTripTracks } from '../jobs/import-trip-tracks.js'
import { importTiktokArchive, planTiktokArchive } from '../jobs/import-tiktok-archive.js'
import {
  parseMastodonArchive,
  crawlOutbox,
  processActivityBatch,
  ensureActor,
  reprocessActivitiesByType,
  importTrainTrips,
  importLinkedinMetrics,
  BARE_OBJECT_TYPES,
} from './import.js'
import { repairNeodbIngest } from '../jobs/repair-neodb-ingest.js'
import { parseLinkedinExport } from '../lib/parse-linkedin-export.js'
import { deriveTokenStatus, getSourceHealth, LINKEDIN_SOURCE } from '../lib/source-health.js'
import { parseTrainTripsCsv } from '../lib/parse-trips-csv.js'
import { notifyTripsChanged } from '../lib/trip-webhook.js'
import { notifyMsgeChanged } from '../lib/msge-webhook.js'
import { runConvergenceWatch } from '../jobs/convergence.js'
import { applyTripPrune } from './prune-trips.js'
import { resolveActorByHandle } from '../lib/fetch-actor.js'
import { followFromAdmin, retryFollowFromAdmin, unfollowFromAdmin, type FollowOutcome } from './follow-admin.js'
import { logger } from '../lib/logger.js'
import { vinylFormToInput, finderReturn, mergeSelection } from './vinyl-admin.js'
import { logVinylPlay, deleteVinylPlay, deleteVinylPlaySchema, getVinylPlays, getVinylPlaysSchema } from '../mcp/tools/vinyl-plays.js'
import { acceptSuggestionsInside, attachScrobbles, detachScrobble, includeScrobble, mergeIntoOnePlay, setPlayCopy } from '../lib/vinyl-play-store.js'
import { PlatePage } from './views/plate.js'
import { artistsFrom, filterRecords, noticeFor, parsePositions, parseTrackArtists, plateNow, proposalFrom } from './plate-admin.js'
import { startVinylSide, startVinylSideSchema, stopVinylSide } from '../mcp/tools/vinyl-side.js'
import { activeSide } from '../lib/vinyl-side-store.js'
import { fetchOwnedRecords } from '../lib/tekaren.js'
import { writeCredentialsFrom } from '../lib/lastfm-write.js'
import type { SideRecord } from '../lib/vinyl-side.js'

const app = new Hono()

// Login
app.get('/login', (c) => c.html(<LoginPage />))

app.post('/login', async (c) => {
  const body = await c.req.parseBody()
  const password = body.password as string
  if (await verifyAdminPassword(password)) {
    const token = await createSession()
    setCookie(c, 'session', token, {
      httpOnly: true,
      secure: true,
      sameSite: 'Strict',
      maxAge: 86400,
      path: '/',
    })
    return c.redirect('/admin')
  }
  return c.html(<LoginPage error="Feil passord." />)
})

app.get('/logout', async (c) => {
  const token = getCookie(c, 'session') ?? ''
  await deleteSession(token)
  deleteCookie(c, 'session')
  return c.redirect('/admin/login')
})

// Protected routes
app.use('/*', requireAuth)

// The pages that became category tabs answer 301 with their filters kept (ADR 0073).
// After the session gate, so a logged-out browser gets the login redirect, which it
// does not cache, rather than a permanent one.
app.on('GET', ['/media', '/media/', '/activities', '/objects', '/follows', '/threads', '/breakouts',
  '/visibility', '/stations', '/linkedin', '/tools'], (c) => {
  const url = new URL(c.req.url)
  const to = redirectFor(`/admin${url.pathname.replace(/^\/admin/, '')}`, url.searchParams)
  return to ? c.redirect(to, 301) : c.notFound()
})

// Oversikt
app.get('/', async (c) => {
  const db = getDb()
  const now = new Date()
  const day24 = new Date(now.getTime() - 86_400_000)
  const day7 = new Date(now.getTime() - 7 * 86_400_000)

  const [
    [{ cnt: activities24h }],
    [{ cnt: activities7d }],
    [{ cnt: totalObjects }],
    pendingFollows,
    recentActs,
    [{ cnt: delivErrors24h }],
    media,
    [{ cnt: scrobbleCount }],
    [{ cnt: tripCount }],
    [{ cnt: liPosts }],
    liHealth,
  ] = await Promise.all([
    db.select({ cnt: count() }).from(activities).where(gt(activities.receivedAt, day24)),
    db.select({ cnt: count() }).from(activities).where(gt(activities.receivedAt, day7)),
    db.select({ cnt: count() }).from(objects).where(isNull(objects.deletedAt)),
    db.select({ actorApId: follows.actorApId }).from(follows)
      .where(eq(follows.status, 'pending')).orderBy(follows.followedAt),
    db.select().from(activities).orderBy(desc(activities.receivedAt)).limit(3),
    // The last 24 hours only: an all-time count never goes back to zero, so a card
    // built on it could never be cleared.
    db.select({ cnt: count() }).from(activityLog).where(and(
      eq(activityLog.direction, 'outbound'),
      gte(activityLog.responseStatus, 400),
      gt(activityLog.createdAt, day24),
    )),
    mediaCounts(),
    db.select({ cnt: count() }).from(scrobbles),
    db.select({ cnt: count() }).from(trainTrips),
    db.select({ cnt: count() }).from(linkedinPosts),
    getSourceHealth(LINKEDIN_SOURCE),
  ])

  return c.html(
    <DashboardPage data={{
      activitiesLast24h: Number(activities24h),
      activitiesLast7d: Number(activities7d),
      recentActivities: recentActs,
      totalObjects: Number(totalObjects),
      media,
      scrobbles: Number(scrobbleCount),
      trips: Number(tripCount),
      linkedinPosts: Number(liPosts),
      linkedinStatus: deriveTokenStatus(liHealth, linkedinStaleMs(), now),
      linkedinLastSuccessAt: liHealth?.lastSuccessAt ?? null,
      linkedinLastHttpStatus: liHealth?.lastHttpStatus ?? null,
      deliveryErrors24h: Number(delivErrors24h),
      failedEnrichment: media.failedEnrichment,
      pendingFollowActors: pendingFollows.map((f) => f.actorApId),
    }} />
  )
})


// The pin. The posted coordinates must be one of viaduct's own waypoints for that name,
// which pinStationToWaypoint checks, so this form cannot place a station anywhere else.
app.post('/stations/pin', bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
  const body = await c.req.parseBody()
  const name = typeof body['name'] === 'string' ? body['name'] : ''
  const latitude = Number(body['latitude'])
  const longitude = Number(body['longitude'])
  const back = (key: 'notice' | 'error', message: string) =>
    c.redirect(categoryHref('reiser', 'stasjonar', { [key]: message }))
  if (!name || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return back('error', 'Festinga mangla stasjonen eller koordinatane')
  }
  const result = await pinStationToWaypoint(name, latitude, longitude)
  if (!result.ok) return back('error', result.reason)
  const moved = result.movedKm == null ? 'plassert' : `flytta ${result.movedKm} km`
  const extra = result.countryCleared
    ? `; landet tømt, ${result.weatherDropped} vêrdagar sletta og blir henta på nytt`
    : ''
  return back('notice', `${result.name} festa til viaduct-posisjonen (${moved}${extra}).`)
})

// Follow, retry and unfollow (ADR 0074). Each answers on the Følgjer tab with a notice
// or an error. The session cookie is SameSite=Strict, so another site cannot post here.
const followsBack = (c: Context, r: FollowOutcome) =>
  c.redirect(categoryHref('fediverse', 'folgjer', { [r.ok ? 'notice' : 'error']: r.message }))

app.post('/follows/follow', bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
  const body = await c.req.parseBody()
  const handle = typeof body['handle'] === 'string' ? body['handle'] : ''
  return followsBack(c, await followFromAdmin(handle))
})

app.post('/follows/retry', bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
  const body = await c.req.parseBody()
  const apId = typeof body['actor'] === 'string' ? body['actor'] : ''
  if (!apId) return followsBack(c, { ok: false, message: 'Mangla aktøren' })
  return followsBack(c, await retryFollowFromAdmin(apId))
})

app.post('/follows/unfollow', bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
  const body = await c.req.parseBody()
  const apId = typeof body['actor'] === 'string' ? body['actor'] : ''
  if (!apId) return followsBack(c, { ok: false, message: 'Mangla aktøren' })
  return followsBack(c, await unfollowFromAdmin(apId))
})

// The phone page for the turntable (ADR 0088): tap a side, the same call as start_vinyl_side
// and POST /vinyl/sides. Behind the admin login, so play times never leave it.
const plateBack = (c: Context, notice: string) => c.redirect(`/admin/plate?notice=${encodeURIComponent(notice)}`)

app.get('/plate', async (c) => {
  const q = (c.req.query('q') ?? '').slice(0, 200)
  const [shelf, active, recent] = await Promise.all([
    fetchOwnedRecords(),
    activeSide().catch(() => null),
    // Read fresh, so the play a tap just logged shows on the page it lands back on.
    getVinylPlays(getVinylPlaysSchema.parse({ limit: 5 })).then((r) => ({ plays: r.plays, error: null }))
      .catch((e: unknown) => ({ plays: [], error: e instanceof Error ? e.message : String(e) })),
  ])
  let proposal = null
  const forslag = Number(c.req.query('forslag'))
  const side = startVinylSideSchema.shape.side.safeParse(c.req.query('side') ?? '')
  if (Number.isInteger(forslag) && forslag > 0 && side.success) {
    const preview = await startVinylSide(startVinylSideSchema.parse({
      tekaren_record_copy_id: forslag, side: side.data, preview: true, source: 'phone',
    }))
    proposal = proposalFrom(preview as { status: string }, side.data)
  }
  // A compilation track the archive could not place (ADR 0089): ask who it is by.
  let artists = null
  const artistar = Number(c.req.query('artistar'))
  if (Number.isInteger(artistar) && artistar > 0 && side.success) {
    const positions = parsePositions(c.req.query('spor'))
    const preview = await startVinylSide(startVinylSideSchema.parse({
      tekaren_record_copy_id: artistar, side: side.data, track_positions: positions, preview: true, source: 'phone',
    }))
    artists = artistsFrom(preview as { status: string }, positions)
  }
  return c.html(<PlatePage
    records={filterRecords(shelf.records as SideRecord[], q)}
    q={q}
    tekarenError={shelf.error}
    canWrite={writeCredentialsFrom(config) !== null}
    playing={plateNow(active, new Date())}
    proposal={proposal}
    artists={artists}
    plays={recent.plays}
    playsError={recent.error}
    notice={c.req.query('notice')}
  />)
})

app.post('/plate/side', bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
  const body = await c.req.parseBody()
  const parsed = startVinylSideSchema.safeParse({
    tekaren_record_copy_id: Number(body['copy']),
    side: typeof body['side'] === 'string' ? body['side'] : '',
    track_positions: parsePositions(body['positions']),
    track_artists: parseTrackArtists(body),
    source: 'phone',
  })
  if (!parsed.success) return plateBack(c, 'Mangla plate eller side.')
  try {
    const answer = await startVinylSide(parsed.data) as { status: string }
    if (answer.status === 'needs_split') {
      return c.redirect(`/admin/plate?forslag=${parsed.data.tekaren_record_copy_id}&side=${parsed.data.side}`)
    }
    if (answer.status === 'needs_artists') {
      const spor = parsed.data.track_positions ? `&spor=${parsed.data.track_positions.join(',')}` : ''
      return c.redirect(`/admin/plate?artistar=${parsed.data.tekaren_record_copy_id}&side=${parsed.data.side}${spor}`)
    }
    return plateBack(c, noticeFor(answer))
  } catch (e) {
    logger.error(e, 'plate side failed')
    return plateBack(c, 'Lagringa feila. Sjå serverloggen.')
  }
})

app.post('/plate/stop', bodyLimit({ maxSize: 1024 }), async (c) => {
  try {
    return plateBack(c, noticeFor(await stopVinylSide({}) as { status: string }))
  } catch (e) {
    logger.error(e, 'plate stop failed')
    return plateBack(c, 'Stoppen feila. Sjå serverloggen.')
  }
})

// Vinyl plays (ADR 0079): log and delete from Musikk → Vinyl. Same writers as the MCP
// tools, so the tab, the tools and POST /vinyl/plays store one row shape.
const vinylBack = (c: Context, key: 'notice' | 'error', message: string, keep: Record<string, string> = {}) =>
  c.redirect(categoryHref('musikk', 'vinyl', { ...keep, [key]: message }))

app.post('/vinyl/log', bodyLimit({ maxSize: 8 * 1024 }), async (c) => {
  const body = await c.req.parseBody()
  const keep = finderReturn(body)
  const form = vinylFormToInput(body)
  if (!form.ok) return vinylBack(c, 'error', form.message, keep)
  const { logged } = await logVinylPlay(form.input)
  // From the finder, with a copy id: take the suggestions inside the run's own span at once
  // and open the new play, so the rest show as suggestions there (ADR 0082).
  if (body['open_play'] === '1') {
    let added = 0
    if (logged.tekaren_record_copy_id != null && body['auto_attach'] === '1') {
      added = await acceptSuggestionsInside(logged.id, new Date(form.input.started_at),
        new Date(form.input.ended_at ?? form.input.started_at))
    }
    const extra = added ? ` La til ${added} ${added === 1 ? 'scrobble' : 'scrobblar'} frå plata.` : ''
    return vinylBack(c, 'notice', `Logga ${logged.album} av ${logged.artist}.${extra}`, { play: logged.id })
  }
  return vinylBack(c, 'notice', `Logga ${logged.album} av ${logged.artist}.`, keep)
})

// Ticked candidates as one play (ADR 0083): a record the finder cut in two, or more.
app.post('/vinyl/merge', bodyLimit({ maxSize: 32 * 1024 }), async (c) => {
  const body = await c.req.parseBody({ all: true }) as Record<string, unknown>
  const keep = finderReturn(body)
  const picked = mergeSelection(body['run'])
  if (!picked.ok) return vinylBack(c, 'error', picked.message, keep)
  let r
  try {
    r = await mergeIntoOnePlay(picked.input, picked.playIds)
  } catch (e) {
    logger.error(e, 'vinyl merge failed')
    return vinylBack(c, 'error', 'Lagringa feila. Ingenting er endra.', keep)
  }
  if (!r.ok) return vinylBack(c, 'error', r.message, keep)
  let added = 0
  if (picked.input.tekaren_record_copy_id != null) {
    added = await acceptSuggestionsInside(r.playId, new Date(picked.input.started_at), new Date(picked.input.ended_at ?? picked.input.started_at))
  }
  const folded = r.folded ? ` ${r.folded === 1 ? 'Éi avspeling' : `${r.folded} avspelingar`} vart slegne inn i ho.` : ''
  const extra = added ? ` La til ${added} ${added === 1 ? 'scrobble' : 'scrobblar'} frå plata.` : ''
  return vinylBack(c, 'notice', `Slo saman ${picked.runs} forslag til éi avspeling av ${picked.input.album}.${folded}${extra}`, { play: r.playId })
})

// Which scrobbles make up a play (ADR 0082). Every change goes back to the open play.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const playBack = (c: Context, playId: string, r: { ok: boolean; message: string }, body: Record<string, unknown> = {}) => {
  const keep: Record<string, string> = { play: playId }
  const widen = typeof body['return_widen'] === 'string' ? body['return_widen'] : ''
  const pq = typeof body['return_pq'] === 'string' ? body['return_pq'].trim().slice(0, 100) : ''
  if (/^\d{1,4}$/.test(widen)) keep['widen'] = widen
  if (pq) keep['pq'] = pq
  return vinylBack(c, r.ok ? 'notice' : 'error', r.message, keep)
}
const idsOf = (v: unknown): string[] =>
  (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === 'string' && UUID_RE.test(x))

async function playChange(c: Context, run: (playId: string, body: Record<string, unknown>) => Promise<{ ok: boolean; message: string }>) {
  const body = await c.req.parseBody({ all: true }) as Record<string, unknown>
  const playId = typeof body['play_id'] === 'string' ? body['play_id'] : ''
  if (!UUID_RE.test(playId)) return vinylBack(c, 'error', 'Mangla avspelinga')
  try {
    return playBack(c, playId, await run(playId, body), body)
  } catch (e) {
    logger.error(e, 'vinyl play change failed')
    return playBack(c, playId, { ok: false, message: 'Lagringa feila. Ingenting er endra.' }, body)
  }
}

app.post('/vinyl/attach', bodyLimit({ maxSize: 32 * 1024 }), (c) => playChange(c, (playId, body) => {
  const ids = idsOf(body['scrobble_id'])
  return ids.length ? attachScrobbles(playId, ids) : Promise.resolve({ ok: false, message: 'Ingen scrobblar valde' })
}))

app.post('/vinyl/detach', bodyLimit({ maxSize: 4 * 1024 }), (c) => playChange(c, (playId, body) => {
  const [id] = idsOf(body['scrobble_id'])
  return id ? detachScrobble(playId, id) : Promise.resolve({ ok: false, message: 'Mangla scrobblen' })
}))

app.post('/vinyl/include', bodyLimit({ maxSize: 4 * 1024 }), (c) => playChange(c, (playId, body) => {
  const [id] = idsOf(body['scrobble_id'])
  return id ? includeScrobble(playId, id) : Promise.resolve({ ok: false, message: 'Mangla scrobblen' })
}))

app.post('/vinyl/copy', bodyLimit({ maxSize: 4 * 1024 }), (c) => playChange(c, (playId, body) => {
  const raw = typeof body['copy_id'] === 'string' ? body['copy_id'].trim() : ''
  if (raw === '') return setPlayCopy(playId, null)
  const n = Number(raw)
  return Number.isInteger(n) && n > 0 ? setPlayCopy(playId, n) : Promise.resolve({ ok: false, message: 'Tekaren-id må vere eit heiltal' })
}))

app.post('/vinyl/delete', bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
  const body = await c.req.parseBody()
  const parsed = deleteVinylPlaySchema.safeParse({ id: typeof body['id'] === 'string' ? body['id'] : '' })
  if (!parsed.success) return vinylBack(c, 'error', 'Mangla avspelinga')
  const result = await deleteVinylPlay(parsed.data)
  if ('error' in result) return vinylBack(c, 'error', 'Fann ikkje avspelinga. Ho er kanskje alt sletta.')
  return vinylBack(c, 'notice', `Sletta avspelinga av ${result.deleted.album}.`)
})

// Logs. The page and its 10s poll run the same query, so it lives in one place.
const LOGS_LIMIT = 50

async function queryLogs(c: Context) {
  const db = getDb()
  const page = Math.max(0, Number(c.req.query('page') ?? '0') || 0)
  const filter = logFilterOf({ f: c.req.query('f'), direction: c.req.query('direction'), sigValid: c.req.query('sigValid') })
  const actor = c.req.query('actor') || undefined

  const conditions = []
  if (filter === 'inn') conditions.push(eq(activityLog.direction, 'inbound'))
  if (filter === 'ut') conditions.push(eq(activityLog.direction, 'outbound'))
  if (filter === 'ugyldig') conditions.push(eq(activityLog.signatureValid, false))
  // An error is a status of 400 or more, or a request that never got one.
  if (filter === 'feil') conditions.push(or(gte(activityLog.responseStatus, 400), isNotNull(activityLog.error))!)
  if (actor) conditions.push(eq(activityLog.actorApId, actor))

  const rows = await db.select().from(activityLog)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(activityLog.createdAt))
    .limit(LOGS_LIMIT + 1)
    .offset(page * LOGS_LIMIT)

  return {
    logs: rows.slice(0, LOGS_LIMIT),
    page,
    hasMore: rows.length > LOGS_LIMIT,
    filter,
    actor,
  }
}

app.get('/logs', async (c) => c.html(<LogsPage {...(await queryLogs(c))} />))

// The tbody fragment the page polls every 10s. Without this route the poll was a 404
// every 10 seconds and the "auto-refreshes" label was simply untrue.
app.get('/logs/rows', async (c) => {
  const { logs } = await queryLogs(c)
  return c.html(<LogRows logs={logs} />)
})

// Media actions (re-enrich, hide, sync). Mounted below `app.use('/*', requireAuth)`
// above, so they inherit the session gate. The pages are under /k now.
app.route('/media', mediaRouter)

// Category pages (ADR 0073).
app.route('/k', categoryRouter)


// Import (ADR 0073, phase 3): the list, one page per import, and the POSTs below.
app.get('/import', async (c) => c.html(<ImportListPage runs={await lastImportRuns()} />))

/** A refused import: recorded as a failed run, and the form shown again with the reason. */
async function fail(c: Context, kind: string, error: string) {
  await recordImportRun(kind, { ok: false, error })
  const k = importKind(kind)
  return k ? c.html(<ImportKindPage kind={k} error={error} />, 422) : c.text(error, 422)
}

app.post(
  '/import/archive',
  bodyLimit({ maxSize: 50 * 1024 * 1024 }),
  async (c) => {
    const body = await c.req.parseBody()
    const file = body['archive']
    if (!file || typeof file === 'string') {
      return fail(c, 'archive', "Inga fil lasta opp")
    }
    let text: string
    try {
      text = await (file as File).text()
    } catch {
      return fail(c, 'archive', "Kunne ikkje lese fila")
    }

    let items: unknown[]
    try {
      items = parseMastodonArchive(text)
    } catch (e) {
      return fail(c, 'archive', String(e))
    }

    const firstActivity = items[0] as Record<string, unknown> | undefined
    const actorUrl =
      firstActivity && typeof firstActivity.actor === 'string'
        ? firstActivity.actor
        : null
    if (!actorUrl) {
      return fail(c, 'archive', "Fann ikkje aktøren i arkivet")
    }

    try {
      await ensureActor(actorUrl)
    } catch (e) {
      return fail(c, 'archive', `Kunne ikkje hente aktøren: ${e}`)
    }

    const result = await processActivityBatch(items, (n) => {
      logger.info({ n, total: items.length }, 'Archive import progress')
    })

    const params = new URLSearchParams({
      actor: actorUrl,
      total: String(result.total),
      imported: String(result.imported),
      skipped: String(result.skipped),
      errorCount: String(result.errors.length),
    })
    params.set('kind', 'archive')
    await recordImportRun('archive', { ok: true, summary: `${params.get('imported')} importerte, ${params.get('skipped')} fanst frå før` })
    return c.redirect(`/admin/import/result?${params}`)
  },
)

const tripsImport = async (c: Context) => {
    const body = await importBody(c, 'trips')
    if (!body) return fail(c, 'trips', EXPIRED)
    const file = body['file']
    if (!file || typeof file === 'string') {
      return fail(c, 'trips', "Inga fil lasta opp")
    }
    let text: string
    try {
      text = await (file as File).text()
    } catch {
      return fail(c, 'trips', "Kunne ikkje lese fila")
    }

    let rows
    try {
      rows = parseTrainTripsCsv(text)
    } catch (e) {
      return fail(c, 'trips', String(e))
    }

    const result = await importTrainTrips(rows)
    logger.info(
      {
        total: result.total,
        inserted: result.inserted,
        updated: result.updated,
        unchanged: result.unchanged,
        pruneCandidates: result.prune.candidates.length,
        inWindow: result.prune.inWindow,
        refused: result.prune.refusal !== null,
      },
      'Train trips import complete',
    )

    // Wake bartenderen, which tends the "Neste togtur" field on the fediverse
    // profile from exactly these rows. Without this it would pick the change up
    // within four hours, which is its backstop rather than its mechanism — and a
    // leg is usually entered *because* it is imminent. Only when something
    // actually changed; never throws, so a failure here cannot fail the import.
    //
    // Inserts and updates only. This run deleted nothing — it merely reported what
    // it would delete — and waking a service to recompute an unchanged answer is
    // exactly the noise the fire-on-change rule exists to avoid (ADR 0053).
    await notifyTripsChanged(result.inserted + result.updated)

    // And msge.no, whose /tog, /meir and both train counters are rebuilt by pollers
    // that would otherwise not look again for six hours. Same rules: only when
    // something actually changed, and never fatal to the import.
    await notifyMsgeChanged('tog', result.inserted + result.updated)

    // Re-settle the convergence watcher, with a FULL recompute rather than the tick's
    // resume-from-watermark. This is the one path that can change the past: an export
    // inserts or corrects a leg at any date, and every kilometre it adds shifts the
    // running difference for every event after it. A crossing that only exists now
    // that this leg does is announced with the date it actually happened.
    //
    // Its own try/catch, and after both webhooks: the import is the durable thing, and
    // a watcher that throws must not turn a successful import into an error page.
    try {
      await runConvergenceWatch({ recompute: true })
    } catch (e) {
      logger.error(e, 'Convergence watch failed after trip import')
    }

    // Rendered rather than redirected, unlike the other importers: the list of trips
    // this export no longer contains is the substance of the report and will not
    // survive a query string. Re-POSTing on refresh is harmless — the import is
    // idempotent, and the page deletes nothing on its own.
    const preview = previewOf(c)
    if (preview) notePending(preview.token, { pruneIds: result.prune.candidates.map((t) => t.id) })

    // The preview's opt-in: remove what it listed as missing, and only that. The plan
    // is the one THIS import just drew, so its range, threshold and moment are current,
    // and the ids are narrowed to the ones the preview showed.
    let pruned: Awaited<ReturnType<typeof applyTripPrune>> | undefined
    const mode = importModes.get(c.req.raw)
    if (!preview && mode?.prune && mode.pruneIds?.length && result.prune.window && result.prune.refusal === null) {
      const shown = new Set(mode.pruneIds)
      const ids = result.prune.candidates.map((t) => t.id).filter((id) => shown.has(id))
      if (ids.length) {
        pruned = await applyTripPrune({ ids, window: result.prune.window, derivedAt: result.derivedAt })
        await afterPrune(pruned.deleted)
      }
    }

    await recordImportRun('trips', { ok: true, summary: `${result.inserted} nye, ${result.updated} oppdaterte${pruned ? `, ${pruned.deleted} fjerna` : `, ${result.prune.candidates.length} manglar i fila`}` })
    return c.html(<TripImportResultPage result={result} preview={preview} pruned={pruned} />)
}
app.post('/import/trips', bodyLimit({ maxSize: 25 * 1024 * 1024 }), tripsImport)

// Step two, and the only route that can delete a trip. The ids come from the result
// page the admin has just read; every guarantee that page made — the export's range,
// the threshold, and that nothing has been stored since the plan was drawn — is
// re-established here against the live database, so the posted list can only ever
// narrow what goes. See decision record 0054.
app.post(
  '/import/trips/prune',
  bodyLimit({ maxSize: 256 * 1024 }),
  async (c) => {
    const body = await c.req.parseBody({ all: true })
    const raw = body['trip']
    const ids = (Array.isArray(raw) ? raw : raw === undefined ? [] : [raw])
      .filter((v): v is string => typeof v === 'string')
      .filter((v) => UUID.test(v))

    const window = {
      from: parseInstant(body['window_from']),
      to: parseInstant(body['window_to']),
    }
    const derivedAt = parseInstant(body['derived_at'])
    if (!window.from || !window.to || !derivedAt) {
      return c.html(<ImportKindPage kind={importKind('trips')!} error="Fjerninga mangla tidsrommet til eksporten" />, 422)
    }
    if (ids.length === 0) {
      return c.html(<ImportKindPage kind={importKind('trips')!} error="Fjerninga nemnde ingen turar" />, 422)
    }

    const result = await applyTripPrune({
      ids,
      window: { from: window.from, to: window.to },
      derivedAt,
    })

    await afterPrune(result.deleted)

    return c.html(<TripPruneResultPage result={result} />)
  },
)

/**
 * What follows a deletion of trips, from the prune route or a confirmed import that
 * opted in. A prune is a change like any other, and the one that matters most to the
 * receivers: a phantom future leg is exactly what bartenderen and msge.no's /tog would
 * be advertising as the next train. And a deletion rewrites the past exactly as an
 * insertion does, so the convergence watcher recomputes in full.
 */
async function afterPrune(deleted: number): Promise<void> {
  await notifyTripsChanged(deleted)
  await notifyMsgeChanged('tog', deleted)
  try {
    await runConvergenceWatch({ recompute: true })
  } catch (e) {
    logger.error(e, 'Convergence watch failed after trip prune')
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** An ISO instant from a form field, or null. Never a partial or shifted date. */
function parseInstant(value: unknown): Date | null {
  if (typeof value !== 'string') return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

// viaduct.world GPX export → the line each trip drew, and viaduct's station waypoints.
// Its own upload, separate from the CSV: the two are different files, and neither import
// writes the other's tables. The GPX is the complete set, so this one replaces rather
// than merges. No webhook: nothing downstream reads track geometry yet. See ADR 0070.
const tripTracksImport = async (c: Context) => {
    const body = await importBody(c, 'trip-tracks')
    if (!body) return fail(c, 'trip-tracks', EXPIRED)
    const file = body['file']
    if (!file || typeof file === 'string') {
      return fail(c, 'trip-tracks', "Inga fil lasta opp")
    }
    let text: string
    try {
      text = await (file as File).text()
    } catch {
      return fail(c, 'trip-tracks', "Kunne ikkje lese fila")
    }

    let report
    try {
      report = await importTripTracks(parseViaductGpx(text))
    } catch (e) {
      return fail(c, 'trip-tracks', e instanceof Error ? e.message : String(e))
    }
    await recordImportRun('trip-tracks', { ok: true, summary: `${report.tracksInFile} ruter, ${report.unmatched.length} utan tur` })
    return c.html(<TripTrackImportResultPage report={report} preview={previewOf(c)} />)
}
app.post('/import/trip-tracks', bodyLimit({ maxSize: 50 * 1024 * 1024 }), tripTracksImport)

// StoryGraph library export → read dates that fill BookWyrm's gaps. An upload for the
// same reason as the others here: StoryGraph has no API, and sidetal's scrape covers the
// reading journal, not the library. Rendered rather than redirected, like the trips
// import: the conflicts and unmatched books are the report. See ADR 0063.
const storygraphImport = async (c: Context) => {
    const body = await importBody(c, 'storygraph')
    if (!body) return fail(c, 'storygraph', EXPIRED)
    const file = body['file']
    if (!file || typeof file === 'string') {
      return fail(c, 'storygraph', "Inga fil lasta opp")
    }
    const actorInput = typeof body['actor'] === 'string' ? body['actor'].trim() : ''
    if (!actorInput) {
      return fail(c, 'storygraph', "Skriv kva BookWyrm-konto lesingane høyrer til")
    }

    let text: string
    try {
      text = await (file as File).text()
    } catch {
      return fail(c, 'storygraph', "Kunne ikkje lese fila")
    }

    let rows
    try {
      rows = parseStorygraphCsv(text)
    } catch (e) {
      return fail(c, 'storygraph', e instanceof Error ? e.message : String(e))
    }

    // The same resolution the reading tools use for actor_handle, so the rows are keyed
    // on exactly the ap id loadCollapsedBooks is later called with.
    const actor = actorInput.startsWith('http')
      ? { apId: actorInput }
      : await resolveActorByHandle(actorInput)
    if (!actor) {
      return fail(c, 'storygraph', `Fann ikkje kontoen: ${actorInput}`)
    }

    const report = await importStorygraphReads(rows, actor.apId)
    await recordImportRun('storygraph', { ok: true, summary: `${report.booksMatched} bøker kopla, ${report.conflicts.length} konfliktar` })
    return c.html(<StorygraphImportResultPage report={report} preview={previewOf(c)} />)
}
app.post('/import/storygraph', bodyLimit({ maxSize: 25 * 1024 * 1024 }), storygraphImport)

// LinkedIn monthly analytics export. An upload rather than a watched directory:
// the file is produced by hand on Markus' laptop once a month, so the browser he
// exported it in is where it already is, and docker-compose deliberately uses
// named volumes with no bind mount for the app to watch. See ADR 0033.
const linkedinImport = async (c: Context) => {
    const body = await importBody(c, 'linkedin')
    if (!body) return fail(c, 'linkedin', EXPIRED)
    const file = body['file']
    if (!file || typeof file === 'string') {
      return fail(c, 'linkedin', "Inga fil lasta opp")
    }

    // arrayBuffer(), not text(): an .xlsx is a zip, and decoding it as UTF-8
    // would corrupt it before the parser ever saw it.
    let bytes: ArrayBuffer
    try {
      bytes = await (file as File).arrayBuffer()
    } catch {
      return fail(c, 'linkedin', "Kunne ikkje lese fila")
    }

    let parsed
    try {
      parsed = await parseLinkedinExport(bytes)
    } catch (e) {
      return fail(c, 'linkedin', e instanceof Error ? e.message : String(e))
    }

    const result = await importLinkedinMetrics(parsed)
    logger.info({ ...result }, 'LinkedIn metrics import complete')

    const params = new URLSearchParams({
      actor: `Eksport datert ${result.exportDate}`,
      total: String(result.total),
      imported: String(result.inserted),
      skipped: String(result.skipped),
      errorCount: '0',
    })
    params.set('kind', 'linkedin')
    const preview = previewOf(c)
    if (preview) {
      return c.html(<ImportResultPage kind="linkedin" actor={params.get('actor') ?? ''} preview={preview}
        result={{ total: result.total, imported: result.inserted, skipped: result.skipped, errors: [] }} />)
    }
    await recordImportRun('linkedin', { ok: true, summary: `${params.get('imported')} importerte, ${params.get('skipped')} fanst frå før` })
    return c.redirect(`/admin/import/result?${params}`)
}
app.post('/import/linkedin', bodyLimit({ maxSize: 25 * 1024 * 1024 }), linkedinImport)

// YouTube watch history. An upload rather than a sync: there is no API to poll, only a
// file exported by hand — same reasoning as the LinkedIn analytics import above.
//
// The limit is generous enough for the full ~46 MB archive, but the page says plainly
// that the command line is the better path for it: this handler parses inside the SERVER
// process, so a file big enough to exhaust the heap takes the server down with it, where
// `npm run import-youtube-watches` only loses its own process. This form is for the
// incremental exports that follow the first one.
const youtubeImport = async (c: Context) => {
    const body = await importBody(c, 'youtube')
    if (!body) return fail(c, 'youtube', EXPIRED)
    const file = body['file']
    if (!file || typeof file === 'string') {
      return fail(c, 'youtube', "Inga fil lasta opp")
    }
    const trimmed = (v: unknown) => {
      const s = typeof v === 'string' ? v.trim() : ''
      return s === '' ? undefined : s
    }

    let text: string
    try {
      text = await (file as File).text()
    } catch {
      return fail(c, 'youtube', "Kunne ikkje lese fila")
    }

    let entries: unknown
    try {
      entries = JSON.parse(text)
    } catch (e) {
      return fail(c, 'youtube', `Ikkje gyldig JSON: ${e instanceof Error ? e.message : String(e)}`)
    }
    if (!Array.isArray(entries)) {
      return fail(c, 'youtube', "Venta ei JSON-liste med visningar")
    }

    const { total, rows, problems, normalisations } = parseYoutubeWatchHistory(entries, {
      defaultAccount: trimmed(body['account']),
      defaultSource: trimmed(body['source']),
    })

    const result = await importYoutubeWatches(rows)
    logger.info(
      { ...result, failed: result.failed.length, problems: problems.length, normalisations: normalisations.length },
      'YouTube watch import complete (admin upload)',
    )

    // /tuben is ~96k watch events rendered as a hub, five sub-pages and one page per
    // year, and its poller opens with a single fingerprint call that returns early
    // when nothing moved. An import that inserted rows moves that fingerprint, so
    // this wake turns into a real rebuild; one that inserted nothing never gets sent.
    await notifyMsgeChanged('tuben', result.inserted)
    await recordImportRun('youtube', { ok: true, summary: `${result.inserted} nye visningar` })

    // Rendered rather than redirected, unlike the other importers: the problem,
    // normalisation and refusal lists are the substance of this report and will not
    // survive a query string. Re-POSTing on refresh is harmless here — the import is
    // idempotent, so a resubmit inserts zero.
    return c.html(
      <YoutubeImportResultPage
        preview={previewOf(c)}
        total={total}
        parsed={rows.length}
        inserted={result.inserted}
        skipped={result.skipped}
        problems={problems}
        normalisations={normalisations}
        failed={result.failed}
      />,
    )
}
app.post('/import/youtube', bodyLimit({ maxSize: 64 * 1024 * 1024 }), youtubeImport)

// TikTok archive → @<username>@tiktok.com and one post per video or photo post. The file
// is built on the Mac by `npm run build-tiktok-archive`; TikTok's own export never reaches
// this server. Nothing here dials tiktok.com or stores a file, so every effect is in this
// database and it previews. Rendered rather than redirected: the posts it could not read
// are the report. See ADR 0078.
const tiktokImport = async (c: Context) => {
    const body = await importBody(c, 'tiktok')
    if (!body) return fail(c, 'tiktok', EXPIRED)
    const file = body['file']
    if (!file || typeof file === 'string') {
      return fail(c, 'tiktok', "Inga fil lasta opp")
    }
    let text: string
    try {
      text = await (file as File).text()
    } catch {
      return fail(c, 'tiktok', "Kunne ikkje lese fila")
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch (e) {
      return fail(c, 'tiktok', `Ikkje gyldig JSON: ${e instanceof Error ? e.message : String(e)}`)
    }
    let plan
    try {
      plan = planTiktokArchive(parsed)
    } catch (e) {
      return fail(c, 'tiktok', e instanceof Error ? e.message : String(e))
    }

    const report = await importTiktokArchive(plan)
    await recordImportRun('tiktok', { ok: true, summary: `${report.inserted} nye, ${report.updated} oppdaterte innlegg` })
    return c.html(<TiktokImportResultPage plan={plan} report={report} preview={previewOf(c)} />)
}
app.post('/import/tiktok', bodyLimit({ maxSize: 25 * 1024 * 1024 }), tiktokImport)

app.post('/import/crawl', async (c) => {
  const body = await c.req.parseBody()
  const handle = (body['handle'] as string | undefined)?.trim()
  if (!handle) return fail(c, 'crawl', "Aktøren må fyllast ut")

  const actor = await resolveActorByHandle(handle)
  if (!actor) {
    return fail(c, 'crawl', `Fann ikkje aktøren: ${handle}`)
  }

  let items: unknown[]
  try {
    items = await crawlOutbox(actor.apId)
  } catch (e) {
    return fail(c, 'crawl', `Hentinga av utboksen feila: ${e}`)
  }

  const result = await processActivityBatch(items, (n) => {
    logger.info({ n, total: items.length }, 'Outbox import progress')
  })

  const params = new URLSearchParams({
    actor: handle,
    total: String(result.total),
    imported: String(result.imported),
    skipped: String(result.skipped),
    errorCount: String(result.errors.length),
  })
  params.set('kind', 'crawl')
  await recordImportRun('crawl', { ok: true, summary: `${params.get('imported')} importerte, ${params.get('skipped')} fanst frå før` })
  return c.redirect(`/admin/import/result?${params}`)
})

app.post('/import/reprocess', async (c) => {
  const result = await reprocessActivitiesByType(BARE_OBJECT_TYPES, (n) => {
    logger.info({ n }, 'Reprocess progress')
  })
  const params = new URLSearchParams({
    actor: 'Lagra nakne objekt',
    total: String(result.total),
    imported: String(result.imported),
    skipped: String(result.skipped),
    errorCount: String(result.errors.length),
  })
  params.set('kind', 'reprocess')
  await recordImportRun('reprocess', { ok: true, summary: `${params.get('imported')} importerte, ${params.get('skipped')} fanst frå før` })
  return c.redirect(`/admin/import/result?${params}`)
})

// Rebuild what stored NeoDB marks should have produced: post text, mark-store rows, and
// the catalogue entries get_watched reads. Nothing is re-marked on NeoDB and no post is
// re-federated, so this is safe to press repeatedly.
app.post('/import/repair-neodb', async (c) => {
  const r = await repairNeodbIngest({ force: true })
  const summary = r
    ? `${r.postsRepaired} postar fekk tekst att, ${r.postsRefetched} henta på nytt, ${r.marksUpserted} merke prosesserte, ${r.watchDatesFilled} datoar fylte, ${r.unknownDatesDecoded} ukjende datoar dekoda, ${r.itemsSkipped} alt beriga`
    : 'ingenting å gjere'

  const params = new URLSearchParams({
    actor: summary,
    total: String((r?.itemsEnriched ?? 0) + (r?.itemsFailed ?? 0) + (r?.itemsSkipped ?? 0)),
    imported: String(r?.itemsEnriched ?? 0),
    skipped: String(r?.itemsSkipped ?? 0),
    errorCount: String(r?.itemsFailed ?? 0),
  })
  params.set('kind', 'repair-neodb')
  await recordImportRun('repair-neodb', { ok: true, summary: `${params.get('imported')} importerte, ${params.get('skipped')} fanst frå før` })
  return c.redirect(`/admin/import/result?${params}`)
})

app.get('/import/result', async (c) => {
  const actor = c.req.query('actor') ?? ''
  const kind = c.req.query('kind') ?? 'archive'
  const result = {
    total: Number(c.req.query('total') ?? '0'),
    imported: Number(c.req.query('imported') ?? '0'),
    skipped: Number(c.req.query('skipped') ?? '0'),
    errors: Number(c.req.query('errorCount') ?? '0') > 0
      ? [`${c.req.query('errorCount')} feil, sjå serverloggen for detaljar`]
      : [],
  }
  const follow = kind === 'crawl' ? await crawledFollowState(actor) : undefined
  return c.html(<ImportResultPage result={result} actor={actor} kind={kind} follow={follow} />)
})

/**
 * Whether the actor whose outbox was just read is followed, from the database alone. The
 * crawl stored the actor, so no request leaves this box to draw the button.
 */
async function crawledFollowState(handle: string) {
  const h = `@${handle.trim().replace(/^@/, '')}`.toLowerCase()
  if (!/^@[^@]+@[^@]+$/.test(h)) return undefined
  const [row] = await getDb()
    .select({ apId: actors.apId, handle: actors.handle, status: follows.status })
    .from(actors)
    .leftJoin(follows, eq(follows.actorApId, actors.apId))
    .where(sql`lower(${actors.handle}) = ${h}`)
    .limit(1)
  return row ? { handle: row.handle ?? h, actorApId: row.apId, status: row.status ?? null } : undefined
}

// --- Dry run (ADR 0073) -------------------------------------------------------------

/**
 * How a file import is being run. A preview runs the handler inside `dryRun` with the
 * upload it was given; a confirm runs it for real on the upload the preview stashed.
 * Keyed on the request, so nothing leaks between two in flight.
 */
interface ImportMode {
  body: FormBody
  preview?: { token: string; kind: string }
  /** Confirm only: the ids the preview listed as missing, and whether to remove them. */
  pruneIds?: string[]
  prune?: boolean
}
const importModes = new WeakMap<Request, ImportMode>()

const EXPIRED = 'Førehandsvisinga har gått ut eller er alt brukt. Last opp fila på nytt.'

const previewOf = (c: Context) => importModes.get(c.req.raw)?.preview

/**
 * The upload a file-import handler works on: the preview's, the stashed one named by a
 * confirm's token, or the request's own (a direct POST, as before dry run existed).
 * Null when a token names nothing: expired, used, or for another import.
 */
async function importBody(c: Context, kind: string): Promise<FormBody | null> {
  const mode = importModes.get(c.req.raw)
  if (mode) return mode.body
  const body = (await c.req.parseBody()) as FormBody
  const token = typeof body['token'] === 'string' ? body['token'] : ''
  if (!token) return body
  const pending = takeUpload(token, kind)
  if (!pending) return null
  importModes.set(c.req.raw, { body: pending.body, pruneIds: pending.pruneIds, prune: body['prune'] === '1' })
  return pending.body
}

const PREVIEWABLE: Record<string, (c: Context) => Promise<Response>> = {
  trips: tripsImport,
  'trip-tracks': tripTracksImport,
  storygraph: storygraphImport,
  linkedin: linkedinImport,
  youtube: youtubeImport,
  tiktok: tiktokImport,
}

// The preview: the same handler, inside a transaction that is always rolled back, so the
// page shows exactly what the import would do. Only for imports whose every effect is in
// this database; the Mastodon archive fetches and queues, and keeps its one step.
app.post('/import/:kind/preview', bodyLimit({ maxSize: 64 * 1024 * 1024 }), async (c) => {
  const kind = c.req.param('kind')
  const handler = PREVIEWABLE[kind]
  if (!handler) return c.notFound()
  const body = (await c.req.parseBody()) as FormBody
  const token = stashUpload(kind, body)
  importModes.set(c.req.raw, { body, preview: { token, kind } })
  return dryRun(() => handler(c))
})

// After /import/result, so that path is never read as an import's name.
app.get('/import/:kind', (c) => {
  const kind = importKind(c.req.param('kind'))
  return kind ? c.html(<ImportKindPage kind={kind} />) : c.notFound()
})

export { app as adminRouter }
