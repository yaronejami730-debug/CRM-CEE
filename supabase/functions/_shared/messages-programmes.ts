// Messagerie du dossier : à qui on parle, et messages programmés (10/12/2026, SQL 155). Logique pure, sans Deno ni réseau.
// Importée par le CRM, le lien /saisie et les fonctions « technicien » et « saisie-dossier » ; testée par vitest (src/edge/messages-programmes.test.ts).
// Demande du propriétaire (10/12/2026) : « dans la messagerie, pouvoir parler soit au calibreur, soit au technicien » et « programmer » :
// écrire maintenant, choisir quand le message part (jour + heure de Paris), par ex. un rappel au technicien la veille.
// Règle de confidentialité : le technicien et le calibreur ne se voient JAMAIS (ni l'un l'autre, ni leurs messages).
import { heureParis, jourParis, parisVersDate, plusJours, quandFr } from './rappel-temps.ts'

export type Pour = 'equipe' | 'technicien' | 'calibreur' | 'tous'
export const POURS: readonly Pour[] = ['equipe', 'technicien', 'calibreur', 'tous']
export const estPour = (v: unknown): v is Pour => typeof v === 'string' && (POURS as readonly string[]).includes(v)

/** Un message se programme au plus loin à 90 jours (même limite que la base, SQL 155) */
export const MAX_JOURS_PROGRAMME = 90
/** Moins de 2 minutes d'avance : autant l'envoyer tout de suite */
export const MIN_AVANCE_MS = 2 * 60_000

/** Qui reçoit le message (notification + e-mail ; jamais de SMS) */
export function destinataires(pour: string | null | undefined): { technicien: boolean; calibreur: boolean } {
  return { technicien: pour === 'technicien' || pour === 'tous', calibreur: pour === 'calibreur' || pour === 'tous' }
}

/** Auteurs « équipe » : les seuls dont les messages peuvent être adressés au technicien ou au calibreur (et programmés) */
export const AUTEURS_EQUIPE = ['admin', 'operateur', 'saisie'] as const
const estEquipe = (role: string | null | undefined) => !!role && (AUTEURS_EQUIPE as readonly string[]).includes(role)

export interface MsgEtat { author_role?: string | null; pour?: string | null; envoyer_at?: string | null; envoye_at?: string | null; annule_at?: string | null }

/** État d'un message : parti tout de suite, programmé (pas encore parti), parti à l'heure programmée, ou annulé avant l'envoi */
export function etatMessage(m: MsgEtat): 'immediat' | 'programme' | 'envoye' | 'annule' {
  if (m.annule_at) return 'annule'
  if (!m.envoyer_at) return 'immediat'
  return m.envoye_at ? 'envoye' : 'programme'
}
/** Le message est-il parti (donc visible par son destinataire) ? */
export const estParti = (m: MsgEtat) => { const e = etatMessage(m); return e === 'immediat' || e === 'envoye' }

/** Ce que voit le technicien (app /tech) : ses propres messages + ceux de l'équipe qui lui sont adressés et déjà partis. Jamais le calibreur, Réseau Glace, les appels. */
export function voitTechnicien(m: MsgEtat): boolean {
  if (m.author_role === 'technicien_app') return true
  return estEquipe(m.author_role) && destinataires(m.pour).technicien && estParti(m)
}
/** Ce que voit le calibreur (app /calibreur) : pareil, de son côté. Jamais le technicien. */
export function voitCalibreur(m: MsgEtat): boolean {
  if (m.author_role === 'calibreur_app') return true
  return estEquipe(m.author_role) && destinataires(m.pour).calibreur && estParti(m)
}

