import { matchKey } from '../lib/vinyl-candidates.js'
import { toOsloWallTime } from '../lib/oslo-time.js'
import type { ActiveSide } from '../lib/vinyl-side-store.js'
import type { SideRecord } from '../lib/vinyl-side.js'

/**
 * The phone page's decisions, apart from its routes and markup (ADR 0088): what is playing,
 * which records a search keeps, and the one line each answer of start/stop becomes.
 */

export interface PlateNow {
  playId: string
  album: string
  side: string | null
  /** The track playing now, or null between tracks or before the first. */
  track: string | null
  endsLocal: string
}

/** A compilation side the archive could not fully place: who is each unknown track by (ADR 0089). */
export interface PlateArtistsQuestion {
  copyId: number
  title: string
  side: string
  /** The confirmed split, carried through, or '' for Tekaren's own. */
  positions: string
  unplaced: { position: number; number: string | null; title: string }[]
  placed: { position: number; title: string; artist: string }[]
}

export interface PlateProposal {
  copyId: number
  title: string
  side: string
  tracks: { position: number; title: string }[]
}

const clock = (d: Date) => toOsloWallTime(d).slice(11)

export function plateNow(active: ActiveSide | null, now: Date): PlateNow | null {
  if (!active || active.queued.length === 0) return null
  const endOf = (q: ActiveSide['queued'][number]) => q.startedAt.getTime() + q.durationS * 1000
  const lastEnd = Math.max(...active.queued.map(endOf))
  if (lastEnd <= now.getTime()) return null
  const playing = active.queued.find((q) => q.startedAt.getTime() <= now.getTime() && endOf(q) > now.getTime())
  return {
    playId: active.playId,
    album: active.albumName,
    side: active.side,
    track: playing?.trackName ?? null,
    endsLocal: clock(new Date(lastEnd)),
  }
}

/** Records whose artist, title or album hold every word of the search, shelf order kept. */
export function filterRecords(records: SideRecord[], q: string): SideRecord[] {
  const words = matchKey(q).split(' ').filter(Boolean)
  if (words.length === 0) return records
  return records.filter((r) => {
    const hay = matchKey(`${r.artist ?? ''} ${r.title} ${r.album_title ?? ''}`)
    return words.every((w) => hay.includes(w))
  })
}

/** "1,2,3" from the confirm form, or undefined when it is not a list of positions. */
export function parsePositions(raw: unknown): number[] | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined
  const out = raw.split(',').map((p) => Number(p.trim()))
  return out.every((n) => Number.isInteger(n) && n > 0) && out.length <= 40 ? out : undefined
}

type Answer = { status: string; message?: string; [k: string]: unknown }

/** The toast for an answer from start_vinyl_side or stop_vinyl_side. Nynorsk, one line. */
export function noticeFor(a: Answer): string {
  const rec = (a.record as { title?: string } | undefined)?.title
  switch (a.status) {
    case 'queued': {
      const cut = a.cut_previous as { album?: string; side?: string } | undefined
      const before = cut ? `Side ${cut.side ?? '?'} av ${cut.album ?? 'plata'} er stoppa. ` : ''
      return `${before}Side ${a.side} av ${rec} er logga. Siste spor går til Last.fm om lag ${a.ends_local}.`
    }
    case 'already_started': return 'Den sida er alt i gang. Ingenting er endra.'
    case 'stopped': {
      const kept = (a.kept as string[] | undefined)?.length ?? 0
      return kept ? `Stoppa. ${kept} spor går framleis til Last.fm.` : 'Stoppa. Ingenting meir går til Last.fm.'
    }
    case 'already_over': return 'Alle spora var alt ferdige. Ingenting er endra.'
    case 'nothing_playing': return 'Ingen side går no.'
    case 'not_configured': return 'Last.fm-skriving er ikkje sett opp. Ingenting er logga.'
    case 'no_artist': return 'Plata har ingen eigen artist (ei samleplate), så spora kan ikkje scrobblast.'
    case 'no_tracklist': return 'Tekaren har inga sporliste for plata. Ingenting er logga.'
    case 'no_such_side': return `Plata har ikkje den sida. ${a.message ?? ''}`.trim()
    case 'tekaren_unavailable': return `Fekk ikkje lese hylla i Tekaren: ${a.message ?? ''}`.trim()
    case 'not_found': return 'Fann ikkje plata på hylla.'
    case 'needs_artists': return 'Arkivet veit ikkje kven nokre av spora er med. Ingenting er logga.'
    default: return a.message ?? `Uventa svar: ${a.status}`
  }
}

/** The split question as the page shows it, from a `needs_split` answer. */
export function proposalFrom(a: Answer, side: string): PlateProposal | null {
  if (a.status !== 'needs_split') return null
  const record = a.record as { tekaren_record_copy_id: number; title: string }
  const proposal = a.proposal as Record<string, number[]>
  const tracks = a.tracks as { position: number; title: string }[]
  const positions = proposal[side]
  if (!positions) return null
  const byPos = new Map(tracks.map((t) => [t.position, t.title]))
  return {
    copyId: record.tekaren_record_copy_id,
    title: record.title,
    side,
    tracks: positions.map((p) => ({ position: p, title: byPos.get(p) ?? `Spor ${p}` })),
  }
}

/** The artist question as the page shows it, from a `needs_artists` answer. */
export function artistsFrom(a: Answer, positions: number[] | undefined): PlateArtistsQuestion | null {
  if (a.status !== 'needs_artists') return null
  const record = a.record as { tekaren_record_copy_id: number; title: string }
  return {
    copyId: record.tekaren_record_copy_id,
    title: record.title,
    side: String(a.side),
    positions: positions?.join(',') ?? '',
    unplaced: a.unplaced as PlateArtistsQuestion['unplaced'],
    placed: a.placed as PlateArtistsQuestion['placed'],
  }
}

/** `artist_3=Justin Hurwitz` fields from the artist form, blanks left out. */
export function parseTrackArtists(body: Record<string, unknown>): { position: number; artist: string }[] | undefined {
  const out: { position: number; artist: string }[] = []
  for (const [k, v] of Object.entries(body)) {
    const m = /^artist_(\d{1,2})$/.exec(k)
    if (!m || typeof v !== 'string') continue
    const artist = v.trim().slice(0, 300)
    if (artist) out.push({ position: Number(m[1]), artist })
  }
  return out.length ? out.sort((a, b) => a.position - b.position) : undefined
}
