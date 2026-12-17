import { getFix } from '../lib/geo'
import { appeler, EN_ATTENTE } from '../offline/ecrire'
import type { StatutDossier } from './types'

// Sans réseau, le changement de statut est mis en file d'attente et rejoué au retour du réseau (la base vérifie alors preuves et droits).
// Renvoie un texte d'erreur, ou null si c'est passé (tout de suite ou en attente).
export type ResultatStatut = { error: string | null; enAttente: boolean }

// Forçage de statut : super administrateur uniquement, motif obligatoire (3 à 500 caractères). Vérifié et tracé par la base (action « statut_force »).
export async function forceStatus(id: string, statut: StatutDossier, motif: string): Promise<string | null> {
  const fix = await getFix(2500)
  const r = await appeler('force_status', { p_dossier: id, p_statut: statut, p_motif: motif, p_lat: fix?.lat ?? null, p_lng: fix?.lng ?? null, p_acc: fix?.accuracy ?? null }, `Statut forcé : ${statut}`, id)
  return r.ok ? null : r.error ?? 'Changement impossible.'
}

// Avance automatique (jamais en arrière) : la base vérifie les preuves et les droits. Renvoie un texte d'erreur ou null.
export async function advanceStatus(id: string, statut: StatutDossier): Promise<string | null> {
  const fix = await getFix(3000)
  const r = await appeler('advance_status', { p_dossier: id, p_target: statut, p_lat: fix?.lat ?? null, p_lng: fix?.lng ?? null, p_acc: fix?.accuracy ?? null }, `Statut : ${statut}`, id)
  return r.ok ? null : r.error ?? 'Changement impossible.'
}

export { EN_ATTENTE }
