/** @jsxImportSource hono/jsx */
import type { FC } from 'hono/jsx'
import {
  CategoryPage, Section, Row, More, Field, Select, nnDate, nf, statusLabel,
  type CategoryPageProps, type BadgeDef,
} from './kit.js'
import type { BookRow, WatchedRow, OtherRow, GigRow, ScrobbleRow, YoutubeRow, Page } from '../media-query.js'
import type { TheatreVisit } from '../../mcp/tools/theatre.js'
import type { QueryParams } from './ui.js'
import type { getVinylPlays, getVinylCandidates } from '../../mcp/tools/vinyl-plays.js'
import { toOsloWallTime } from '../../lib/oslo-time.js'
import { pickedValue } from '../vinyl-admin.js'
import { WIDEN_STEPS, type PlayDetail } from '../../lib/vinyl-play-store.js'

// The media tabs of Lesing, Sjåing and Musikk. Same queries and the same POST
// endpoints as the old /admin/media page; rows instead of tables (ADR 0073).

/** What every tab view gets: the page frame, plus the request's query for paging. */
export type TabCtx = Omit<CategoryPageProps, 'help' | 'search' | 'lead' | 'filters' | 'filtersActive'> & {
  q: Record<string, string | undefined>
}

const params = (ctx: TabCtx): QueryParams => {
  const { page: _page, notice: _n, ...rest } = ctx.q
  return { ...rest, tab: ctx.tab.id }
}

const remaining = (d: Page<unknown>) => Math.max(0, d.total - (d.page + 1) * d.rows.length)

/** Enrichment health as a badge, the four states EnrichBadge always had. */
function enrichBadge(enrichedAt: Date | null, fetchError: string | null, attempts: number | null): BadgeDef {
  const n = attempts ?? 0
  if (enrichedAt && !fetchError) return ['Beriga', 'green']
  if (enrichedAt && fetchError) return [`Utdatert · ${n}`, 'yellow', fetchError]
  if (fetchError) return [`Feila · ${n}`, 'red', fetchError]
  return ['Ventar', 'blue']
}

const HEALTH: Array<[string, string]> = [['', 'Alle'], ['failed', 'Feila eller aldri beriga'], ['ok', 'Beriga']]
const HIDDEN: Array<[string, string]> = [['', 'Synlege og skjulte'], ['only', 'Berre skjulte']]

const join = (...parts: Array<string | null | undefined | false>) => parts.filter(Boolean).join(' · ')

// --- Bøker -----------------------------------------------------------------------

export const BooksView: FC<{ ctx: TabCtx; data: Page<BookRow>; actors: string[]; actor?: string }> = ({ ctx, data, actors, actor }) => {
  const q = ctx.q
  return (
    <CategoryPage {...ctx}
      search={{ name: 'title', value: q.title, placeholder: 'Tittel' }}
      help={<>Hylle og lesedatoar kjem frå BookWyrm-innlegga. «Skjul» stoppar at boka blir servert frå MCP og REST. Ho blir ikkje sletta.</>}
      filtersActive={Boolean(q.author || q.format || q.shelf || q.hidden || q.sort)}
      filters={<>
        <Field label="Forfattar"><input name="author" value={q.author ?? ''} /></Field>
        <Field label="Format"><input name="format" value={q.format ?? ''} /></Field>
        <Field label="Hylle"><Select name="shelf" value={q.shelf} options={[['', 'Alle'], ['reading', 'Les no'], ['read', 'Lese'], ['to-read', 'Vil lese']]} /></Field>
        <Field label="Sortering"><Select name="sort" value={q.sort} options={[['', 'Sist lese'], ['enriched', 'Sist beriga']]} /></Field>
        <Field label="Skjulte"><Select name="hidden" value={q.hidden} options={HIDDEN} /></Field>
        {actors.length > 1 && <Field label="Konto"><Select name="actor" value={actor} options={actors.map((a) => [a, a])} /></Field>}
      </>}
    >
      {actors.length === 0 && (
        <div class="notice">BOOKWYRM_ACTORS er ikkje sett, så hylle og lesedatoar kan ikkje reknast ut.</div>
      )}
      <Section isEmpty={data.rows.length === 0} empty="Ingen bøker. Dei kjem når BookWyrm-kontoen blir følgd."
        more={<More base={ctx.cat.href} params={params(ctx)} page={data.page} hasMore={data.hasMore} remaining={remaining(data)} />}>
        {data.rows.map((b) => {
          const badges: BadgeDef[] = []
          const shelf = statusLabel(b.shelf, 'book')
          if (shelf) badges.push([shelf, 'blue'])
          if (!b.fetchedAt) badges.push(['Ikkje beriga', 'grey'])
          return (
            <Row withCover cover={b.coverUrl} title={b.title ?? '—'} titleText={b.title ?? ''} href={b.bookUrl}
              sub={join(b.author, b.pages ? `${b.pages} s.` : null,
                b.finished ? `lese ${nnDate(b.finished)}` : b.started ? `byrja ${nnDate(b.started)}` : null,
                b.rating ? `★ ${b.rating}` : null, b.series)}
              badges={badges} hidden={Boolean(b.hiddenAt)}
              menu={{ kind: 'book', id: b.id, hidden: Boolean(b.hiddenAt), source: b.bookUrl, returnTo: ctx.returnTo }} />
          )
        })}
      </Section>
    </CategoryPage>
  )
}

