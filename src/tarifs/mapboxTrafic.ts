// Temps de trajet avec le trafic réel et l'heure de départ : API Mapbox Directions, profil « driving-traffic » (trafic en direct + historique par heure).
// Jeton public (pk.) dans VITE_MAPBOX_TOKEN. Une requête par couple (itinéraire, date, heure) ; résultats gardés en mémoire pour ne pas dépasser le quota gratuit.
import type { PointJour } from './trajetHoraire'

const TOKEN = import.meta.env.VITE_MAPBOX_TOKEN as string | undefined
export const traficDisponible = !!TOKEN

export interface Pt { lat: number; lon: number }
export interface TrajetReel { minutes: number; km: number }
const CACHE = new Map<string, Promise<TrajetReel>>()

/** Mapbox refuse un départ dans le passé (« depart_at must be in the future ») : on ne le transmet que s'il est à venir, sinon trafic en direct. */
export function departAt(quand: string, now: Date = new Date()): string {
  const t = new Date(quand).getTime()   // « AAAA-MM-JJThh:mm » sans fuseau = heure locale du navigateur, comme l'affichage
  return Number.isFinite(t) && t > now.getTime() + 60_000 ? `&depart_at=${encodeURIComponent(quand)}` : ''
}
/** GET Mapbox ; si le départ prévu est refusé (date trop lointaine, hors fenêtre), on réessaie sans heure de départ : la route réelle vaut mieux qu'une ligne droite. */
async function directions(url: string, quand: string): Promise<{ routes?: { duration: number; distance: number; geometry: { coordinates: [number, number][] } }[]; message?: string }> {
  const essai = async (avecHeure: boolean) => { const r = await fetch(`${url}${avecHeure ? departAt(quand) : ''}&access_token=${TOKEN}`); const j = await r.json(); return { ok: r.ok && !!j.routes?.[0], j, status: r.status } }
  let x = await essai(true)
  if (!x.ok && departAt(quand)) x = await essai(false)
  if (!x.ok) throw new Error(x.j.message ?? `Mapbox ${x.status}`)
  return x.j
}

/** Trajet voiture avec le trafic prévu au départ de `quand` (« AAAA-MM-JJThh:mm », heure locale du point de départ). */
export function trajetReel(a: Pt, b: Pt, quand: string): Promise<TrajetReel> {
  if (!TOKEN) return Promise.reject(new Error('Jeton Mapbox absent'))
  const k = `${a.lat.toFixed(4)},${a.lon.toFixed(4)};${b.lat.toFixed(4)},${b.lon.toFixed(4)}@${quand}`
  let p = CACHE.get(k)
  if (!p) {
    p = directions(`https://api.mapbox.com/directions/v5/mapbox/driving-traffic/${a.lon},${a.lat};${b.lon},${b.lat}?overview=false`, quand)
      .then((j) => ({ minutes: j.routes![0]!.duration / 60, km: j.routes![0]!.distance / 1000 }))
    p.catch(() => CACHE.delete(k))
    CACHE.set(k, p)
  }
  return p
}

const hh = (h: number) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`

/** Durée pour chaque heure ronde de la journée `date` (« AAAA-MM-JJ ») : 5 h → 22 h, 6 requêtes à la fois. */
export async function courbeReelle(a: Pt, b: Pt, date: string, debut = 5, fin = 22): Promise<{ points: PointJour[]; km: number }> {
  const heures: number[] = []
  for (let h = debut; h <= fin; h++) heures.push(h)
  const res: TrajetReel[] = []
  for (let i = 0; i < heures.length; i += 6) res.push(...(await Promise.all(heures.slice(i, i + 6).map((h) => trajetReel(a, b, `${date}T${hh(h)}`)))))
  return { points: heures.map((h, i) => ({ h, min: res[i]!.minutes })), km: res[0]!.km }
}

export interface Chemin { coords: [number, number][]; minutes: number; km: number }
/** Chemin principal (celui que Mapbox retient) et chemins alternatifs (non retenus). */
export interface Itineraire extends Chemin { alternatives: Chemin[] }
const CACHE_I = new Map<string, Promise<Itineraire>>()
/** Tracé du chemin (lon, lat) avec la durée au départ de `quand`. */
export function itineraire(a: Pt, b: Pt, quand: string): Promise<Itineraire> {
  if (!TOKEN) return Promise.reject(new Error('Jeton Mapbox absent'))
  const k = `${a.lat.toFixed(4)},${a.lon.toFixed(4)};${b.lat.toFixed(4)},${b.lon.toFixed(4)}@${quand}`
  let p = CACHE_I.get(k)
  if (!p) {
    p = directions(`https://api.mapbox.com/directions/v5/mapbox/driving-traffic/${a.lon},${a.lat};${b.lon},${b.lat}?overview=full&geometries=geojson&alternatives=true`, quand)
      .then((j) => {
        const ch = (rt: { duration: number; distance: number; geometry: { coordinates: [number, number][] } }): Chemin => ({ coords: rt.geometry.coordinates, minutes: rt.duration / 60, km: rt.distance / 1000 })
        return { ...ch(j.routes![0]!), alternatives: j.routes!.slice(1).map(ch) }
      })
    p.catch(() => CACHE_I.delete(k))
    CACHE_I.set(k, p)
  }
  return p
}
