// Rappels du client (24/11/2026) : logique pure, sans Deno ni réseau. Importée par le CRM, le lien /saisie et les fonctions Edge ;
// testée par vitest (src/edge/rappel.test.ts). Toutes les heures sont celles de Paris.
import { emailLayout, esc } from './email-layout.ts'

/** Le client reçoit son e-mail de rappel ce nombre de minutes avant l'appel ; le bureau est prévenu au même moment */
export const AVANT_MIN = 15
/** Un rappel se programme au plus loin à 60 jours */
export const MAX_JOURS = 60

const TZ = 'Europe/Paris'
const parts = (d: Date) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  .formatToParts(d).filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)])) as Record<'year' | 'month' | 'day' | 'hour' | 'minute', number>

/** Jour de Paris d'un instant, en ISO (AAAA-MM-JJ) */
export const jourParis = (d = new Date()): string => { const p = parts(d); return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}` }
/** Heure de Paris d'un instant, « HH:MM » */
export const heureParis = (d: Date): string => { const p = parts(d); return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}` }

/** Jour (AAAA-MM-JJ) + heure (HH:MM) à Paris → instant (heure d'été et d'hiver comprises). null si invalide. */
export function parisVersDate(jour: string, heure: string): Date | null {
  const j = /^(\d{4})-(\d{2})-(\d{2})$/.exec(jour), h = /^(\d{2}):(\d{2})$/.exec(heure)
  if (!j || !h) return null
  const [y, m, d, hh, mm] = [+j[1]!, +j[2]!, +j[3]!, +h[1]!, +h[2]!]
  if (hh > 23 || mm > 59) return null
  const voulu = Date.UTC(y, m - 1, d, hh, mm)
  let t = voulu
  for (let i = 0; i < 3; i++) {   // l'écart Paris/UTC dépend de l'instant : on corrige jusqu'à tomber juste
    const p = parts(new Date(t))
    t += voulu - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute)
  }
  const p = parts(new Date(t))
  return p.year === y && p.month === m && p.day === d && p.hour === hh && p.minute === mm ? new Date(t) : null
}

/** Ajoute n jours à un jour ISO */
export const plusJours = (jour: string, n: number): string => { const [y, m, d] = jour.split('-').map(Number) as [number, number, number]; return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10) }

/** « mardi 25 novembre à 14 h 30 » (« aujourd'hui à… », « demain à… » si `relatif`) */
export function quandFr(d: Date, maintenant?: Date): string {
  const h = heureParis(d), [hh, mm] = h.split(':')
  const heure = `${Number(hh)} h${mm === '00' ? '' : ` ${mm}`}`
  if (maintenant) {
    const j = jourParis(d), auj = jourParis(maintenant)
    if (j === auj) return `aujourd’hui à ${heure}`
    if (j === plusJours(auj, 1)) return `demain à ${heure}`
  }
  const jour = new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(d)
  return `${jour} à ${heure}`
}

/** L'instant demandé est-il acceptable ? null si oui, sinon le message. Au moins 2 minutes dans le futur, 60 jours au plus. */
export function validerQuand(iso: unknown, maintenant = new Date()): string | null {
  if (typeof iso !== 'string' || iso.length > 40) return 'Choisissez un jour et une heure.'
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return 'Choisissez un jour et une heure.'
  if (t < maintenant.getTime() + 2 * 60_000) return 'Choisissez une heure à venir.'
  if (t > maintenant.getTime() + MAX_JOURS * 86400_000) return `Pas plus de ${MAX_JOURS} jours à l’avance.`
  return null
}

/** Le client a-t-il encore besoin de l'e-mail « dans 15 minutes » ? Non si le rappel est programmé à moins de 20 minutes (la confirmation suffit). */
export const rappelUtile = (quand: Date, cree: Date): boolean => quand.getTime() - cree.getTime() >= (AVANT_MIN + 5) * 60_000

export interface Mail { subject: string; html: string; text: string }
const bonjour = (prenom?: string | null) => (prenom?.trim() ? `Bonjour ${prenom.trim()},` : 'Bonjour,')
const telFr = (t?: string | null) => (t ?? '').trim()

/** E-mail envoyé tout de suite : confirmation du rendez-vous téléphonique */
export function mailConfirmation(o: { prenom?: string | null; quand: Date; telephone?: string | null; numero?: string | null; baseUrl: string; maintenant?: Date; sansRappelAvant?: boolean }): Mail {
  const q = quandFr(o.quand), hello = bonjour(o.prenom), tel = telFr(o.telephone)
  const ligne = `Nous vous appellerons le ${q}${tel ? ` au ${tel}` : ''}.`
  const suite = o.sansRappelAvant ? 'Si ce moment ne vous convient plus, répondez simplement à cet e-mail.' : `Vous recevrez un e-mail de rappel ${AVANT_MIN} minutes avant. Si ce moment ne vous convient plus, répondez simplement à cet e-mail.`
  const text = `${hello}\n\n${ligne}\n\n${suite}\n\n${o.numero ? `Dossier ${o.numero}\n\n` : ''}Eco Habitat`
  return {
    subject: `Eco Habitat : nous vous appelons le ${q}`,
    text,
    html: emailLayout({ baseUrl: o.baseUrl, title: 'Votre rendez-vous téléphonique', preheader: ligne,
      body: `<p style="margin:0 0 14px">${esc(hello)}</p><p style="margin:0 0 14px;font-size:17px"><b>${esc(ligne)}</b></p><p style="margin:0">${esc(suite)}</p>`,
      note: o.numero ? `Dossier ${esc(o.numero)}` : undefined }),
  }
}

/** E-mail envoyé 15 minutes avant l'appel */
export function mailRappel(o: { prenom?: string | null; quand: Date; telephone?: string | null; numero?: string | null; baseUrl: string }): Mail {
  const heure = quandFr(o.quand).split(' à ').pop()!, hello = bonjour(o.prenom), tel = telFr(o.telephone)
  const ligne = `Nous vous appelons dans ${AVANT_MIN} minutes, à ${heure}${tel ? `, au ${tel}` : ''}.`
  const suite = 'Gardez votre téléphone à portée de main : l’appel ne prendra que quelques minutes.'
  const text = `${hello}\n\n${ligne}\n\n${suite}\n\n${o.numero ? `Dossier ${o.numero}\n\n` : ''}Eco Habitat`
  return {
    subject: `Eco Habitat : nous vous appelons à ${heure}`,
    text,
    html: emailLayout({ baseUrl: o.baseUrl, title: `Notre appel à ${heure}`, preheader: ligne,
      body: `<p style="margin:0 0 14px">${esc(hello)}</p><p style="margin:0 0 14px;font-size:17px"><b>${esc(ligne)}</b></p><p style="margin:0">${esc(suite)}</p>`,
      note: o.numero ? `Dossier ${esc(o.numero)}` : undefined }),
  }
}

/** Créneaux proposés en un clic : de 9 h à 19 h, toutes les 30 minutes */
export const CRENEAUX: readonly string[] = Array.from({ length: 21 }, (_, i) => `${String(9 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`)
