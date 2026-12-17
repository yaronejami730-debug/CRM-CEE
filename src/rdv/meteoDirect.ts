// Météo en direct : conditions actuelles (Open-Meteo, gratuit, sans clé) et radar de pluie (RainViewer, gratuit, sans clé).
export interface MeteoActuelle { temp: number; pluieMm: number; vent: number; code: number; heure: string }


const CACHE = new Map<string, { t: number; p: Promise<MeteoActuelle> }>()
/** Conditions actuelles au point donné (mises en cache 10 minutes, position arrondie à 0,02°). */
export function meteoActuelle(lat: number, lon: number): Promise<MeteoActuelle> {
  const k = `${lat.toFixed(2)},${lon.toFixed(2)}`, hit = CACHE.get(k)
  if (hit && Date.now() - hit.t < 600_000) return hit.p
  const p = fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&current=temperature_2m,precipitation,weather_code,wind_speed_10m&timezone=Europe%2FParis`)
    .then(async (r) => {
      const j = (await r.json()) as { current?: { temperature_2m: number; precipitation: number; weather_code: number; wind_speed_10m: number; time: string } }
      if (!r.ok || !j.current) throw new Error('Météo indisponible')
      const c = j.current
      return { temp: c.temperature_2m, pluieMm: c.precipitation, vent: c.wind_speed_10m, code: c.weather_code, heure: c.time.slice(11, 16) }
    })
  p.catch(() => CACHE.delete(k))
  CACHE.set(k, { t: Date.now(), p })
  return p
}

export interface Radar {
  url: (z: number, x: number, y: number) => string; heure: string
  /** vrai si le radar détecte de la pluie quelque part sur l'Île-de-France (une tuile vide pèse ~334 octets) */
  pluieIdf: () => Promise<boolean>
}
/** Dernier zoom pour lequel RainViewer fournit des images (au-delà : « Zoom Level Not Supported »). */
export const RADAR_ZOOM_MAX = 7
let RADAR: { t: number; p: Promise<Radar> } | null = null
/** Dernière image radar de pluie (réactualisée toutes les 5 minutes). */
export function radarPluie(): Promise<Radar> {
  if (RADAR && Date.now() - RADAR.t < 300_000) return RADAR.p
  const p = fetch('https://api.rainviewer.com/public/weather-maps.json').then(async (r) => {
    const j = (await r.json()) as { host: string; radar?: { past?: { time: number; path: string }[] } }
    const past = j.radar?.past ?? [], f = past[past.length - 1]
    if (!r.ok || !f) throw new Error('Radar indisponible')
    const url = (z: number, x: number, y: number) => `${j.host}${f.path}/256/${z}/${x}/${y}/2/1_1.png`
    const pluieIdf = async () => {
      const tuiles: [number, number][] = [[64, 43], [65, 43], [64, 44], [65, 44]]   // les 4 tuiles zoom 7 de l'Île-de-France
      const poids = await Promise.all(tuiles.map(([x, y]) => fetch(url(RADAR_ZOOM_MAX, x, y)).then((r) => r.blob()).then((b) => b.size).catch(() => 0)))
      return poids.some((n) => n > 450)
    }
    return { url, pluieIdf, heure: new Date(f.time * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }) }
  })
  p.catch(() => { RADAR = null })
  RADAR = { t: Date.now(), p }
  return p
}

export interface TempRdv { actuelle: number | null; prevue: number | null; /** probabilité de pluie à l'heure du rendez-vous (%) */ pluieProba: number | null; /** cumul de pluie prévu sur l'heure (mm) */ pluieMm: number | null }
const CACHE_T = new Map<string, Promise<TempRdv>>()
/** Météo à l'adresse du rendez-vous : température actuelle, température et pluie prévues à l'heure du rendez-vous (`date` AAAA-MM-JJ, `heure` décimale ; prévision jusqu'à 16 jours). */
export function temperatureRdv(lat: number, lon: number, date: string, heure: number): Promise<TempRdv> {
  const k = `${lat.toFixed(2)},${lon.toFixed(2)}@${date}T${Math.floor(heure)}`
  let p = CACHE_T.get(k)
  if (!p) {
    p = fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&current=temperature_2m&hourly=temperature_2m,precipitation_probability,precipitation&start_date=${date}&end_date=${date}&timezone=Europe%2FParis`)
      .then(async (r) => {
        const j = (await r.json()) as { current?: { temperature_2m: number }; hourly?: { temperature_2m: (number | null)[]; precipitation_probability: (number | null)[]; precipitation: (number | null)[] } }
        if (!r.ok || !j.current) throw new Error('Température indisponible')
        const h0 = Math.min(23, Math.max(0, Math.floor(heure))), h1 = Math.min(23, h0 + 1)
        const t = j.hourly?.temperature_2m ?? [], a = t[h0], b = t[h1] ?? a
        const prevue = typeof a === 'number' ? Math.round((a + ((typeof b === 'number' ? b : a) - a) * (heure - h0)) * 10) / 10 : null
        // pluie : le pire de l'heure du rendez-vous et de l'heure suivante (une intervention dure plus d'une heure)
        const pp = [j.hourly?.precipitation_probability?.[h0], j.hourly?.precipitation_probability?.[h1]].filter((x): x is number => typeof x === 'number')
        const pm = [j.hourly?.precipitation?.[h0], j.hourly?.precipitation?.[h1]].filter((x): x is number => typeof x === 'number')
        return { actuelle: j.current.temperature_2m, prevue, pluieProba: pp.length ? Math.max(...pp) : null, pluieMm: pm.length ? Math.round(pm.reduce((s, x) => s + x, 0) * 10) / 10 : null }
      })
    p.catch(() => CACHE_T.delete(k))
    CACHE_T.set(k, p)
  }
  return p
}
export const degres = (t: number | null) => (t == null ? '—' : `${Math.round(t)} °C`)
/** Pluie prévue au rendez-vous ? (mêmes seuils que le réglage Météo : 40 % et 0,3 mm par défaut) */
export function pluiePrevue(t: TempRdv | null | undefined, seuilProba = 40, seuilMm = 0.3): boolean {
  return !!t && ((t.pluieProba != null && t.pluieProba >= seuilProba) || (t.pluieMm != null && t.pluieMm >= seuilMm))
}