// --- Film og TV ------------------------------------------------------------------

export const WatchedView: FC<{ ctx: TabCtx; data: Page<WatchedRow> }> = ({ ctx, data }) => {
  const q = ctx.q
  return (
    <CategoryPage {...ctx}
      search={{ name: 'title', value: q.title, placeholder: 'Tittel' }}
      help={<>Éi rad per visning, så ein film sett to gonger står to gonger. «Dato ukjend» er merke datert 2000-01-01 på minreol (ADR 0060).</>}
      filtersActive={Boolean(q.director || q.comment || q.from || q.to || q.category || q.health || q.hidden || q.sort || q.showDeleted || q.undated)}
      filters={<>
        <Field label="Regissør"><input name="director" value={q.director ?? ''} /></Field>
        <Field label="Notat"><input name="comment" value={q.comment ?? ''} placeholder="t.d. kino" /></Field>
        <Field label="Frå"><input name="from" type="date" value={q.from ?? ''} /></Field>
        <Field label="Til"><input name="to" type="date" value={q.to ?? ''} /></Field>
        <Field label="Type"><Select name="category" value={q.category} options={[['', 'Film og TV'], ['movie', 'Berre film'], ['tv', 'Berre TV']]} /></Field>
        <Field label="Berikning"><Select name="health" value={q.health} options={HEALTH} /></Field>
        <Field label="Skjulte"><Select name="hidden" value={q.hidden} options={HIDDEN} /></Field>
        <Field label="Sortering"><Select name="sort" value={q.sort} options={[['', 'Sist sett'], ['enriched', 'Sist beriga']]} /></Field>
        <label class="field check"><input type="checkbox" name="showDeleted" value="1" checked={Boolean(q.showDeleted)} /><span>Vis sletta</span></label>
        <label class="field check"><input type="checkbox" name="undated" value="1" checked={Boolean(q.undated)} /><span>Berre ukjend dato</span></label>
      </>}
    >
      <Section isEmpty={data.rows.length === 0} empty="Ingen visningar med dette filteret."
        more={<More base={ctx.cat.href} params={params(ctx)} page={data.page} hasMore={data.hasMore} remaining={remaining(data)} />}>
        {data.rows.map((r) => {
          const badges: BadgeDef[] = []
          const st = statusLabel(r.status, r.category)
          if (st) badges.push([st, 'blue'])
          if (r.deletedAt) badges.push(['Sletta', 'red'])
          if (r.watchedDateUnknown) badges.push(['Dato ukjend', 'grey', `merka ${nnDate(r.publishedAt)}`])
          badges.push(enrichBadge(r.enrichedAt, r.fetchError, r.fetchAttempts))
          return (
            <Row withCover cover={r.coverUrl} title={r.title ?? '—'} titleText={r.title ?? ''} href={r.markUrl ?? r.itemUrl}
              sub={join(r.category === 'tv' ? 'TV' : r.category === 'movie' ? 'Film' : r.itemType,
                r.year ? String(r.year) : null,
                r.watchedDateUnknown ? null : `sett ${nnDate(r.watchedAt ?? r.publishedAt)}`, r.comment)}
              badges={badges} hidden={Boolean(r.hiddenAt)}
              menu={{ kind: 'catalogUrl', id: r.itemUrl, hidden: Boolean(r.hiddenAt), source: r.itemUrl, returnTo: ctx.returnTo }} />
          )
        })}
      </Section>
    </CategoryPage>
  )
}

// --- Spel, Album, Podkastar, Heile katalogen --------------------------------------

const CATEGORY_LABEL: Record<string, string> = {
  game: 'Spel', music: 'Album', podcast: 'Podkast', book: 'Bok', performance: 'Teater', movie: 'Film', tv: 'TV',
}

export const CatalogueView: FC<{
  ctx: TabCtx
  data: Page<OtherRow>
  /** Fixed NeoDB category for Spel/Album/Podkastar; undefined for the whole catalogue. */
  fixedCategory?: string
  categories: string[]
  empty: string
}> = ({ ctx, data, fixedCategory, categories, empty }) => {
  const q = ctx.q
  return (
    <CategoryPage {...ctx}
      search={{ name: 'title', value: q.title, placeholder: 'Tittel' }}
      help={fixedCategory
        ? <>Katalogoppføringar frå NeoDB-merke i denne kategorien. «Berik på nytt» hentar metadata for éi oppføring.</>
        : <>Alt frå NeoDB unnateke film og TV, med feila berikingar. «Prøv alle feila på nytt» tek opptil 50 om gongen.</>}
      filtersActive={Boolean((!fixedCategory && q.category) || q.health || q.hidden || q.sort)}
      filters={<>
        {!fixedCategory && (
          <Field label="Kategori">
            <Select name="category" value={q.category}
              options={[['', 'Alt utanom film og TV'], ...categories.filter((c) => c !== 'movie' && c !== 'tv')
                .map((c): [string, string] => [c, CATEGORY_LABEL[c] ?? c])]} />
          </Field>
        )}
        <Field label="Berikning"><Select name="health" value={q.health} options={HEALTH} /></Field>
        <Field label="Skjulte"><Select name="hidden" value={q.hidden} options={HIDDEN} /></Field>
        <Field label="Sortering"><Select name="sort" value={q.sort} options={[['', 'Sist beriga'], ['watched', 'Sist merka']]} /></Field>
      </>}
    >
      {!fixedCategory && (
        <form method="post" action="/admin/media/retry-failed">
          <input type="hidden" name="return" value={ctx.returnTo} />
          <button type="submit" class="btn-ghost">Prøv alle feila på nytt</button>
        </form>
      )}
      <Section isEmpty={data.rows.length === 0} empty={empty}
        more={<More base={ctx.cat.href} params={params(ctx)} page={data.page} hasMore={data.hasMore} remaining={remaining(data)} />}>
        {data.rows.map((r) => {
          const badges: BadgeDef[] = [enrichBadge(r.enrichedAt, r.fetchError, r.fetchAttempts)]
          if (r.bookwyrmBookUrl) badges.push(['BookWyrm', 'blue'])
          return (
            <Row withCover cover={r.coverUrl} title={r.displayTitle ?? r.title ?? '—'} titleText={r.displayTitle ?? r.title ?? ''}
              href={r.itemUrl}
              sub={join(fixedCategory ? null : (CATEGORY_LABEL[r.category ?? ''] ?? r.category ?? 'ukjend kategori'),
                r.year ? String(r.year) : null,
                `${nf(r.markCount)} merke`,
                r.latestAt ? `sist ${nnDate(r.latestAt)}` : null)}
              badges={badges} hidden={Boolean(r.hiddenAt)}
              menu={{ kind: 'catalog', id: r.id, hidden: Boolean(r.hiddenAt), source: r.itemUrl, returnTo: ctx.returnTo }} />
          )
        })}
      </Section>
    </CategoryPage>
  )
}

