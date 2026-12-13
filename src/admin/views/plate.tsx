/** @jsxImportSource hono/jsx */
import type { FC } from 'hono/jsx'
import { Layout } from './layout.js'
import { Section, Row } from './kit.js'
import type { SideRecord } from '../../lib/vinyl-side.js'
import type { PlateArtistsQuestion, PlateNow, PlateProposal } from '../plate-admin.js'
import { vinylWhen } from './vinyl-when.js'
import type { VinylPlay } from './media-tabs.js'

// The phone page for the turntable (ADR 0088): tap the side you put on. Server-rendered
// forms only, so it works the same on a phone with nothing but a browser.

export interface PlatePageProps {
  records: SideRecord[]
  q: string
  tekarenError: string | null
  canWrite: boolean
  playing: PlateNow | null
  proposal: PlateProposal | null
  artists?: PlateArtistsQuestion | null
  notice?: string
  /** The latest vinyl plays, so a tap can be seen to have been logged. */
  plays?: Pick<VinylPlay, 'id' | 'album' | 'artist' | 'side' | 'started_at' | 'ended_at' | 'scrobble_count'>[]
  playsError?: string | null
}

const PLAYS_HREF = '/admin/k/musikk?tab=vinyl'
const trackCount = (n: number) => n === 1 ? '1 spor' : `${n} spor`

const SideButtons: FC<{ r: SideRecord; sides: string[]; known: boolean }> = ({ r, sides, known }) => (
  <form method="post" action="/admin/plate/side" class="plate-sides">
    <input type="hidden" name="copy" value={String(r.record_copy_id)} />
    {sides.map((s) => (
      <button type="submit" name="side" value={s} class={known ? 'plate-side' : 'plate-side plate-side-unknown'}
        aria-label={`Start side ${s} av ${r.title}`}
        title={known ? undefined : 'Tekaren veit ikkje kva spor som er på denne sida'}>{s}</button>
    ))}
  </form>
)

