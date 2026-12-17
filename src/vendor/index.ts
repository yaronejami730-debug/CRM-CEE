// Moteurs fournis tels quels (src/vendor/*.js) : ils se posent sur `window` / `globalThis`. Ce fichier les charge et en donne des types.
import './tarif-technicien.js'
import './meteo-parkings.js'

export interface PointKm { x: number; y: number }
export interface CommuneKm extends PointKm { pop: number }
export type Creneau = 'pointe' | 'journee' | 'creuse'
export interface OptionsTarif {
  depart?: PointKm | null; N?: number; jMin?: number; jMax?: number; coefRoute?: number; creneau?: Creneau; base?: 'temps' | 'km'
  conso?: number; prixCarburant?: number; prixMin?: number; prixMax?: number; pas?: number; seed?: number; onProgress?: (fraction: number) => void
}
export interface ResultatTarifs { km: number[]; minFluide: number[]; minTrafic: number[]; litres: number[]; essence: number[]; prix: number[]; bMin: number; bMax: number; base: 'temps' | 'km'; simulations: number }
export interface Trajet { km: number; minFluide: number; minTrafic: number; litres: number; essence: number }
export interface TarifApi {
  calculerTarifs(communes: CommuneKm[], opts: OptionsTarif): Promise<ResultatTarifs>
  estimerTrajet(latA: number, lonA: number, latB: number, lonB: number, opts?: { coefRoute?: number; creneau?: Creneau; conso?: number; prixCarburant?: number }): Trajet
  kmFromGps(lat: number, lon: number): PointKm
}
export interface Lieu { lat: number; lon: number; label: string; codePostal?: string; commune?: string; codeInsee?: string; score?: number }
export interface MeteoParkingsApi {
  geocoderAdresse(adresse: string): Promise<Lieu | null>
  parkingsProches<T extends { lat: number; lon: number }>(lat: number, lon: number, parkings: T[], n?: number, coefRoute?: number): (T & { km: number; itineraire: string })[]
}
// même cible que les moteurs : `window` dans le navigateur, `globalThis` sinon
const g = (typeof window !== 'undefined' ? window : globalThis) as unknown as { TarifTechnicien: TarifApi; MeteoParkings: MeteoParkingsApi }
export const TarifTechnicien: TarifApi = g.TarifTechnicien
export const MeteoParkings: MeteoParkingsApi = g.MeteoParkings