// --- Konsertar ---------------------------------------------------------------------

export const GigsView: FC<{ ctx: TabCtx; data: Page<GigRow>; cities: string[] }> = ({ ctx, data, cities }) => {
  const q = ctx.q
  return (
    <CategoryPage {...ctx}
      search={{ name: 'q', value: q.q, placeholder: 'Artist, stad eller tittel' }}
      help={<>Konsertar frå Gigowl, sorterte på konsertdatoen, ikkje på når dei vart logga. «Utleidd» tyder at RSVP-en er lesen ut av den genererte opningssetninga, ikkje publisert som data.</>}
      filtersActive={Boolean(q.city || q.health || q.hidden || q.sort)}
      filters={<>
        <Field label="By"><Select name="city" value={q.city} options={[['', 'Kvar som helst'], ...cities.map((c): [string, string] => [c, c])]} /></Field>
        <Field label="Berikning"><Select name="health" value={q.health} options={HEALTH} /></Field>
        <Field label="Skjulte"><Select name="hidden" value={q.hidden} options={HIDDEN} /></Field>
        <Field label="Sortering"><Select name="sort" value={q.sort} options={[['', 'Konsertdato'], ['enriched', 'Sist beriga']]} /></Field>
      </>}
    >
      <form method="post" action="/admin/media/retry-failed-gigs">
        <input type="hidden" name="return" value={ctx.returnTo} />
        <button type="submit" class="btn-ghost">Prøv alle feila konsertar på nytt</button>
      </form>
      <Section isEmpty={data.rows.length === 0} empty="Ingen konsertar med dette filteret."
        more={<More base={ctx.cat.href} params={params(ctx)} page={data.page} hasMore={data.hasMore} remaining={remaining(data)} />}>
        {data.rows.map((r) => {
          const badges: BadgeDef[] = []
          const st = statusLabel(r.rsvpStatus)
          if (st) badges.push([st, 'blue'])
          if (r.statusSource === 'template') badges.push(['Utleidd', 'grey', 'Lesen ut av opningssetninga, ikkje publisert som data'])
          if (r.concertStatus && r.concertStatus !== 'scheduled' && r.concertStatus !== 'completed') badges.push([r.concertStatus, 'red'])
          badges.push(enrichBadge(r.enrichedAt, r.fetchError, r.fetchAttempts))
          return (
            <Row title={r.title ?? r.concertUrl} titleText={r.title ?? ''} href={r.concertUrl}
              sub={join(r.gigDate ? nnDate(r.gigDate) : null, r.venueName, r.venueCity,
                r.songCount != null ? `${r.songCount} songar` : null)}
              badges={badges} hidden={Boolean(r.hiddenAt)}
              menu={{ kind: 'gig', id: r.id, hidden: Boolean(r.hiddenAt), source: r.concertUrl, returnTo: ctx.returnTo }} />
          )
        })}
      </Section>
    </CategoryPage>
  )
}

// --- Teater ------------------------------------------------------------------------

const names = (xs: string[]) => (xs.length ? xs.join(', ') : null)