export const PlatePage: FC<PlatePageProps> = (p) => (
  <Layout title="Platespelar" back={{ href: '/admin/k/musikk?tab=vinyl', label: 'Vinyl' }} notice={p.notice}>
    <style dangerouslySetInnerHTML={{ __html: PLATE_CSS }} />
    <div class="stack">
      <p class="plate-lead">Trykk på sida du set på. Avspelinga blir logga som vinyl, og kvart spor går til Last.fm når det er ferdig spela.</p>

      {!p.canWrite && (
        <div class="plate-warn" role="alert">Last.fm-skriving er ikkje sett opp (LASTFM_SHARED_SECRET og LASTFM_SESSION_KEY), så knappane loggar ingenting enno.</div>
      )}

      {p.playing && (
        <Section title="Går no">
          <div class="plate-now">
            <div class="plate-now-main">
              <div class="plate-now-title">{p.playing.album}, side {p.playing.side ?? '?'}</div>
              <div class="plate-now-sub">
                {p.playing.track ? `Spelar ${p.playing.track}` : 'Mellom to spor'} · ferdig om lag {p.playing.endsLocal}
              </div>
            </div>
            <form method="post" action="/admin/plate/stop">
              <button type="submit" class="btn-ghost plate-stop">Stopp</button>
            </form>
          </div>
        </Section>
      )}

      {p.proposal && (
        <Section title={`Kva er på side ${p.proposal.side}?`}>
          <div class="plate-proposal">
            <p>Tekaren veit ikkje kva spor som er på kva side av {p.proposal.title}. Framlegg etter speletid:</p>
            <ol>
              {p.proposal.tracks.map((t) => <li value={t.position}>{t.title}</li>)}
            </ol>
            <form method="post" action="/admin/plate/side">
              <input type="hidden" name="copy" value={String(p.proposal.copyId)} />
              <input type="hidden" name="side" value={p.proposal.side} />
              <input type="hidden" name="positions" value={p.proposal.tracks.map((t) => t.position).join(',')} />
              <button type="submit" class="btn-primary plate-confirm">Start side {p.proposal.side} med desse spora</button>
            </form>
            <p class="plate-hint">Lagre delinga i Tekaren (skriv inn baksida), så slepp du spørsmålet neste gong.</p>
          </div>
        </Section>
      )}

      {p.artists && (
        <Section title={`Kven er på side ${p.artists.side}?`}>
          <form method="post" action="/admin/plate/side" class="plate-proposal">
            <p>{p.artists.title} er ei samleplate, og arkivet har aldri scrobbla {p.artists.unplaced.length === 1 ? 'dette sporet' : 'desse spora'} frå henne. Skriv artisten slik Last.fm stavar han.</p>
            <input type="hidden" name="copy" value={String(p.artists.copyId)} />
            <input type="hidden" name="side" value={p.artists.side} />
            <input type="hidden" name="positions" value={p.artists.positions} />
            {p.artists.unplaced.map((t) => (
              <label class="plate-artist">
                <span>{t.number ?? t.position}. {t.title}</span>
                <input type="text" name={`artist_${t.position}`} required autocapitalize="words" spellcheck={false} placeholder="Artist" />
              </label>
            ))}
            {p.artists.placed.length > 0 && (
              <ul class="plate-placed">
                {p.artists.placed.map((t) => <li>{t.title}: {t.artist}</li>)}
              </ul>
            )}
            <button type="submit" class="btn-primary plate-confirm">Start side {p.artists.side}</button>
          </form>
        </Section>
      )}

      <form method="get" action="/admin/plate" class="plate-search">
        <input type="search" name="q" value={p.q} placeholder="Søk etter plate" autocapitalize="off" spellcheck={false} />
        <button type="submit" class="btn-ghost">Søk</button>
      </form>

      <Section
        title="Plater"
        isEmpty={p.records.length === 0}
        empty={p.tekarenError
          ? `Fekk ikkje lese hylla i Tekaren (${p.tekarenError}).`
          : p.q ? `Inga plate på hylla passar «${p.q}».` : 'Hylla i Tekaren er tom.'}
      >
        {p.records.map((r) => {
          const known = r.sides && r.sides.length > 0 ? r.sides : null
          return (
            <Row
              title={r.title}
              sub={[r.artist, r.year].filter(Boolean).join(' · ')}
              cover={r.cover_url ?? undefined}
              withCover
              badges={known ? [] : [['Utan sidedeling', 'yellow', 'Tekaren veit ikkje kva spor som er på kva side']]}
              action={<SideButtons r={r} sides={known ?? ['A', 'B']} known={!!known} />}
            />
          )
        })}
      </Section>

      <Section
        title="Siste avspelingar"
        isEmpty={!p.plays?.length}
        empty={p.playsError ? `Fekk ikkje lese avspelingane (${p.playsError}).` : 'Ingen avspelingar logga enno.'}
      >
        {(p.plays ?? []).map((play) => (
          <Row
            title={<a href={`${PLAYS_HREF}&play=${play.id}`}>{play.album}{play.side ? `, side ${play.side}` : ''}</a>}
            titleText={play.album}
            sub={[play.artist, vinylWhen(play)].join(' · ')}
            metric={trackCount(play.scrobble_count ?? 0)}
          />
        ))}
      </Section>
      <a href={`${PLAYS_HREF}#vinyl-plays`} class="plate-all">Alle avspelingar</a>
    </div>
  </Layout>
)


const PLATE_CSS = `
.plate-lead { color: var(--muted); font-size: 15px; line-height: 1.45; }
.plate-warn { padding: 12px 14px; border-radius: 12px; background: var(--red-bg); color: #ffbcbc; font-size: 14px; }
.plate-now { display: flex; align-items: center; gap: 12px; padding: 14px; }
.plate-now-main { flex: 1; min-width: 0; }
.plate-now-title { font-weight: 600; font-size: 16px; }
.plate-now-sub { color: var(--muted); font-size: 14px; margin-top: 2px; }
.plate-stop { min-width: 88px; height: 48px; }
.plate-search { display: flex; gap: 8px; }
.plate-search input { flex: 1; height: 48px; padding: 0 14px; border-radius: 12px; border: 1px solid var(--line-strong);
  background: var(--input); color: var(--ink); font-size: 16px; }
.plate-sides { display: flex; gap: 8px; flex-shrink: 0; }
.plate-side { min-width: 52px; height: 52px; padding: 0; border-radius: 14px; font-size: 18px; font-weight: 600; }
.plate-side-unknown { background: var(--panel); color: var(--accent-ink); border: 1px dashed var(--line-strong); }
.plate-proposal { padding: 14px; display: flex; flex-direction: column; gap: 10px; font-size: 15px; }
.plate-proposal ol { margin: 0; padding-left: 28px; color: var(--ink); }
.plate-confirm { width: 100%; }
.plate-hint { color: var(--muted); font-size: 13px; }
.plate-artist { display: flex; flex-direction: column; gap: 6px; font-size: 14px; }
.plate-artist input { height: 48px; padding: 0 14px; border-radius: 12px; border: 1px solid var(--line-strong);
  background: var(--input); color: var(--ink); font-size: 16px; }
.plate-all { align-self: flex-start; font-size: 15px; }
.plate-placed { margin: 0; padding-left: 20px; color: var(--muted); font-size: 13px; }
`
