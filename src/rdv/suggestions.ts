import type { Planning } from './planning'

// Moteur de suggestion de rendez-vous : pour un nouveau client, cherche dans les prochaines 48 h les créneaux qui s'insèrent le mieux dans la tournée
// du technicien (le moins de détour), sans jamais dépasser son maximum de rendez-vous par jour ni ses horaires. Ne décide pas : il classe, l'opérateur choisit.
export interface Pt { lat: number; lon: number }
export interface RdvPris extends Pt { id: string; label: string; debut: number; fin: number; /** département du rendez-vous (« 78 », « 95 »…) : sert à garder un technicien dans son secteur */ dep?: string }   // minutes depuis minuit
/** Minutes de trajet de a vers b, pour un départ à `departMin` (minutes depuis minuit) le `date` (AAAA-MM-JJ). */
export type Travel = (a: Pt, b: Pt, date: string, departMin: number) => Promise<number>

export interface Suggestion {
  date: string; debut: number; fin: number
  /** départ le plus tard possible sans décaler le rendez-vous suivant */ debutMax: number
  detourMin: number
  avant: { label: string; trajetMin: number } | null; apres: { label: string; trajetMin: number } | null
  depuisDepotMin: number | null
  /** le technicien a déjà son maximum de rendez-vous ce jour-là : le créneau reste possible, à la main de l'opérateur */ complet: boolean
  /** aucun autre rendez-vous ce jour-là : le technicien fait le trajet pour ce seul client */ isole: boolean
  qualite: 'optimal' | 'correct' | 'lointain'
  rdvsDuJour: number; position: number
}

const arrondiHaut = (m: number, pas = 15) => Math.ceil(m / pas) * pas
const arrondiBas = (m: number, pas = 15) => Math.floor(m / pas) * pas

export interface ContexteJour {
  date: string; client: Pt; depot: Pt | null; rdvs: RdvPris[]; planning: Planning; maxParJour: number; travel: Travel
  /** premier départ autorisé ce jour (aujourd'hui : maintenant + délai) et dernier (fin de l'horizon) */ minStart: number; maxStart: number
}

/** Toutes les insertions faisables du client dans la tournée d'un jour, avec leur détour. */
export async function suggererJour(c: ContexteJour): Promise<Suggestion[]> {
  const p = c.planning, seq = [...c.rdvs].sort((a, b) => a.debut - b.debut)
  const complet = seq.length >= c.maxParJour   // journée pleine : on propose quand même, marquée « complet » (l'opérateur décide)
  const out: Suggestion[] = []
  for (let i = 0; i <= seq.length; i++) {
    const prev = seq[i - 1] ?? null, next = seq[i] ?? null
    const departPrev = prev ? prev.fin : p.debutJour
    const origine: Pt | null = prev ?? c.depot, destination: Pt | null = next ?? c.depot
    const tPrev = origine ? await c.travel(origine, c.client, c.date, departPrev) : 0
    const debut = arrondiHaut(Math.max(departPrev + tPrev + (prev ? p.margeMin : 0), c.minStart))
    const fin = debut + p.dureeMaxMin
    const tNext = destination ? await c.travel(c.client, destination, c.date, fin) : 0
    let debutMax: number
    if (next) { debutMax = arrondiBas(next.debut - p.margeMin - tNext - p.dureeMaxMin); if (debut > debutMax) continue }
    else { debutMax = arrondiBas(p.finJour - p.dureeMaxMin); if (debut > debutMax) continue }
    if (debut > c.maxStart) continue
    const direct = origine && destination ? await c.travel(origine, destination, c.date, departPrev) : 0
    const detourMin = Math.max(0, Math.round(tPrev + tNext - direct))
    out.push({
      date: c.date, debut, fin, debutMax: Math.min(debutMax, c.maxStart), detourMin,
      avant: prev ? { label: prev.label, trajetMin: Math.round(tPrev) } : null, apres: next ? { label: next.label, trajetMin: Math.round(tNext) } : null,
      depuisDepotMin: !prev && c.depot ? Math.round(tPrev) : null, isole: seq.length === 0 && !!c.depot, rdvsDuJour: seq.length, position: i,
      complet, qualite: detourMin <= p.detourBonMin ? 'optimal' : detourMin <= p.detourMaxMin ? 'correct' : 'lointain',
    })
  }
  return out
}

const pad = (n: number) => String(n).padStart(2, '0')
export const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** Jours candidats dans l'horizon (jours travaillés seulement) avec leurs bornes de départ. */
export function joursCandidats(now: Date, p: Planning): { date: string; minStart: number; maxStart: number }[] {
  const debut = new Date(now.getTime() + p.delaiMinH * 3600_000), fin = new Date(now.getTime() + p.horizonH * 3600_000)
  const out: { date: string; minStart: number; maxStart: number }[] = []
  for (let d = new Date(debut.getFullYear(), debut.getMonth(), debut.getDate()); d <= fin; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    if (!p.joursOuvres.includes(d.getDay())) continue
    const date = isoDate(d)
    const minStart = date === isoDate(debut) ? Math.max(p.debutJour, arrondiHaut(debut.getHours() * 60 + debut.getMinutes())) : p.debutJour
    const maxStart = date === isoDate(fin) ? fin.getHours() * 60 + fin.getMinutes() : p.finJour
    if (minStart <= p.finJour - p.dureeMaxMin && minStart <= maxStart) out.push({ date, minStart, maxStart })
  }
  return out
}