export const TheatreView: FC<{ ctx: TabCtx; data: Page<TheatreVisit> }> = ({ ctx, data }) => {
  const q = ctx.q
  return (
    <CategoryPage {...ctx}
      search={{ name: 'q', value: q.q, placeholder: 'Tittel, omtale eller kommentar' }}
      help={<>Kvar rad er eit merke, så ei ikkje-beriga framsyning er framleis ein kveld i teateret. Ønskjelista er ute med mindre du vel ho.</>}
      filtersActive={Boolean(q.troupe || q.person || q.status)}
      filters={<>
        <Field label="Kompani"><input name="troupe" value={q.troupe ?? ''} /></Field>
        <Field label="Medverkande"><input name="person" value={q.person ?? ''} /></Field>
        <Field label="Status"><Select name="status" value={q.status}
          options={[['', 'Sett (utan ønskjeliste)'], ['complete', 'Fullført'], ['progress', 'Pågår'], ['dropped', 'Avbrote'], ['wishlist', 'Vil sjå']]} /></Field>
      </>}
    >
      <Section isEmpty={data.rows.length === 0} empty="Ingen teaterbesøk med dette filteret."
        more={<More base={ctx.cat.href} params={params(ctx)} page={data.page} hasMore={data.hasMore} remaining={remaining(data)} />}>
        {data.rows.map((r) => {
          const badges: BadgeDef[] = []
          const st = statusLabel(r.status, 'performance')
          if (st) badges.push([st, 'blue'])
          if (r.item_type === 'PerformanceProduction') badges.push(['Oppsetjing', 'blue', 'Merka mot éi oppsetjing, ikkje stykket'])
          if (r.seen_date_unknown) badges.push(['Dato ukjend', 'grey'])
          badges.push(r.enriched
            ? r.fetch_error ? ['Tittel ventar', 'yellow', r.fetch_error] : ['Beriga', 'green']
            : ['Ikkje beriga', 'red'])
          return (
            <Row withCover cover={r.cover_url} title={r.title ?? r.item_url} titleText={r.title ?? ''} href={r.item_url}
              sub={join(r.seen_date_unknown ? null : r.seen_at ? nnDate(r.seen_at) : null, names(r.troupe), names(r.venue),
                names(r.playwright.length ? r.playwright : r.orig_creator))}
              badges={badges} hidden={Boolean(r.hidden)}
              menu={{ kind: 'catalogUrl', id: r.item_url, hidden: Boolean(r.hidden), source: r.item_url, returnTo: ctx.returnTo }} />
          )
        })}
      </Section>
    </CategoryPage>
  )
}

// --- Scrobblar ---------------------------------------------------------------------

export const ScrobblesView: FC<{ ctx: TabCtx; data: Page<ScrobbleRow> }> = ({ ctx, data }) => {
  const q = ctx.q
  return (
    <CategoryPage {...ctx}
      search={{ name: 'artist', value: q.artist, placeholder: 'Artist' }}
      help={<>Samla per artist og album. Berre lesing: scrobblar har ingen katalogdata å berike, og ingenting her kan skjulast.</>}
      filtersActive={Boolean(q.album || q.sort)}
      filters={<>
        <Field label="Album"><input name="album" value={q.album ?? ''} /></Field>
        <Field label="Sortering"><Select name="sort" value={q.sort} options={[['', 'Mest spela'], ['recent', 'Sist spela']]} /></Field>
      </>}
    >
      <Section isEmpty={data.rows.length === 0} empty="Ingen scrobblar med dette filteret."
        more={<More base={ctx.cat.href} params={params(ctx)} page={data.page} hasMore={data.hasMore} remaining={remaining(data)} />}>
        {data.rows.map((r) => (
          <Row withCover cover={r.image} title={r.albumName ?? '(utan album)'} sub={join(r.artistName,
            r.lastPlayed ? `sist ${nnDate(r.lastPlayed)}` : null)} metric={nf(r.plays)} />
        ))}
      </Section>
    </CategoryPage>
  )
}

// --- Vinyl ------------------------------------------------------------------------

type VinylPlay = Awaited<ReturnType<typeof getVinylPlays>>['plays'][number]
type VinylFinder = Awaited<ReturnType<typeof getVinylCandidates>> & { fromDay: string; toDay: string; qValue: string }
type VinylCandidate = VinylFinder['candidates'][number]

const VINYL_SOURCE: Record<string, BadgeDef> = {
  scrobble_match: ['Frå scrobblar', 'blue', 'Funne i etterkant i scrobblane'],
  nfc: ['NFC', 'green', 'Logga med eit trykk på klistremerket'],
  manual: ['For hand', 'grey'],
  chat: ['Chat', 'green', 'Starta i chat: spora går til Last.fm når dei er spela'],
  phone: ['Telefon', 'green', 'Starta på telefonsida: spora går til Last.fm når dei er spela'],
}

