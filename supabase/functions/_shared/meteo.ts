// Météo du rendez-vous et parkings couverts : logique pure, partagée par le navigateur (src/rdv) et les fonctions Edge (meteo-recheck).
// Aucune clé : Open-Meteo et la Géoplateforme sont gratuites. Toutes les distances et durées sont des ESTIMATIONS.

export interface MeteoSeuils { seuilProba: number; seuilMm: number; tempMin: number }
export const SEUILS_DEFAUT: MeteoSeuils = { seuilProba: 40, seuilMm: 0.3, tempMin: 5 }
/** Open-Meteo ne prévoit que 16 jours (aujourd'hui + 15) : au-delà, « trop tôt pour savoir ». */
export const HORIZON_JOURS = 15

export type Verdict = 'favorable' | 'pluie' | 'trop_tot'
export interface HeureMeteo { heure: number; proba: number; mm: number; temp: number | null; code: number | null }
export interface ResultatMeteo { verdict: Verdict; probaMax: number | null; pluieMm: number | null; tempMin: number | null; froid: boolean; heures: HeureMeteo[] }

/** Seuils lus dans app_settings.meteo : toute valeur absente ou absurde retombe sur la valeur par défaut. */
export function seuilsDe(v: unknown): MeteoSeuils {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const num = (x: unknown, d: number, min: number, max: number) => (typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max ? x : d)
  return { seuilProba: num(o.seuilProba, SEUILS_DEFAUT.seuilProba, 0, 100), seuilMm: num(o.seuilMm, SEUILS_DEFAUT.seuilMm, 0, 50), tempMin: num(o.tempMin, SEUILS_DEFAUT.tempMin, -30, 30) }
}

const jourUtc = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return Date.UTC(y!, m! - 1, d!) / 86400_000 }
/** Nombre de jours entre aujourd'hui et la date du rendez-vous (dates AAAA-MM-JJ ; négatif = passé). */
export const joursAvant = (date: string, aujourdhui: string): number => Math.round(jourUtc(date) - jourUtc(aujourdhui))

/** Date et heure à Paris d'un instant (pour savoir quelle tâche planifiée lancer, quelle que soit l'heure d'été). */
export function parisMaintenant(d = new Date()): { date: string; heure: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]))
  return { date: `${p.year}-${p.month}-${p.day}`, heure: Number(p.hour) }
}

/** Créneau par défaut quand seule la demi-journée est connue. */
export function creneauHeures(creneau: string | null | undefined, debut: string | null | undefined, fin: string | null | undefined): [number, number] {
  // début arrondi à l'heure inférieure, fin à l'heure supérieure (9h30 → 12h30 couvre les heures 9, 10, 11 et 12)
  const h = (t: string | null | undefined, haut: boolean) => (t && /^\d{1,2}:\d{2}/.test(t) ? Number(t.split(':')[0]) + (haut && Number(t.split(':')[1]) > 0 ? 1 : 0) : null)
  const d = h(debut, false)
  if (d != null) { const f = h(fin, true); return [d, f != null && f > d ? Math.min(f, 24) : Math.min(d + 3, 24)] }
  if (/^matin$/i.test(creneau ?? '')) return [8, 12]   // « Matin » ; l'ancien format « matin » (avant le 21/11/2026) reste lu
  if (/^apr[eè]s-midi$/i.test(creneau ?? '')) return [13, 18]
  return [8, 18]
}

export const prevuUrl = (lat: number, lon: number, date: string) =>
  `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=precipitation_probability,precipitation,temperature_2m,weather_code&timezone=Europe%2FParis&start_date=${date}&end_date=${date}`

/** Réponse Open-Meteo → heures du créneau [debut, fin[ (une heure au moins). */
export function heuresDuCreneau(json: unknown, debut: number, fin: number): HeureMeteo[] {
  const h = (json as { hourly?: { time?: string[]; precipitation_probability?: (number | null)[]; precipitation?: (number | null)[]; temperature_2m?: (number | null)[]; weather_code?: (number | null)[] } } | null)?.hourly
  if (!h?.time) return []
  const last = Math.max(fin, debut + 1)
  return h.time.map((t, i) => ({ heure: Number(t.slice(11, 13)), proba: h.precipitation_probability?.[i] ?? 0, mm: h.precipitation?.[i] ?? 0, temp: h.temperature_2m?.[i] ?? null, code: h.weather_code?.[i] ?? null }))
    .filter((x) => x.heure >= debut && x.heure < last)
}

/** Règle : favorable si la probabilité de pluie max reste SOUS le seuil ET le cumul de pluie reste SOUS le seuil. Avertissement de froid à part. */
export function jugerMeteo(heures: HeureMeteo[], seuils: MeteoSeuils, jours: number): ResultatMeteo {
  if (jours > HORIZON_JOURS || !heures.length) return { verdict: 'trop_tot', probaMax: null, pluieMm: null, tempMin: null, froid: false, heures }
  const probaMax = Math.max(0, ...heures.map((x) => x.proba))
  const pluieMm = Math.round(heures.reduce((s, x) => s + x.mm, 0) * 10) / 10
  const temps = heures.map((x) => x.temp).filter((t): t is number => t != null)
  const tempMin = temps.length ? Math.min(...temps) : null
  return { verdict: probaMax < seuils.seuilProba && pluieMm < seuils.seuilMm ? 'favorable' : 'pluie', probaMax, pluieMm, tempMin, froid: tempMin != null && tempMin < seuils.tempMin, heures }
}

