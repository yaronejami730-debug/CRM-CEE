// Prix des carburants : données ouvertes du gouvernement (prix-carburants.gouv.fr, flux instantané), moyenne des stations d'Île-de-France. Gratuit, sans clé.
export type Carburant = 'gazole' | 'e10' | 'sp95' | 'sp98' | 'e85' | 'gplc'
export const CARBURANTS: { key: Carburant; label: string; champ: string }[] = [
  { key: 'gazole', label: 'Gazole', champ: 'gazole_prix' }, { key: 'e10', label: 'SP95-E10', champ: 'e10_prix' }, { key: 'sp95', label: 'SP95', champ: 'sp95_prix' },
  { key: 'sp98', label: 'SP98', champ: 'sp98_prix' }, { key: 'e85', label: 'E85', champ: 'e85_prix' }, { key: 'gplc', label: 'GPL', champ: 'gplc_prix' },
]
export const carburantDe = (v: unknown): Carburant => (CARBURANTS.some((c) => c.key === v) ? (v as Carburant) : 'gazole')

export interface PrixCarburants { prix: Record<Carburant, number | null>; stations: number }
let CACHE: { t: number; p: Promise<PrixCarburants> } | null = null
/** Prix moyen au litre de chaque carburant dans les stations d'Île-de-France (mis en cache 1 h). */
export function prixCarburantsIdf(): Promise<PrixCarburants> {
  if (CACHE && Date.now() - CACHE.t < 3600_000) return CACHE.p
  const select = CARBURANTS.map((c) => `avg(${c.champ}) as ${c.key}`).join(', ') + ', count(*) as n'
  const url = `https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/records?select=${encodeURIComponent(select)}&where=${encodeURIComponent('region="Île-de-France"')}&limit=1`
  const p = fetch(url).then(async (r) => {
    const j = (await r.json()) as { results?: Record<string, number | null>[] }
    const o = j.results?.[0]
    if (!r.ok || !o) throw new Error('Prix des carburants indisponibles')
    const prix = Object.fromEntries(CARBURANTS.map((c) => [c.key, typeof o[c.key] === 'number' ? Math.round((o[c.key] as number) * 100) / 100 : null])) as Record<Carburant, number | null>
    return { prix, stations: Number(o.n ?? 0) }
  })
  p.catch(() => { CACHE = null })
  CACHE = { t: Date.now(), p }
  return p
}
