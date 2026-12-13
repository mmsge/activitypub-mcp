import { nnDate } from './kit.js'

// When a vinyl play happened, as the admin writes it: "13. des. 2026 kl. 12:08–12:25".
// Shared by the Vinyl tab and the phone page, which must not import the tab's data layer.

const NN_TIME = new Intl.DateTimeFormat('nn-NO', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Oslo' })

export const vinylWhen = (p: { started_at: string; ended_at: string | null }) => {
  const start = new Date(p.started_at)
  const end = p.ended_at ? `–${NN_TIME.format(new Date(p.ended_at))}` : ''
  return `${nnDate(start)} kl. ${NN_TIME.format(start)}${end}`
}