/** Faut-il alerter l'équipe ? Seulement quand le verdict bascule entre favorable et pluie (ou première prévision de pluie). */
export function alerteChangement(avant: Verdict | null | undefined, apres: Verdict): 'pluie' | 'favorable' | null {
  if (apres === 'trop_tot' || avant === apres) return null
  if (apres === 'pluie') return 'pluie'
  return avant === 'pluie' ? 'favorable' : null
}

export async function lireMeteo(lat: number, lon: number, date: string, debut: number, fin: number, seuils: MeteoSeuils, aujourdhui: string,
  cache?: Map<string, { t: number; json: unknown }>, f: typeof fetch = fetch): Promise<ResultatMeteo> {
  const jours = joursAvant(date, aujourdhui)
  if (jours > HORIZON_JOURS) return jugerMeteo([], seuils, jours)
  // cache d'une heure par couple (lieu arrondi à 0,01°, date)
  const cle = `${lat.toFixed(2)},${lon.toFixed(2)},${date}`
  const hit = cache?.get(cle)
  let json: unknown
  if (hit && Date.now() - hit.t < 3600_000) json = hit.json
  else {
    const r = await f(prevuUrl(Number(lat.toFixed(2)), Number(lon.toFixed(2)), date))
    if (!r.ok) throw new Error(`Météo indisponible (${r.status})`)
    json = await r.json()
    cache?.set(cle, { t: Date.now(), json })
  }
  return jugerMeteo(heuresDuCreneau(json, debut, fin), seuils, jours)
}

// ===== Parkings =====
export interface ParkingLite { id?: string; nom: string; commune?: string | null; type?: string | null; lat: number; lon: number; hauteur_cm?: number | null; places?: number | null; statut: string }
export const STATUT_LABEL: Record<string, string> = { confirme: 'Confirmé', officiel: 'Officiel', osm: 'OpenStreetMap', a_verifier: 'À vérifier', terrain: 'Validé sur place', ko: 'Non viable' }
const CONFIRMES = ['confirme', 'terrain']

export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371, rad = Math.PI / 180, dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}

/** Parkings utilisables : jamais les « ko », jamais ceux dont la hauteur connue est inférieure à celle du véhicule ; option « confirmés seulement ». */
export function parkingsUtilisables<T extends ParkingLite>(liste: T[], o: { hauteurM?: number | null; confirmesSeulement?: boolean } = {}): T[] {
  return liste.filter((p) => p.statut !== 'ko'
    && !(o.hauteurM != null && p.hauteur_cm != null && p.hauteur_cm < Math.round(o.hauteurM * 100))
    && (!o.confirmesSeulement || CONFIRMES.includes(p.statut)))
}

/** Les n plus proches (distance routière estimée = vol d'oiseau × 1,3). */
export function plusProches<T extends ParkingLite>(lat: number, lon: number, liste: T[], n = 5, coefRoute = 1.3): (T & { km: number })[] {
  return liste.map((p) => ({ ...p, km: Math.round(distanceKm(lat, lon, p.lat, p.lon) * coefRoute * 10) / 10 })).sort((a, b) => a.km - b.km).slice(0, n)
}

export const itineraireUrl = (lat: number, lon: number, p: { lat: number; lon: number }) =>
  `https://www.google.com/maps/dir/?api=1&origin=${lat},${lon}&destination=${p.lat},${p.lon}`
export const streetViewUrl = (p: { lat: number; lon: number }) => `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${p.lat},${p.lon}`

// ===== Messages =====
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi']
export const dateLongue = (date: string) => { const d = new Date(`${date}T12:00:00Z`); return `${JOURS[d.getUTCDay()]} ${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}` }
export const heureCourte = (t: string | null | undefined) => (t && /^\d{1,2}:\d{2}/.test(t) ? `${Number(t.split(':')[0])}h${t.split(':')[1] === '00' ? '' : t.split(':')[1]}` : null)

/** SMS du lieu de rendez-vous (veille, 18 h). Envoyé seulement après validation de l'équipe. La mention STOP est ajoutée à l'envoi. */
export function smsLieu(o: { prenom?: string | null; date: string; debut?: string | null; fin?: string | null; lieu: string; parking: boolean }): string {
  const h1 = heureCourte(o.debut), h2 = heureCourte(o.fin)
  const quand = `${dateLongue(o.date)}${h1 ? ` à partir de ${h1}${h2 ? ` (jusqu'à ${h2})` : ''}` : ''}`
  const ou = o.parking ? `Pour être à l'abri de la pluie, rendez-vous dans le parking couvert : ${o.lieu}.` : `Lieu : ${o.lieu}.`
  return `Eco Habitat : ${o.prenom ? `${o.prenom}, ` : ''}votre intervention est prévue ${quand}. ${ou}`.slice(0, 300)
}

/** Message d'alerte à l'équipe quand le verdict change. */
export function messageAlerte(o: { numero: string | null; plaque: string | null; date: string; sens: 'pluie' | 'favorable'; probaMax: number | null; pluieMm: number | null; parkings: string[]; parkingActuel?: string | null }): string {
  const tete = `Dossier ${o.numero ?? o.plaque ?? ''} du ${dateLongue(o.date)} : `
  if (o.sens === 'pluie') return `${tete}pluie probable (${o.probaMax ?? '?'} %, ${o.pluieMm ?? '?'} mm). Proposer un parking couvert au client${o.parkings.length ? ` : ${o.parkings.join(' ; ')}` : ''}.`
  return `${tete}temps redevenu favorable (${o.probaMax ?? '?'} %, ${o.pluieMm ?? '?'} mm).${o.parkingActuel ? ` Proposer de revenir à l'adresse du client (parking prévu : ${o.parkingActuel}).` : ''}`
}
