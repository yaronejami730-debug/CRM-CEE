import { supabase } from '../supabase'
import { cached, sbData } from '../offline/cache'
import type { EquipVal } from '../dossiers/types'

export interface CalDossier {
  id: string; plaque: string; vin: string | null; marque: string | null; modele: string | null; annee: number | null; finition: string | null
  equipements: Record<string, EquipVal>; ref_pare_brise: string | null
  sent_to_calibreur_at: string; rapport_recu: boolean
  calibration_status: 'calibre' | 'non_calibre' | null; calibration_note: string | null; calibration_at: string | null; calibration_conforme: boolean | null
}

// Seule voie de lecture du calibreur : une fonction qui ne renvoie ni assurance ni montants.
export const qCalDossiers = () => cached('cal-dossiers', async () => {
  const { data, error } = await supabase.rpc('calibreur_dossiers')
  if (error) throw error
  return (data ?? []) as CalDossier[]
})
// Photos « calibreur » (sans GPS ni EXIF) et rapports : uniquement par fonctions, jamais de lecture directe des tables
export const qCalPhotos = (id: string) => cached(`cal-photos:${id}`, async () => {
  const { data, error } = await supabase.rpc('calibreur_photos', { p_dossier: id })
  if (error) throw error
  return (data ?? []) as { id: string; step_key: string; step_label: string; path: string }[]
})
export const qCalReports = (id: string) => cached(`cal-reports:${id}`, async () => {
  const { data, error } = await supabase.rpc('calibreur_rapports', { p_dossier: id })
  if (error) throw error
  return (data ?? []) as { id: string; label: string; path: string; created_at: string }[]
})
