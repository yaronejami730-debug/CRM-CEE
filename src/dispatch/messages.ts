import { digits, mailHref } from '../types'
import type { Dossier } from '../dossiers/types'
import { EQUIPEMENTS, EQUIP_LABEL } from '../dossiers/types'

export const appUrl = (id: string) => `${location.origin}/crm/dossiers/${id}`
const veh = (d: Dossier) => [d.marque, d.modele].filter(Boolean).join(' ') || 'véhicule'
const when = (d: Dossier) => (d.date_intervention ? `${new Date(d.date_intervention).toLocaleDateString('fr-FR')}${d.creneau ? ` (${d.creneau})` : ''}` : 'date à confirmer')

// Message minimal : pas de téléphone, adresse ni montant (WhatsApp / SMS transitent par des tiers). Tout est dans l'application.
export function techMessage(d: Dossier, prenom: string | null, url: string): string {
  return `Bonjour${prenom ? ` ${prenom}` : ''}, nouveau dossier pare-brise pour toi : ${d.plaque}, ${veh(d)}. Intervention : ${when(d)}. Ouvre-le dans l'application (connecte-toi) : ${url}`
}

export function calibreurMessage(d: Dossier, prenom: string | null, url: string, expires?: Date): string {
  const adas = EQUIPEMENTS.filter(([k]) => d.equipements?.[k] === 'oui').map(([, l]) => l).join(', ')
  return `Bonjour${prenom ? ` ${prenom}` : ''}, dossier à calibrer : ${d.plaque}, ${veh(d)}${d.vin ? `, VIN ${d.vin}` : ''}. ${adas ? `Équipements : ${adas}. ` : ''}Pose terminée, photos et informations ici : ${url}${expires ? ` (lien valable jusqu'au ${expires.toLocaleString('fr-FR')})` : ''}. Merci de nous dire si le véhicule est calibré ou non.`
}

const num = (n: string) => { let x = digits(n); if (x.startsWith('+')) x = x.slice(1); else if (x.startsWith('00')) x = x.slice(2); else if (x.startsWith('0')) x = '33' + x.slice(1); return x }
export const waLink = (phone: string, text: string) => `https://wa.me/${num(phone)}?text=${encodeURIComponent(text)}`
export const smsLink = (phone: string, text: string) => `sms:${digits(phone)}?&body=${encodeURIComponent(text)}`
export const mailLink = (email: string, subject: string, body: string) => `${mailHref(email) ?? 'mailto:'}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
export { EQUIP_LABEL }
