import { supabase } from '../supabase'
import { seuilsDe, type MeteoSeuils } from '../../supabase/functions/_shared/meteo'
import { calculerGrille, tarifsDe, type Grille, type Partenaire, type TarifReglages } from './grille'

// Lectures et écritures de la grille (base de données) ; le calcul lui-même est pur : grille.ts
export async function lireReglages(): Promise<{ tarifs: TarifReglages; meteo: MeteoSeuils }> {
  const { data } = await supabase.from('app_settings').select('key,value').in('key', ['tarifs', 'meteo'])
  const m = Object.fromEntries((data ?? []).map((r) => [r.key as string, r.value]))
  return { tarifs: tarifsDe(m.tarifs), meteo: seuilsDe(m.meteo) }
}

export async function enregistrerGrille(contactId: string, g: Grille, params: unknown) {
  return supabase.from('partenaires_tarif').update({ grille: g, grille_params: params, grille_calculee_at: new Date().toISOString() }).eq('contact_id', contactId)
}

/** Calcule la grille d'un partenaire puis l'enregistre avec les réglages utilisés (qui servent à repérer une grille périmée). */
export async function recalculerEtEnregistrer(p: Partenaire, r: TarifReglages, communes: { code_insee: string; lat: number; lon: number; population: number }[], onProgress?: (f: number) => void) {
  const { grille, params } = await calculerGrille(p, r, communes, onProgress)
  const { error } = await enregistrerGrille(p.contact_id, grille, params)
  if (error) throw new Error(error.message.replace(/^.*?: /, ''))
  return { ...p, grille, grille_params: params, grille_calculee_at: new Date().toISOString() } as Partenaire
}
