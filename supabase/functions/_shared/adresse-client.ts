// Adresse d'intervention manquante (02/12/2026, demande du propriétaire). Logique pure (textes + calendrier), testée par vitest.
// Quand une intervention est fixée et qu'aucune adresse n'est connue (ni adresse d'intervention, ni adresse du client), le client est relancé
// gentiment, SEULEMENT si l'intervention a lieu dans les 48 h : à 48 h, à 24 h, puis le matin même (au plus 3 messages).
// Jamais entre 20 h et 8 h (heure de Paris). Dès que l'adresse est enregistrée : un message « adresse bien enregistrée ».
import { emailLayout, esc } from './email-layout.ts'
import { STOP_MENTION } from './sms.ts'

/** Seuils avant le rendez-vous (heures) pour la relance n° 1, 2, 3 */
export const SEUILS_H = [48, 24, 6] as const

/** Quelle relance envoyer maintenant ? null = rien. `n` = relances déjà envoyées. */
export function relanceAdresseDue(o: { rdv: Date; now: Date; n: number; dernier: Date | null }): number | null {
  const avant = (o.rdv.getTime() - o.now.getTime()) / 3600_000
  if (avant <= 0 || avant > SEUILS_H[0] || o.n >= SEUILS_H.length) return null
  const h = Number(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', hour12: false }).formatToParts(o.now).find((x) => x.type === 'hour')?.value ?? 12) % 24
  if (h < 8 || h >= 20) return null   // jamais le soir ni la nuit
  // la relance due = le dernier seuil franchi ; on ne rattrape pas les seuils manqués (pas de rafale)
  let due = 0
  for (let i = 0; i < SEUILS_H.length; i++) if (avant <= SEUILS_H[i]!) due = i + 1
  if (due <= o.n) return null
  if (o.dernier && o.now.getTime() - o.dernier.getTime() < 4 * 3600_000) return null   // au moins 4 h entre deux messages
  return due
}

const bonjour = (prenom?: string | null) => (prenom?.trim() ? `Bonjour ${prenom.trim()}` : 'Bonjour')
const P = (t: string) => `<p style="margin:0 0 12px;font-size:16px;line-height:1.5">${t}</p>`
export interface Mail { subject: string; html: string; text: string }

export function smsAdresse(o: { prenom?: string | null; quand: string; lien: string; n: number }): string {
  const debut = o.n >= 3 ? `${bonjour(o.prenom)}, votre intervention a lieu aujourd'hui (${o.quand}) et il nous manque toujours l'adresse.` : `${bonjour(o.prenom)}, votre intervention est prévue ${o.quand}. Il nous manque l'adresse où intervenir.`
  return `${debut}\nIndiquez-la ici en 30 secondes : ${o.lien}\nMerci ! L'équipe Eco Habitat\n${STOP_MENTION}`
}
export function mailAdresse(o: { baseUrl: string; prenom?: string | null; quand: string; lien: string; n: number }): Mail {
  const titre = o.n >= 3 ? 'Il nous manque toujours votre adresse' : 'Il nous manque l’adresse de l’intervention'
  return {
    subject: `Eco Habitat : ${o.n >= 3 ? 'votre intervention est aujourd’hui, il nous manque l’adresse' : 'il nous manque l’adresse de votre intervention'}`,
    html: emailLayout({ baseUrl: o.baseUrl, title: titre, preheader: `Intervention prévue ${o.quand} : indiquez l’adresse en 30 secondes.`,
      body: P(`${esc(bonjour(o.prenom))},`) + P(`Votre intervention est prévue <b>${esc(o.quand)}</b>.`)
        + P('Pour que notre technicien vienne au bon endroit, il nous manque <b>l’adresse où intervenir</b> (domicile, travail, parking…).') + P('Cela prend 30 secondes :'),
      cta: { label: 'Indiquer l’adresse', url: o.lien }, note: 'Un empêchement ? Répondez simplement à cet e-mail.' }),
    text: `${bonjour(o.prenom)},\nVotre intervention est prévue ${o.quand}.\nIl nous manque l'adresse où intervenir. Indiquez-la ici : ${o.lien}\nMerci ! L'équipe Eco Habitat`,
  }
}
export function smsAdresseOk(o: { prenom?: string | null; adresse: string; quand: string }): string {
  return `${bonjour(o.prenom)}, merci ! Votre adresse d'intervention est bien enregistrée : ${o.adresse}.\nRendez-vous ${o.quand}. Notre technicien vous appellera avant d'arriver.\nL'équipe Eco Habitat\n${STOP_MENTION}`
}
export function mailAdresseOk(o: { baseUrl: string; prenom?: string | null; adresse: string; quand: string }): Mail {
  return {
    subject: 'Eco Habitat : votre adresse d’intervention est bien enregistrée',
    html: emailLayout({ baseUrl: o.baseUrl, title: 'Adresse bien enregistrée', preheader: `Rendez-vous ${o.quand}.`,
      body: P(`${esc(bonjour(o.prenom))},`) + P('Merci ! Votre adresse d’intervention est bien enregistrée :') + P(`<b>${esc(o.adresse)}</b>`)
        + P(`Rendez-vous <b>${esc(o.quand)}</b>. Notre technicien vous appellera avant d’arriver.`) }),
    text: `${bonjour(o.prenom)},\nMerci ! Votre adresse d'intervention est bien enregistrée : ${o.adresse}.\nRendez-vous ${o.quand}. Notre technicien vous appellera avant d'arriver.\nL'équipe Eco Habitat`,
  }
}
