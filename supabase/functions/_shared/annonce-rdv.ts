// Annonce du rendez-vous au client (26/11/2026), SMS + e-mail, sans IA. Logique pure, testée par vitest.
//  - rendez-vous le MATIN (avant 12 h) : la VEILLE à 18 h → « prévue demain matin, notre technicien vous appellera dans la matinée »
//  - rendez-vous l'APRÈS-MIDI (12 h et après) : le JOUR MÊME à 9 h → « prévue aujourd'hui, notre technicien vous appellera dans la journée »
// Ce n'est pas une demande de confirmation : le rendez-vous est déjà fixé, on prévient que le technicien appellera avant d'arriver.
import { emailLayout, esc } from './email-layout.ts'
import { STOP_MENTION } from './sms.ts'

export type Moment = 'veille' | 'jour'
export const momentAnnonce = (heure: string): Moment => (Number(heure.slice(0, 2)) < 12 ? 'veille' : 'jour')

/** Date (AAAA-MM-JJ) et heure de Paris (HH:MM) à partir desquelles on envoie l'annonce */
export function declencheur(date: string, heure: string): { date: string; heure: string } {
  if (momentAnnonce(heure) === 'jour') return { date, heure: '09:00' }
  const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - 1)
  return { date: d.toISOString().slice(0, 10), heure: '18:00' }
}

const bonjour = (prenom?: string | null) => (prenom?.trim() ? `Bonjour ${prenom.trim()}` : 'Bonjour')

// Ton chaleureux, SANS nom de pièce (26/11/2026 : « votre intervention », ça marche pour pare-brise, toit, lunette…).
// Le but : que le client s'attende à l'appel du technicien, qui l'appelle pour connaître le lieu exact de l'intervention (l'adresse et l'heure sont déjà connues).
export function smsAnnonce(o: { prenom?: string | null; heure: string }): string {
  const salut = `${bonjour(o.prenom)} 👋`
  return momentAnnonce(o.heure) === 'veille'
    ? `${salut}\nVotre intervention est prévue demain matin.\nNotre technicien vous appellera en début de matinée pour connaître le lieu exact de l'intervention.\nÀ demain !\nL'équipe Eco Habitat\n${STOP_MENTION}`
    : `${salut}\nVotre intervention est prévue aujourd'hui.\nNotre technicien vous appellera dans la journée pour connaître le lieu exact de l'intervention.\nÀ tout à l'heure !\nL'équipe Eco Habitat\n${STOP_MENTION}`
}

export interface MailAnnonce { subject: string; html: string; text: string }
export function mailAnnonce(o: { baseUrl: string; prenom?: string | null; heure: string; vehicule?: string | null; adresse?: string | null }): MailAnnonce {
  const veille = momentAnnonce(o.heure) === 'veille'
  const quand = veille ? 'demain matin' : 'aujourd’hui'
  const appel = veille ? 'en début de matinée' : 'dans la journée'
  const titre = veille ? 'Votre intervention est prévue demain' : 'Votre intervention est prévue aujourd’hui'
  const P = (t: string) => `<p style="margin:0 0 12px;font-size:16px;line-height:1.5">${t}</p>`
  const details = [o.vehicule ? `Véhicule : <b>${esc(o.vehicule)}</b>` : '', o.adresse ? `Adresse : <b>${esc(o.adresse)}</b>` : ''].filter(Boolean)
  return {
    subject: `Eco Habitat : votre intervention est prévue ${quand}`,
    html: emailLayout({ baseUrl: o.baseUrl, title: titre, preheader: `Notre technicien vous appellera ${appel} pour connaître le lieu exact de l'intervention.`,
      body: P(`${esc(bonjour(o.prenom))},`) + P(`L’intervention sur votre véhicule est prévue <b>${quand}</b>.`)
        + P(`Notre technicien vous appellera <b>${appel}</b> pour connaître le lieu exact de l'intervention. Pensez à garder votre téléphone à portée de main.`)
        + (details.length ? P(details.join('<br>')) : '') + P('À très bientôt,<br>L’équipe Eco Habitat') }),
    text: `${bonjour(o.prenom)},\nL’intervention sur votre véhicule est prévue ${quand}.\nNotre technicien vous appellera ${appel} pour connaître le lieu exact de l'intervention.\nL’équipe Eco Habitat`,
  }
}

// ===== Confirmation du rendez-vous (26/11/2026) : 1 h après que la date est fixée (date du technicien validée par le bureau, ou mise à la main) =====
/** « vendredi 27 novembre à 10 h » */
export function quandRdv(date: string, heure: string): string {
  const j = new Date(`${date}T12:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
  const [h, m] = heure.split(':'); return `${j} à ${Number(h)} h${m && m !== '00' ? ` ${m}` : ''}`
}
export function smsConfirmation(o: { prenom?: string | null; date: string; heure: string; adresse?: string | null }): string {
  return `${bonjour(o.prenom)} 👋\nVotre intervention est confirmée le ${quandRdv(o.date, o.heure)}.${o.adresse?.trim() ? `\nAdresse : ${o.adresse.trim()}.` : ''}\nNotre technicien vous appellera avant de venir pour connaître le lieu exact de l'intervention.\nL'équipe Eco Habitat\n${STOP_MENTION}`
}
export function mailConfirmationRdv(o: { baseUrl: string; prenom?: string | null; date: string; heure: string; adresse?: string | null; vehicule?: string | null }): MailAnnonce {
  const q = quandRdv(o.date, o.heure)
  const P = (t: string) => `<p style="margin:0 0 12px;font-size:16px;line-height:1.5">${t}</p>`
  const details = [`Date : <b>${esc(q)}</b>`, o.adresse ? `Adresse : <b>${esc(o.adresse)}</b>` : '', o.vehicule ? `Véhicule : <b>${esc(o.vehicule)}</b>` : ''].filter(Boolean)
  return {
    subject: `Eco Habitat : votre intervention est confirmée le ${q}`,
    html: emailLayout({ baseUrl: o.baseUrl, title: 'Votre intervention est confirmée', preheader: `Le ${q}.`,
      body: P(`${esc(bonjour(o.prenom))},`) + P('Bonne nouvelle : la date de votre intervention est fixée.') + P(details.join('<br>'))
        + P('Notre technicien vous appellera avant de venir pour connaître le lieu exact de l’intervention.') + P('À très bientôt,<br>L’équipe Eco Habitat') }),
    text: `${bonjour(o.prenom)},\nVotre intervention est confirmée le ${q}.${o.adresse ? `\nAdresse : ${o.adresse}` : ''}\nNotre technicien vous appellera avant de venir pour connaître le lieu exact de l’intervention.\nL’équipe Eco Habitat`,
  }
}
