// Relance « préparez vos documents » après une demande de rappel (landing page). Logique pure, sans Deno ni réseau : testée par vitest.
// 1. prepMailDueAt : quand envoyer l'e-mail 2 (10 min après la demande) ; advisorsOnDuty : texte de jour (07:30–21:00) ou de nuit.
// 2. buildLeadPrepEmail : contenu de l'e-mail 2 (assureur cité quand il est connu).
// 3. sendSms : point d'accroche SMS, sans fournisseur pour l'instant (TODO).
import { emailLayout, esc } from './email-layout.ts'

export interface Mail { subject: string; html: string; text: string }

// ===== Planification =====
/** Fuseau de référence pour la fenêtre d'envoi */
export const PREP_MAIL_TZ = 'Europe/Paris'
/** Délai après la demande, en minutes (demande dans la fenêtre d'envoi) */
export const PREP_MAIL_DELAY_MIN = 10
/** Heures de présence des conseillers, heure de Paris : [début, fin). Hors de ces heures, l'e-mail 2 ne dit plus « un conseiller a pris connaissance » mais « un conseiller vous recontactera au plus vite ». */
export const ADVISOR_HOURS = { start: { hour: 7, minute: 30 }, end: { hour: 21, minute: 0 } } as const

const PARTS = new Intl.DateTimeFormat('en-US', { timeZone: PREP_MAIL_TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
interface Wall { y: number; m: number; d: number; h: number; min: number; s: number }
/** Heure murale de Paris d'un instant */
export function parisWall(at: Date): Wall {
  const p: Record<string, number> = {}
  for (const x of PARTS.formatToParts(at)) if (x.type !== 'literal') p[x.type] = Number(x.value)
  return { y: p.year, m: p.month, d: p.day, h: p.hour === 24 ? 0 : p.hour, min: p.minute, s: p.second }
}
const wallAsUtc = (w: Wall) => Date.UTC(w.y, w.m - 1, w.d, w.h, w.min, w.s)
/** Décalage Paris → UTC (minutes) à un instant donné : 60 en hiver, 120 en été */
const offsetMin = (at: Date) => Math.round((wallAsUtc(parisWall(at)) - at.getTime()) / 60000)
/** Instant correspondant à une heure murale de Paris (jour en dépassement accepté : d = 32 → mois suivant). 08:00 n'est jamais dans le trou d'un changement d'heure. */
export function fromParisWall(y: number, m: number, d: number, hour: number, minute: number): Date {
  const utc = Date.UTC(y, m - 1, d, hour, minute, 0)
  let t = utc - offsetMin(new Date(utc)) * 60000
  const off = offsetMin(new Date(t))
  if (utc - off * 60000 !== t) t = utc - off * 60000
  return new Date(t)
}
const minutesOf = (w: Wall) => w.h * 60 + w.min
/** Un conseiller est-il présent à cet instant (07:30 inclus – 21:00 exclu, heure de Paris) ? */
export function advisorsOnDuty(at: Date): boolean {
  const m = minutesOf(parisWall(at))
  return m >= ADVISOR_HOURS.start.hour * 60 + ADVISOR_HOURS.start.minute && m < ADVISOR_HOURS.end.hour * 60 + ADVISOR_HOURS.end.minute
}

/** Heure d'envoi de l'e-mail 2 : toujours 10 min après la demande, de jour comme de nuit (seul le texte change la nuit, voir buildLeadPrepEmail). */
export function prepMailDueAt(submittedAt: Date): Date {
  return new Date(submittedAt.getTime() + PREP_MAIL_DELAY_MIN * 60000)
}

// ===== E-mail 2 : « votre demande est prise en charge » (court : un conseiller a pris connaissance de la demande, il va rappeler très vite, puis « Veuillez préparer les documents ci-dessous. » et avis d’impôt, attestation ou Mémo en PDF, date du sinistre ; ni bouton ni lien : le lien personnel
// est envoyé par le conseiller pendant l'appel) =====
export function buildLeadPrepEmail(o: { prenom?: string | null; assureur?: string | null; baseUrl: string; at?: Date }): Mail {
  const hello = o.prenom?.trim() ? `Bonjour ${o.prenom.trim()},` : 'Bonjour,'
  const jour = advisorsOnDuty(o.at ?? new Date())
  const intro = jour ? 'Un conseiller Eco Habitat a pris connaissance de votre demande. Vous allez être contacté très rapidement.' : 'Un conseiller Eco Habitat vous recontactera au plus vite.'
  const ask = 'Veuillez préparer les documents ci-dessous.'
  const items = ['Votre avis d’impôt (scannée si possible)', 'Votre taxe foncière ou Mémo Véhicule Assuré (PDF)', 'La date du sinistre']
  const text = [hello, intro, ask, items.map((t) => `- ${t}`).join('\n')].join('\n\n')
  const html = emailLayout({
    baseUrl: o.baseUrl, cadre: 'demande', title: 'Votre demande est prise en charge', preheader: jour ? 'Un conseiller a pris connaissance de votre demande : voici les documents à préparer.' : 'Un conseiller vous recontactera au plus vite : voici les documents à préparer.',
    body: `<p style="margin:0 0 14px">${esc(hello)}</p><p style="margin:0 0 14px">${esc(intro)}</p><p style="margin:0 0 10px">${esc(ask)}</p>`
      + `<ul style="margin:0;padding-left:20px">${items.map((t) => `<li style="margin-bottom:6px">${esc(t)}</li>`).join('')}</ul>`,
  })
  return { subject: 'Eco Habitat : votre demande est prise en charge', html, text }
}

// ===== SMS (point d'accroche) =====
export interface SmsRequest { to: string; text: string }
/**
 * TODO SMS : aucun fournisseur branché. Cette fonction ne fait rien et renvoie { sent: false }. Quand un fournisseur sera choisi
 * (Brevo SMS existe déjà pour le portail : brevoSmsPayload dans send-client-link/lib.ts), l'appeler ici et journaliser sans donnée personnelle.
 * Ne pas appeler avec de vraies données tant que ce TODO est ouvert.
 */
export function sendSms(_req: SmsRequest): Promise<{ sent: false; reason: 'non-configure' }> {
  return Promise.resolve({ sent: false, reason: 'non-configure' })
}
