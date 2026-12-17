// LeadGold : une demande → les colonnes de `leads` (logique pure, testée par vitest). Voir leadgold.ts.
import { versLead } from '../leads-pub/lib.ts'

export interface DemandeLG {
  id: string; cree_le: string; nom?: string | null; telephone?: string | null; email?: string | null; besoin?: string | null
  message?: string | null; details?: Record<string, unknown> | null; photos?: string[] | null; source?: string | null; statut?: string | null
}

const SOURCES: Record<string, string> = { meta: 'Meta', google: 'Google', site: 'Site', direct: 'Direct' }

/** 10/12/2026 (SQL 150) : une demande de la campagne RECRUTEMENT (candidat technicien / poseur), rangée à part des leads clients.
 *  Reconnue à ses mots (besoin, message, détails, source) : recrutement, emploi, candidat, candidature, embauche, CV, « on recrute »… */
const MOTS_RECRUTEMENT = /\b(recrut\w*|emploi|candidat\w*|embauch\w*|cv|job|offre d.emploi|postul\w*|poseur.? recherch\w*|devenir (technicien|poseur))\b/i
export function estRecrutement(d: Pick<DemandeLG, 'besoin' | 'message' | 'details' | 'source'>): boolean {
  const textes = [d.besoin, d.message, d.source, ...Object.entries(d.details ?? {}).flatMap(([k, v]) => [k, typeof v === 'string' ? v : ''])]
  return textes.some((t) => typeof t === 'string' && MOTS_RECRUTEMENT.test(t))
}

/** Une demande LeadGold → les colonnes de `leads` (logique pure, testée par vitest) */
export function depuisLeadGold(d: DemandeLG) {
  const corps: Record<string, unknown> = { full_name: d.nom ?? '', telephone: d.telephone ?? '', email: d.email ?? '', dommage: d.besoin ?? '' }
  // « Code postal : 95470\nvehicule : Passat » → champs rangés (les « details » passent devant)
  for (const l of String(d.message ?? '').split('\n')) { const m = /^\s*([^:]{1,60}?)\s*:\s*(.+)$/.exec(l); if (m && !(m[1]! in corps)) corps[m[1]!] = m[2]!.trim() }
  for (const [k, v] of Object.entries(d.details ?? {})) if (typeof v === 'string' || typeof v === 'number') corps[k] = v
  const m = versLead(corps, 'LeadGold')
  if (!m.ok) return null
  const photos = (d.photos ?? []).filter((p) => typeof p === 'string' && /^https:\/\//.test(p)).slice(0, 10)
  const lead = { ...m.lead,
    source: `LeadGold · ${SOURCES[String(d.source ?? '').toLowerCase()] ?? (d.source || 'demande')}`.slice(0, 80),
    external_id: `lg:${d.id}`.slice(0, 100),
    notes: [m.lead.notes, photos.length ? `photos (liens valables 60 jours) :\n${photos.join('\n')}` : ''].filter(Boolean).join('\n').slice(0, 3500) || null,
  }
  return lead
}