/** Choix « À qui ? » : toujours l'équipe ; technicien / calibreur / les deux seulement s'ils sont sur le dossier */
export type Present = 'technicien' | 'calibreur'
export function choixPossibles(presents: readonly Present[]): { pour: Pour; label: string; actif: boolean; aide?: string }[] {
  const t = presents.includes('technicien'), c = presents.includes('calibreur')
  return [
    { pour: 'equipe', label: '👥 Équipe', actif: true },
    { pour: 'technicien', label: '🔧 Technicien', actif: t, aide: t ? undefined : 'Pas encore de technicien sur ce dossier' },
    { pour: 'calibreur', label: '📐 Calibreur', actif: c, aide: c ? undefined : 'Pas encore de calibreur sur ce dossier' },
    { pour: 'tous', label: '🔧📐 Technicien + calibreur', actif: t && c, aide: t && c ? undefined : 'Il faut un technicien et un calibreur' },
  ]
}
/** Choix gardé seulement s'il est encore possible (technicien retiré entre-temps → retour à l'équipe) */
export function pourValide(pour: Pour, presents: readonly Present[]): Pour {
  return choixPossibles(presents).find((c) => c.pour === pour)?.actif ? pour : 'equipe'
}

/** Petite étiquette sous un message adressé au technicien / calibreur (rien pour l'équipe) */
export function etiquettePour(pour?: string | null): string {
  return pour === 'technicien' ? '→ 🔧 Technicien' : pour === 'calibreur' ? '→ 📐 Calibreur' : pour === 'tous' ? '→ 🔧📐 Technicien et calibreur' : ''
}

/** Jour (AAAA-MM-JJ) + heure (HH:MM) de Paris → instant d'envoi, contrôlé (dans le futur, au plus 90 jours) */
export function validerEnvoi(jour: unknown, heure: unknown, maintenant = new Date()): { ok: true; iso: string } | { ok: false; error: string } {
  const d = typeof jour === 'string' && typeof heure === 'string' ? parisVersDate(jour, heure) : null
  if (!d) return { ok: false, error: 'Choisissez le jour et l’heure d’envoi.' }
  if (d.getTime() < maintenant.getTime() + MIN_AVANCE_MS) return { ok: false, error: 'Cette heure est déjà passée : choisissez plus tard, ou envoyez tout de suite.' }
  if (d.getTime() > maintenant.getTime() + MAX_JOURS_PROGRAMME * 86400_000) return { ok: false, error: `Programmez au plus loin dans ${MAX_JOURS_PROGRAMME} jours.` }
  return { ok: true, iso: d.toISOString() }
}

/** « ⏰ Programmé pour demain à 18 h 00 » */
export function libelleProgramme(envoyerAt: string, maintenant = new Date()): string {
  return `⏰ Programmé pour ${quandFr(new Date(envoyerAt), maintenant)}`
}

/** Raccourcis proposés : ce soir 18 h, demain 8 h, et la veille du rendez-vous à 18 h (s'il y a un rendez-vous) ; seulement ceux encore à venir */
export function suggestions(maintenant = new Date(), dateIntervention?: string | null): { label: string; jour: string; heure: string }[] {
  const auj = jourParis(maintenant), out: { label: string; jour: string; heure: string }[] = []
  const ajoute = (label: string, jour: string, heure: string) => {
    if (validerEnvoi(jour, heure, maintenant).ok && !out.some((x) => x.jour === jour && x.heure === heure)) out.push({ label, jour, heure })
  }
  ajoute('Ce soir 18 h', auj, '18:00')
  ajoute('Demain 8 h', plusJours(auj, 1), '08:00')
  const rdv = /^\d{4}-\d{2}-\d{2}/.exec(dateIntervention ?? '')?.[0]
  if (rdv) { ajoute('Veille du RDV 18 h', plusJours(rdv, -1), '18:00'); ajoute('Jour du RDV 7 h 30', rdv, '07:30') }
  return out
}

/** Valeurs par défaut du sélecteur : demain, à l'heure ronde suivante (8 h au plus tôt) */
export function defautProgramme(maintenant = new Date()): { jour: string; heure: string } {
  const h = Number(heureParis(maintenant).slice(0, 2))
  return { jour: plusJours(jourParis(maintenant), 1), heure: `${String(Math.min(Math.max(h + 1, 8), 20)).padStart(2, '0')}:00` }
}

/** Instant d'ouverture de la conversation du technicien pour qu'il voie le message (l'app montre les messages écrits depuis tech_messagerie_at) */
export function ouvertureConversation(dejaOuverte: string | null | undefined, messageLe: string): string {
  if (!dejaOuverte) return messageLe
  return Date.parse(dejaOuverte) <= Date.parse(messageLe) ? dejaOuverte : messageLe
}