/** Les meilleures suggestions sur l'horizon : le moins de détour d'abord, puis le plus tôt. */
export async function suggerer(o: { now: Date; client: Pt; depot: Pt | null; rdvsParJour: Record<string, RdvPris[]>; planning: Planning; maxParJour: number; travel: Travel; max?: number }): Promise<Suggestion[]> {
  const jours = joursCandidats(o.now, o.planning)
  const parJour = await Promise.all(jours.map((j) => suggererJour({ date: j.date, client: o.client, depot: o.depot, rdvs: o.rdvsParJour[j.date] ?? [], planning: o.planning, maxParJour: o.maxParJour, travel: o.travel, minStart: j.minStart, maxStart: j.maxStart })))
  return parJour.flat().sort((a, b) => (a.detourMin + (a.complet ? 90 : 0)) - (b.detourMin + (b.complet ? 90 : 0)) || a.date.localeCompare(b.date) || a.debut - b.debut).slice(0, o.max ?? 6)
}

// ===== Secteur du jour : un technicien reste dans son secteur (mesuré par la ROUTE, pas à vol d'oiseau) =====
export const PENALITE_AUTRE_SECTEUR = 150, PENALITE_DOUBLON_SECTEUR = 60   // minutes de détour « équivalentes »
export type SecteurEtat = 'meme' | 'libre' | 'autre' | 'doublon'
export interface Secteur { etat: SecteurEtat; /** départements de sa journée */ deps: string[]; /** temps de route jusqu'au rendez-vous le plus proche de sa journée (ou jusqu'à son point de départ si la journée est vide), en minutes */ minProche: number | null; penalite: number }
const NOTRE_DAME: Pt = { lat: 48.8534, lon: 2.3488 }
/** Distance à vol d'oiseau en km (haversine) : sert seulement à situer le technicien (Paris, couronne, grande couronne), jamais à décider d'un secteur */
export function distKm(a: Pt, b: Pt): number {
  const R = 6371, rad = (d: number) => (d * Math.PI) / 180, dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}
/** Temps de route maximum (minutes) entre deux rendez-vous d'un même secteur, selon l'endroit où travaille le technicien :
 *  35 min dans Paris et la petite couronne (circulation lente), 40 min en couronne, 50 min en grande couronne (routes rapides, rendez-vous plus espacés). */
export function limiteSecteurMin(ancre: Pt): number {
  const r = distKm(ancre, NOTRE_DAME)
  return r < 12 ? 35 : r < 30 ? 40 : 50
}
/** Où se place ce client dans la journée de ce technicien ? Les temps sont des temps de ROUTE (`travel`, trafic Mapbox quand la clé est là, sinon estimation du moteur).
 *  - il a déjà des rendez-vous ce jour-là : dans la limite de route du plus proche = « meme » (bonus), au-delà = « autre » (hors secteur : non proposé) ;
 *  - journée vide : le client doit être dans la limite de route de son point de départ, sinon « autre » ; sinon « libre », sauf si un collègue non complet
 *    travaille déjà le département du client ce jour-là (« doublon » : on évite d'ouvrir un deuxième technicien dans la même zone). */
export async function secteurDuJour(o: { depot?: Pt | null; client: Pt | null; clientDep: string | null | undefined; sesRdvs: RdvPris[]; collegues: { rdvs: RdvPris[]; max: number }[]; travel: (a: Pt, b: Pt) => Promise<number> }): Promise<Secteur> {
  const deps = [...new Set(o.sesRdvs.map((r) => r.dep).filter((d): d is string => !!d))]
  if (o.client && o.sesRdvs.length) {
    const temps = await Promise.all(o.sesRdvs.map((r) => o.travel(o.client!, r).catch(() => Infinity)))
    const k = temps.indexOf(Math.min(...temps)), minProche = temps[k]!
    if (!Number.isFinite(minProche)) return { etat: 'libre', deps, minProche: null, penalite: 0 }   // trajet inconnu : on ne bloque pas
    return minProche <= limiteSecteurMin(o.sesRdvs[k]!) ? { etat: 'meme', deps, minProche, penalite: -10 } : { etat: 'autre', deps, minProche, penalite: PENALITE_AUTRE_SECTEUR }
  }
  if (o.client && o.depot) {
    const t = await o.travel(o.depot, o.client).catch(() => Infinity)
    if (Number.isFinite(t) && t > limiteSecteurMin(o.depot)) return { etat: 'autre', deps, minProche: t, penalite: PENALITE_AUTRE_SECTEUR }
  }
  if (!o.clientDep) return { etat: 'libre', deps, minProche: null, penalite: 0 }
  const doublon = o.collegues.some((c) => c.rdvs.length < c.max && c.rdvs.some((r) => r.dep === o.clientDep))
  return doublon ? { etat: 'doublon', deps, minProche: null, penalite: PENALITE_DOUBLON_SECTEUR } : { etat: 'libre', deps, minProche: null, penalite: 0 }
}
