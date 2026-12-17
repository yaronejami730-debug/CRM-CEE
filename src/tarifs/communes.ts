// Les 1 285 communes et arrondissements d'Île-de-France (public/data/communes-idf.json), chargées une seule fois.
export interface Commune { code_insee: string; nom: string; dep: string; codes_postaux: string[]; population: number; lat: number; lon: number }

let CACHE: Promise<Commune[]> | null = null
export function chargerCommunes(): Promise<Commune[]> {
  CACHE ??= fetch('/data/communes-idf.json').then((r) => { if (!r.ok) throw new Error('Communes indisponibles'); return r.json() as Promise<Commune[]> }).catch((e) => { CACHE = null; throw e })
  return CACHE
}

const dist2 = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => ((a.lat - b.lat) * 111) ** 2 + ((a.lon - b.lon) * 73) ** 2

/**
 * Commune de la grille pour une adresse : code INSEE exact ; à Paris / Lyon / Marseille, l'arrondissement d'après le code postal (75015 → 75115) ;
 * sinon la commune dont le centre est le plus proche.
 */
export function trouverCommune(communes: Commune[], a: { insee?: string | null; codePostal?: string | null; lat?: number | null; lon?: number | null }): Commune | null {
  if (a.insee) { const c = communes.find((x) => x.code_insee === a.insee); if (c) return c }
  const cp = a.codePostal ?? ''
  if (/^750(0[1-9]|1\d|20)$/.test(cp)) { const c = communes.find((x) => x.code_insee === `751${cp.slice(3)}`); if (c) return c }
  if (a.lat != null && a.lon != null) {
    let best: Commune | null = null, bd = Infinity
    for (const c of communes) { const d = dist2(c, { lat: a.lat, lon: a.lon }); if (d < bd) { bd = d; best = c } }
    return best
  }
  return null
}