const NN_TIME = new Intl.DateTimeFormat('nn-NO', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Oslo' })
const vinylWhen = (p: { started_at: string; ended_at: string | null }) => {
  const start = new Date(p.started_at)
  const end = p.ended_at ? `–${NN_TIME.format(new Date(p.ended_at))}` : ''
  return `${nnDate(start)} kl. ${NN_TIME.format(start)}${end}`
}

const vinylDeleteConfirm = (p: VinylPlay) =>
  `return confirm(${JSON.stringify(`Slette avspelinga av ${p.album} (${vinylWhen(p)})? Scrobblane blir verande.`)})`

const CandidateMark: FC<{ c: VinylCandidate; finder: VinylFinder }> = ({ c, finder }) =>
  c.logged_play_id ? null : (
    <form method="post" action="/admin/vinyl/log" class="vinyl-del">
      <input type="hidden" name="artist" value={c.artist} />
      <input type="hidden" name="album" value={c.album} />
      <input type="hidden" name="started_at" value={c.started_at} />
      <input type="hidden" name="ended_at" value={c.ended_at} />
      <input type="hidden" name="source" value="scrobble_match" />
      {c.tekaren_record_copy_id != null && <input type="hidden" name="tekaren_record_copy_id" value={String(c.tekaren_record_copy_id)} />}
      {c.tekaren_record_copy_id != null && <input type="hidden" name="open_play" value="1" />}
      {c.tekaren_record_copy_id != null && c.kind !== 'search' && <input type="hidden" name="auto_attach" value="1" />}
      <input type="hidden" name="return_from" value={finder.fromDay} />
      <input type="hidden" name="return_to" value={finder.toDay} />
      {finder.qValue && <input type="hidden" name="return_q" value={finder.qValue} />}
      <button type="submit" class="r-act">Merk som vinyl</button>
    </form>
  )

/** A tick box for «Slå saman til éi avspeling». It sits in the row and belongs to the merge form below the list. */
const CandidatePick: FC<{ c: VinylCandidate }> = ({ c }) => (
  <label class="vinyl-pick" title="Ta med i samanslåinga">
    <input type="checkbox" name="run" form="vinyl-merge" aria-label={`Slå saman: ${c.album}, ${vinylWhen(c)}`}
      value={pickedValue({
        artist: c.artist, album: c.album, started_at: c.started_at, ended_at: c.ended_at,
        copy: c.tekaren_record_copy_id, play: c.logged_play_id,
      })} />
  </label>
)

const RECORD_FORMAT: Record<string, string> = { lp: 'LP', ten_inch: '10"', single: 'Singel' }

const CANDIDATE_KIND: Record<string, BadgeDef> = {
  album_run: ['Heilt album', 'blue', 'Albumet spela spor etter spor'],
  owned_record: ['Frå hylla', 'accent', 'Spora finst på ei plate du eig i Tekaren'],
  search: ['Søk', 'grey', 'Treff på søket ditt'],
}

function candidateBadges(c: VinylCandidate): BadgeDef[] {
  const out: BadgeDef[] = [CANDIDATE_KIND[c.kind] ?? [c.kind, 'grey']]
  if (c.record_format) out.push([RECORD_FORMAT[c.record_format] ?? c.record_format, 'grey', c.record_title ?? undefined])
  if (c.logged_play_id) out.push(['Logga', 'green', 'Alt logga som vinyl'])
  return out
}

/** «2 av 2 spor», or just the tracks when the copy has no tracklist to count against. */
function candidateSub(c: VinylCandidate): string {
  const tracks = c.track_count === 1 ? c.tracks[0] : `${nf(c.track_count)} spor`
  const of = c.record_track_count ? ` av ${nf(c.record_track_count)}` : ''
  const copy = c.tekaren_record_copy_id != null ? `Tekaren #${c.tekaren_record_copy_id}` : null
  return join(c.artist, vinylWhen(c), c.track_count === 1 ? tracks : `${tracks}${of}`, copy)
}

export const VinylView: FC<{ ctx: TabCtx; plays: VinylPlay[]; now: Date; finder: VinylFinder }> = ({ ctx, plays, now, finder }) => (
  <CategoryPage {...ctx}
    lead={`${nf(plays.length)} ${plays.length === 1 ? 'avspeling' : 'avspelingar'} på platespelaren`}
    help={<>Kva som er spela på vinyl. Last.fm veit ikkje kvar ein scrobble kom frå, så dette er arkivet si eiga liste, ved sida av scrobblane og utan å endre dei (ADR 0079). Skriv artist og album slik Last.fm stavar dei, for det er dei same verdiane Finale-lenkja tek. Tidene er norsk tid. Same artist, album og starttid ein gong til rettar avspelinga i staden for å leggje til ei ny. Talet til høgre er spor spela medan plata gjekk: albumet sine scrobblar, pluss dei du har lagt til, minus dei du har teke ut. Trykk «Opne» på ei avspeling for å sjå scrobblane, sporlista frå Tekaren og forslag til spor Last.fm la under eit anna album eller inkje album (ADR 0082). «Finn moglege avspelingar» listar kvart album spela spor etter spor i tidsrommet (minst fem spor, opp til 25 minutt mellom to spor så ei sidevending passar, og ny avspeling når eitt av dei tre første spora kjem att, så ein reprise lenger ute på plata høyrer til same avspeling). Han listar òg spor frå plater du eig i Tekaren, så ein singel med eitt eller to spor kjem med, og plata sin Tekaren-id blir sett når du merkjer (ADR 0081). Skriv i søkefeltet for å finne alt anna på artist eller spor. Har finnaren delt éi avspeling i to, kryss av bitane og trykk «Slå saman til éi avspeling» (ADR 0083). Det er berre forslag: Last.fm veit ikkje om det var plata, så du merkjer sjølv.</>}
  >
    <a class="btn plate-open" href="/admin/plate">Opne platespelaren: start ei side</a>
    <Section title="Finn moglege avspelingar" id="vinyl-find">
      <form method="get" action={ctx.cat.href} class="vinyl-form vinyl-find-form">
        <input type="hidden" name="tab" value="vinyl" />
        <Field label="Frå"><input type="date" name="from" value={finder.fromDay} /></Field>
        <Field label="Til"><input type="date" name="to" value={finder.toDay} /></Field>
        <Field label="Søk (valfritt)"><input type="search" name="q" value={finder.qValue} placeholder="Artist eller spor" autocapitalize="off" spellcheck={false} /></Field>
        <div class="vinyl-actions"><button type="submit" class="btn-ghost">Finn</button></div>
      </form>
      {finder.tekaren_error && !finder.q && (
        <div class="vinyl-none">Fekk ikkje lese hylla i Tekaren ({finder.tekaren_error}), så berre heile album er med.</div>
      )}
      {finder.candidates.length === 0 && (
        <div class="vinyl-none">{finder.q
          ? `Ingen scrobblar med «${finder.q}» i artist eller spor i dette tidsrommet.`
          : 'Ingen album spela spor etter spor, og ingen spor frå hylla, i dette tidsrommet.'}</div>
      )}
      {finder.candidates.map((c) => (
        <Row title={c.album}
          sub={candidateSub(c)}
          badges={candidateBadges(c)}
          metric={nf(c.track_count)}
          action={<>{finder.candidates.length > 1 && <CandidatePick c={c} />}<CandidateMark c={c} finder={finder} /></>} />
      ))}
      {finder.candidates.length > 1 && (
        <form method="post" action="/admin/vinyl/merge" id="vinyl-merge" class="vinyl-merge">
          <input type="hidden" name="return_from" value={finder.fromDay} />
          <input type="hidden" name="return_to" value={finder.toDay} />
          {finder.qValue && <input type="hidden" name="return_q" value={finder.qValue} />}
          <span class="vinyl-merge-hint">Kryss av forslag av same plate som er delte opp, og slå dei saman.</span>
          <button type="submit" class="btn-ghost">Slå saman til éi avspeling</button>
        </form>
      )}
    </Section>
    <Section title="Logg ei avspeling" id="vinyl-add">
      <form method="post" action="/admin/vinyl/log" class="vinyl-form">
        <Field label="Artist"><input name="artist" required autocapitalize="off" spellcheck={false} /></Field>
        <Field label="Album"><input name="album" required autocapitalize="off" spellcheck={false} /></Field>
        <Field label="Starta"><input type="datetime-local" name="started_at" required value={toOsloWallTime(now)} /></Field>
        <Field label="Slutta (valfritt)"><input type="datetime-local" name="ended_at" /></Field>
        <Field label="Side (valfritt)"><input name="side" maxlength={1} placeholder="Heile plata" /></Field>
        <Field label="Tekaren-id (valfritt)"><input name="tekaren_record_copy_id" inputmode="numeric" /></Field>
        <Field label="Kjelde"><Select name="source" value="manual" options={[['manual', 'For hand'], ['scrobble_match', 'Frå scrobblar'], ['nfc', 'NFC']]} /></Field>
        <Field label="Notat (valfritt)"><input name="note" /></Field>
        <div class="vinyl-actions"><button type="submit">Logg avspelinga</button></div>
      </form>
    </Section>
    <Section title="Avspelingar" id="vinyl-plays" isEmpty={plays.length === 0}
      empty="Ingen avspelingar logga enno. Logg den første over.">
      {plays.map((p) => {
        const badges: BadgeDef[] = [VINYL_SOURCE[p.source] ?? [p.source, 'grey']]
        if (p.side) badges.push([`Side ${p.side}`, 'accent'])
        return (
          <Row title={<a href={`${ctx.cat.href}?tab=vinyl&play=${p.id}`}>{p.album}</a>} titleText={p.album}
            sub={join(p.artist, vinylWhen(p), p.tekaren_record_copy_id != null ? `Tekaren #${p.tekaren_record_copy_id}` : null, p.note)}
            badges={badges} metric={nf(p.scrobble_count ?? 0)}
            action={<>
              <a href={`${ctx.cat.href}?tab=vinyl&play=${p.id}`} class="r-act vinyl-open">Opne</a>
              <form method="post" action="/admin/vinyl/delete" onsubmit={vinylDeleteConfirm(p)} class="vinyl-del">
                <input type="hidden" name="id" value={p.id} />
                <button type="submit" class="r-act r-act-danger">Slett</button>
              </form>
            </>} />
        )
      })}
    </Section>
  </CategoryPage>
)

// --- One vinyl play (ADR 0082) ----------------------------------------------------

const NN_SECONDS = new Intl.DateTimeFormat('nn-NO', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/Oslo' })
const atTime = (iso: string) => NN_SECONDS.format(new Date(iso))
const albumTag = (a: string | null) => a ? `album ${a}` : 'utan album'

const PlayForm: FC<{ action: string; playId: string; ids: string[]; label: string; danger?: boolean; d: PlayDetail; title?: string }> = ({ action, playId, ids, label, danger, d, title }) => (
  <form method="post" action={action} class="vinyl-del">
    <input type="hidden" name="play_id" value={playId} />
    {ids.map((id) => <input type="hidden" name="scrobble_id" value={id} />)}
    <input type="hidden" name="return_widen" value={String(d.attach.widen)} />
    {d.attach.q && <input type="hidden" name="return_pq" value={d.attach.q} />}
    <button type="submit" class={danger ? 'r-act r-act-danger' : 'r-act'} title={title}>{label}</button>
  </form>
)

const TRACKLIST_SOURCE: Record<string, string> = {
  representative: 'Sporlista er frå utgivinga generelt, ikkje frå denne pressinga, og kan skilje seg frå plata. Eit bonusspor kan du leggje til for hand.',
}

export const VinylPlayView: FC<{ ctx: TabCtx; d: PlayDetail }> = ({ ctx, d }) => {
  const p = d.play
  const id = p.id
  const back = `${ctx.cat.href}?tab=vinyl`
  const acceptAll = d.suggestions.filter((s) => s.in_accept_all).map((s) => s.scrobble_id)
  const playHref = (extra: Record<string, string>) => `${ctx.cat.href}?${new URLSearchParams({ tab: 'vinyl', play: id, ...extra })}`
  return (
    <CategoryPage {...ctx}
      lead={`${p.albumName} · ${p.artistName}`}
      help={<>Scrobblane som utgjer avspelinga. Albumet sine scrobblar medan plata gjekk er med av seg sjølv. Spor Last.fm la under eit anna album eller inkje album kan du leggje til, og ein straum av same albumet kan du ta ut. Scrobblane blir aldri endra: arkivet hugsar berre kva som høyrer til avspelinga (ADR 0082). Ein scrobble kan høyre til éi avspeling. Tidene er norsk tid.</>}
    >
      <div class="vinyl-none"><a href={back}>‹ Alle avspelingar</a> · {vinylWhen({ started_at: p.startedAt.toISOString(), ended_at: p.endedAt ? p.endedAt.toISOString() : null })}{p.side ? ` · side ${p.side}` : ''} · {nf(d.scrobble_count)} spor spela</div>

      <Section title="Plata" id="vinyl-record">
        {d.record ? (
          <>
            <Row title={d.record.title}
              sub={join(d.record.artist, RECORD_FORMAT[d.record.format] ?? d.record.format, `Tekaren #${d.record.record_copy_id}`,
                d.tracklist ? d.tracklist.label : null)}
              badges={d.tracklist && d.tracklist.missing.length === 0 ? [['Heil', 'green', 'Alle spora på plata er høyrde']] : []} />
            {d.record.tracklist_source && TRACKLIST_SOURCE[d.record.tracklist_source] && (
              <div class="vinyl-none">{TRACKLIST_SOURCE[d.record.tracklist_source]}</div>
            )}
            {d.tracklist && p.side && !d.tracklist.by_side && (
              <div class="vinyl-none">Sporlista har ikkje sidebokstavar, så heile plata blir rekna.</div>
            )}
            {d.tracklist?.tracks.map((t) => (
              <Row title={`${t.number ?? t.position}. ${t.title}`}
                badges={[t.times === 0 ? ['Ikkje høyrd', 'grey'] : t.times === 1 ? ['Høyrd', 'green'] : [`Høyrd ${t.times} gonger`, 'green']]} />
            ))}
          </>
        ) : (
          <>
            <div class="vinyl-none">{p.tekarenRecordCopyId != null
              ? `Tekaren #${p.tekarenRecordCopyId}, men plata er ikkje å finne på hylla i Tekaren no.`
              : 'Avspelinga er ikkje knytt til ei plate i Tekaren. Vel plata, så får du sporlista og forslag.'}</div>
            {d.copy_choices.map((r) => (
              <Row title={r.title} sub={join(r.artist, RECORD_FORMAT[r.format] ?? r.format, `Tekaren #${r.record_copy_id}`, r.tracks.length ? `${nf(r.tracks.length)} spor` : 'inga sporliste')}
                action={
                  <form method="post" action="/admin/vinyl/copy" class="vinyl-del">
                    <input type="hidden" name="play_id" value={id} />
                    <input type="hidden" name="copy_id" value={String(r.record_copy_id)} />
                    <button type="submit" class="r-act">Vel plata</button>
                  </form>
                } />
            ))}
          </>
        )}
        <form method="post" action="/admin/vinyl/copy" class="vinyl-form">
          <input type="hidden" name="play_id" value={id} />
          <Field label="Tekaren-id"><input name="copy_id" inputmode="numeric" value={p.tekarenRecordCopyId != null ? String(p.tekarenRecordCopyId) : ''} /></Field>
          <div class="vinyl-actions"><button type="submit" class="btn-ghost">Lagre Tekaren-id</button></div>
        </form>
      </Section>

      <Section title="Forslag" id="vinyl-suggest">
        {d.no_suggestions && <div class="vinyl-none">{d.no_suggestions}</div>}
        {!d.no_suggestions && d.suggestions.length === 0 && (
          <div class="vinyl-none">Ingen fleire spor frå plata i nærleiken. Treng du ein som ligg lenger unna, finn han under «Legg til for hand».</div>
        )}
        {acceptAll.length > 1 && (
          <div class="vinyl-none"><PlayForm action="/admin/vinyl/attach" playId={id} ids={acceptAll} d={d} label={`Legg til alle (${acceptAll.length})`} /></div>
        )}
        {d.suggestions.map((s) => {
          const badges: BadgeDef[] = [s.where === 'inside' ? ['I avspelinga', 'blue', 'Mellom spora i avspelinga'] : ['Like ved', 'yellow', 'Utanfor avspelinga. Kan vere ein straum, så du avgjer sjølv']]
          if (s.version) badges.push(['Annan versjon', 'yellow', 'Ein annan innspeling av songen. Du avgjer sjølv'])
          if (s.taken_by) badges.push([`I ${s.taken_by.album}`, 'red', 'Høyrer alt til ei anna avspeling'])
          return (
            <Row title={s.track} sub={join(s.artist, atTime(s.played_at), s.reason)} badges={badges}
              action={s.taken_by ? null : <PlayForm action="/admin/vinyl/attach" playId={id} ids={[s.scrobble_id]} d={d} label="Legg til" />} />
          )
        })}
      </Section>

      <Section title="Scrobblar i avspelinga" id="vinyl-members" isEmpty={d.members.length === 0 && d.excluded.length === 0}
        empty="Ingen scrobblar i avspelinga enno.">
        {d.members.map((m) => {
          const badges: BadgeDef[] = [m.how === 'attached' ? ['Lagd til', 'accent', 'Lagd til for hand'] : ['Albumet', 'grey', 'Med fordi albumet er det same']]
          if (m.missing) badges.push(['Ikkje i arkivet', 'red', 'Scrobblen er ikkje i arkivet lenger, til dømes etter ei endring på Last.fm'])
          return (
            <Row title={m.track} sub={join(m.artist, atTime(m.played_at), albumTag(m.album))} badges={badges}
              action={<PlayForm action="/admin/vinyl/detach" playId={id} ids={[m.scrobble_id]} d={d} danger label={m.how === 'attached' ? 'Fjern' : 'Ta ut'} />} />
          )
        })}
        {d.excluded.map((m) => (
          <Row title={m.track} sub={join(m.artist, atTime(m.played_at), albumTag(m.album))}
            badges={[['Teken ut', 'red', 'Albumet er det same, men du har teke han ut']]}
            action={<form method="post" action="/admin/vinyl/include" class="vinyl-del">
              <input type="hidden" name="play_id" value={id} />
              <input type="hidden" name="scrobble_id" value={m.scrobble_id} />
              <button type="submit" class="r-act">Ta med att</button>
            </form>} />
        ))}
      </Section>

      <Section title="Legg til for hand" id="vinyl-attach">
        <form method="get" action={ctx.cat.href} class="vinyl-form">
          <input type="hidden" name="tab" value="vinyl" />
          <input type="hidden" name="play" value={id} />
          <Field label="Tidsrom">
            <Select name="widen" value={String(d.attach.widen)} options={WIDEN_STEPS.map((m): [string, string] => [String(m), m < 60 ? `${m} minutt kvar veg` : `${m / 60} ${m === 60 ? 'time' : 'timar'} kvar veg`])} />
          </Field>
          <Field label="Søk (valfritt, eit døgn kvar veg)"><input type="search" name="pq" value={d.attach.q} placeholder="Spor eller artist" autocapitalize="off" spellcheck={false} /></Field>
          <div class="vinyl-actions"><button type="submit" class="btn-ghost">Vis</button></div>
        </form>
        {d.attach.rows.length === 0 && <div class="vinyl-none">{d.attach.q ? `Ingen scrobblar med «${d.attach.q}».` : 'Ingen scrobblar i dette tidsrommet.'}</div>}
        {d.attach.rows.map((r) => {
          const badges: BadgeDef[] = []
          if (r.status === 'member') badges.push(['Med', 'green'])
          if (r.taken_by) badges.push([`I ${r.taken_by.album}`, 'red', 'Høyrer alt til ei anna avspeling'])
          return (
            <Row title={r.track} sub={join(r.artist, `${nnDate(new Date(r.played_at))} ${atTime(r.played_at)}`, albumTag(r.album))} badges={badges}
              action={r.status === 'free' ? <PlayForm action="/admin/vinyl/attach" playId={id} ids={[r.scrobble_id]} d={d} label="Legg til" /> : null} />
          )
        })}
        {d.attach.widen < WIDEN_STEPS[WIDEN_STEPS.length - 1] && !d.attach.q && (
          <div class="vinyl-none"><a href={playHref({ widen: String(WIDEN_STEPS[WIDEN_STEPS.indexOf(d.attach.widen as typeof WIDEN_STEPS[number]) + 1] ?? 720) })}>Vid ut tidsrommet</a></div>
        )}
      </Section>
    </CategoryPage>
  )
}

// --- YouTube -----------------------------------------------------------------------

export const YoutubeView: FC<{ ctx: TabCtx; data: Page<YoutubeRow>; accounts: string[] }> = ({ ctx, data, accounts }) => {
  const q = ctx.q
  return (
    <CategoryPage {...ctx}
      search={{ name: 'channel', value: q.channel, placeholder: 'Kanal' }}
      help={<>Samla per kanal og talt i visningar. Importert for hand frå Google Takeout. Sletta og private videoar har ingen kanal og står under «(utan kanal)»: dei er ekte visningar.</>}
      filtersActive={Boolean(q.title || q.account || q.sort)}
      filters={<>
        <Field label="Videotittel"><input name="title" value={q.title ?? ''} /></Field>
        <Field label="Konto"><Select name="account" value={q.account} options={[['', 'Alle kontoar'], ...accounts.map((a): [string, string] => [a, a])]} /></Field>
        <Field label="Sortering"><Select name="sort" value={q.sort} options={[['', 'Mest sett'], ['recent', 'Sist sett']]} /></Field>
      </>}
    >
      <Section isEmpty={data.rows.length === 0} empty="Ingen YouTube-visningar. Importer Takeout-fila under Import."
        more={<More base={ctx.cat.href} params={params(ctx)} page={data.page} hasMore={data.hasMore} remaining={remaining(data)} />}>
        {data.rows.map((r) => (
          <Row title={r.channelName ?? '(utan kanal)'}
            sub={join(`${nf(r.videos)} videoar`, r.lastWatched ? `sist ${r.lastWatched.slice(0, 10)}` : null)}
            metric={nf(r.watches)} />
        ))}
      </Section>
    </CategoryPage>
  )
}
