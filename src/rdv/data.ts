import { supabase } from '../supabase'
import { lireMeteo, seuilsDe, type MeteoSeuils, type ParkingLite, type ResultatMeteo } from '../../supabase/functions/_shared/meteo'
import type { TarifReglages } from '../tarifs/grille'
import { lireReglages } from '../tarifs/grilleApi'

export interface Parking extends ParkingLite { id: string; dep?: string | null; adresse?: string | null; sources?: string[] | null; verifie_le?: string | null; verif_source?: string | null; remarque?: string | null }
const COLS = 'id,nom,commune,dep,adresse,lat,lon,type,hauteur_cm,places,sources,statut,verifie_le,verif_source,remarque'

/** Parkings de la base (les « ko » restent lisibles dans l'administration, jamais proposés). */
export async function chargerParkings(): Promise<Parking[]> {
  const out: Parking[] = []
  for (let from = 0; from < 5000; from += 1000) {   // la base plafonne chaque lecture à 1 000 lignes
    const { data, error } = await supabase.from('parkings').select(COLS).order('nom').range(from, from + 999)
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as Parking[]))
    if ((data ?? []).length < 1000) break
  }
  return out
}

// Réglages lus une fois par session (rechargés après 5 minutes) : seuils météo et paramètres de tarif
let REG: { t: number; p: Promise<{ tarifs: TarifReglages; meteo: MeteoSeuils }> } | null = null
export function reglages() {
  if (!REG || Date.now() - REG.t > 300_000) REG = { t: Date.now(), p: lireReglages() }
  return REG.p
}
export const oublierReglages = () => { REG = null }
export { seuilsDe }

// Cache météo d'une heure par couple (lieu arrondi à 0,01°, date) : partagé par tous les dossiers ouverts
const CACHE = new Map<string, { t: number; json: unknown }>()
export const meteoRdv = (lat: number, lon: number, date: string, debut: number, fin: number, seuils: MeteoSeuils, aujourdhui: string): Promise<ResultatMeteo> =>
  lireMeteo(lat, lon, date, debut, fin, seuils, aujourdhui, CACHE)

export const aujourdhuiISO = () => new Date().toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' })
