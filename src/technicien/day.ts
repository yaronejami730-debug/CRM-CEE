import { STATUT_VERS_TECHNICIEN, type Dossier, type StatutTechnicien } from '../dossiers/types'

// Jour au format AAAA-MM-JJ, en heure locale (c'est ce que saisit l'administrateur dans date_intervention)
export const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  return isoDay(new Date(y, m - 1, d + n))
}
export const dayLabel = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })

/** « 08:30:00 » → « 08:30 » */
export const heureCourte = (h: string | null | undefined) => (h && /^\d{2}:\d{2}/.test(h) ? h.slice(0, 5) : null)
const CRENEAU: Record<string, number> = { Matin: 0, 'Après-midi': 1, 'Journée': 2 }

/** Ce que voit le technicien : jamais le statut brut, seulement la vue simplifiée. */
export const statutTech = (d: Pick<Dossier, 'statut' | 'statut_technicien'>): StatutTechnicien => d.statut_technicien ?? STATUT_VERS_TECHNICIEN[d.statut]
export const termine = (d: Pick<Dossier, 'statut' | 'statut_technicien' | 'tech_done_at'>) => !!d.tech_done_at || ['Posé', 'Clos'].includes(statutTech(d))

const heureKey = (d: Dossier) => heureCourte(d.heure_intervention) ?? (d.creneau ? `~${CRENEAU[d.creneau] ?? 3}` : '~9')
// comparaison par code (pas localeCompare : la ponctuation « ~ » passerait avant les chiffres) : heures, puis créneaux, puis sans indication
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const byHeure = (a: Dossier, b: Dossier) => cmp(heureKey(a), heureKey(b)) || cmp(a.plaque ?? '', b.plaque ?? '')

/**
 * « Mes interventions » : 1 plaque = 1 intervention. Seuls les dossiers envoyés au technicien comptent.
 * `jour` = ceux du jour choisi, triés par heure puis créneau ; `retards` (affichés le jour même seulement) = jours passés pas terminés ;
 * `sansDate` = envoyés mais pas encore planifiés.
 */
export function planDuJour(rows: Dossier[], day: string, today: string): { jour: Dossier[]; retards: Dossier[]; sansDate: Dossier[] } {
  const sent = rows.filter((d) => d.sent_to_tech_at)
  return {
    jour: sent.filter((d) => d.date_intervention === day).sort(byHeure),
    retards: day === today ? sent.filter((d) => d.date_intervention && d.date_intervention < today && !termine(d)).sort((a, b) => a.date_intervention!.localeCompare(b.date_intervention!) || byHeure(a, b)) : [],
    sansDate: sent.filter((d) => !d.date_intervention && !termine(d)),
  }
}
