import { supabase } from '../supabase'
import type { Dossier } from './types'

// Lecture de l’avis d’impôt / de l'attestation (fonction doc-extract) et état de remplissage du dossier. Le contenu des pièces ne transite jamais ici.
export type LectureKind = 'carte_grise' | 'attestation'
export interface Bilan { lus: string[]; remplis: string[]; deja_saisis: string[]; non_lus: string[] }
export type LectureResultat = ({ ok: true } & Bilan) | { ok: false; message: string }

export const CHAMPS: Record<LectureKind, { key: string; label: string; dossier: keyof Dossier }[]> = {
  carte_grise: [
    { key: 'plaque', label: 'Immatriculation', dossier: 'plaque' }, { key: 'vin', label: 'VIN', dossier: 'vin' }, { key: 'marque', label: 'Marque', dossier: 'marque' },
    { key: 'modele', label: 'Modèle', dossier: 'modele' }, { key: 'annee', label: 'Année', dossier: 'annee' }, { key: 'nom', label: 'Nom', dossier: 'client_nom' },
    { key: 'prenom', label: 'Prénom', dossier: 'client_prenom' }, { key: 'adresse_carte_grise', label: 'Adresse de l’avis d’impôt', dossier: 'adresse_carte_grise' },
  ],
  attestation: [
    { key: 'assureur', label: 'Assureur', dossier: 'assureur' }, { key: 'n_contrat', label: 'N° de contrat', dossier: 'n_contrat' },
  ],
}
const plein = (v: unknown) => v !== null && v !== undefined && String(v).trim() !== ''
/** État du dossier : champs remplis / manquants pour cette pièce (affiché en direct, sans rien relire) */
export function etatChamps(d: Partial<Dossier>, kind: LectureKind): { remplis: string[]; manquants: string[] } {
  // « adresse de l’avis d’impôt » n'existe que si la colonne est en base (migration 58) : sinon on ne la compte pas comme manquante
  const l = CHAMPS[kind].filter((c) => c.key !== 'adresse_carte_grise' || 'adresse_carte_grise' in d)
  return { remplis: l.filter((c) => plein(d[c.dossier])).map((c) => c.label), manquants: l.filter((c) => !plein(d[c.dossier])).map((c) => c.label) }
}
/** Libellé de champ (clé de l'IA → français) */
export const labelChamp = (key: string): string => Object.values(CHAMPS).flat().find((c) => c.key === key)?.label ?? key
/** La lecture automatique est « en cours » dans les 90 s qui suivent l'arrivée de la pièce, tant que rien n'a été rempli */
export const lectureEnCours = (recuLe: string | null | undefined, now: number, remplis: number): boolean => !!recuLe && remplis === 0 && now - new Date(recuLe).getTime() < 90_000

export async function lireDocument(dossierId: string, kind: LectureKind): Promise<LectureResultat> {
  const { data, error } = await supabase.functions.invoke('doc-extract', { body: { dossier_id: dossierId, kind } })
  if (error) {
    let m = 'Lecture impossible. Réessaie.'
    try { const r = (error as { context?: Response }).context; if (r) m = ((await r.json()) as { error?: string }).error ?? m } catch { /* message par défaut */ }
    return { ok: false, message: m }
  }
  const d = data as ({ ok: true } & Bilan) | { ok: false; message?: string }
  return d.ok ? d : { ok: false, message: d.message ?? 'Lecture impossible.' }
}
