import { carburantDe, type Carburant } from './carburant'
import { TarifTechnicien, type CommuneKm, type Creneau, type Trajet } from '../vendor'

// ===== Réglages globaux (app_settings : « tarifs » et « meteo ») =====
/** Courbe du prix entre le minimum et le maximum : « lineaire » = proportionnel au trajet (moteur d'origine) ; « favorable » et « max » font monter le prix plus vite avec la distance, au bénéfice du technicien. */
export type Courbe = 'lineaire' | 'favorable' | 'max'
export interface TarifReglages { gazole: number; creneau: Creneau; base: 'temps' | 'km'; simulations: number; pas: 1 | 5; courbe: Courbe
  /** type de carburant du prix saisi (`gazole` = prix au litre, nom historique du champ) */ carburant: Carburant }
export const TARIFS_DEFAUT: TarifReglages = { gazole: 1.75, creneau: 'journee', base: 'temps', simulations: 500, pas: 1, courbe: 'favorable', carburant: 'gazole' }
export const COURBE_LABEL: Record<Courbe, string> = { lineaire: 'Proportionnel', favorable: 'Favorable au technicien', max: 'Très favorable' }
// percentile des trajets à partir duquel le prix atteint déjà le maximum, et exposant (< 1 : le prix monte vite au début)
const COURBE_PARAM: Record<Courbe, { pct: number; exp: number }> = { lineaire: { pct: 1, exp: 1 }, favorable: { pct: 0.8, exp: 0.7 }, max: { pct: 0.6, exp: 0.55 } }

/** Prix exact (non arrondi) de chaque commune d'après sa charge de trajet B (minutes avec bouchons, ou km). */
export function prixSelonCourbe(B: number[], prixMin: number, prixMax: number, courbe: Courbe): { exact: number[]; bRef: number } {
  const { pct, exp } = COURBE_PARAM[courbe]
  const tri = [...B].sort((a, b) => a - b), bMin = tri[0] ?? 0
  const bRef = pct >= 1 ? (tri[tri.length - 1] ?? bMin) : (tri[Math.min(tri.length - 1, Math.floor(pct * (tri.length - 1)))] ?? bMin)
  return { bRef, exact: B.map((b) => prixMin + (prixMax - prixMin) * (bRef > bMin ? Math.min(1, Math.max(0, (b - bMin) / (bRef - bMin))) ** exp : 0)) }
}
export const CRENEAU_LABEL: Record<Creneau, string> = { creuse: 'Heures creuses', journee: 'Journée type', pointe: 'Heure de pointe' }

export function tarifsDe(v: unknown): TarifReglages {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const n = (x: unknown, d: number, min: number, max: number) => (typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max ? x : d)
  return {
    gazole: n(o.gazole, TARIFS_DEFAUT.gazole, 0.5, 5), simulations: Math.round(n(o.simulations, TARIFS_DEFAUT.simulations, 50, 5000)),
    creneau: o.creneau === 'creuse' || o.creneau === 'pointe' ? o.creneau : 'journee', base: o.base === 'km' ? 'km' : 'temps', pas: o.pas === 5 ? 5 : 1,
    courbe: o.courbe === 'lineaire' || o.courbe === 'max' ? o.courbe : 'favorable', carburant: carburantDe(o.carburant),
  }
}


// ===== Fiche partenaire =====
export interface Partenaire {
  contact_id: string; raison_sociale: string | null; siret: string | null; adresse_depart: string | null
  depart_lat: number | null; depart_lon: number | null; prix_min: number; prix_max: number
  interventions_min: number; interventions_max: number; conso: number; hauteur_m: number
  grille: Grille | null; grille_params: unknown; grille_calculee_at: string | null
  /** Départements que le partenaire ne dessert pas (ex. ['77','95']) */
  deps_exclus?: string[] | null
  /** Réglages PROPRES à ce technicien (carburant, circulation, montée du prix, planning) ; ne contient que ce qui diffère des réglages généraux */
  reglages?: ReglagesTechnicien | null
}
// commission : montants modifiables en € — par pose, et par client ramené par le technicien
export interface ReglagesTechnicien { tarifs?: Partial<TarifReglages>; planning?: Record<string, unknown>
  /** client_ramene : montant fixe (€) par client ramené ; apporteur d'affaires : mode (bons procédés / fixe / pourcentage), taux (%) et base du pourcentage */
  commission?: { pose?: number; client_ramene?: number; mode?: 'bons' | 'fixe' | 'pourcentage'; taux?: number; base?: 'facture' | 'pose' } }
/** Réglages de prix effectifs d'un technicien : les siens quand il en a, sinon les réglages généraux. */
export const tarifsPour = (p: { reglages?: ReglagesTechnicien | null } | null | undefined, g: TarifReglages): TarifReglages => (p?.reglages?.tarifs && Object.keys(p.reglages.tarifs).length ? tarifsDe({ ...g, ...p.reglages.tarifs }) : g)
export const DEPS_IDF: { dep: string; nom: string }[] = [{ dep: '75', nom: 'Paris' }, { dep: '77', nom: 'Seine-et-Marne' }, { dep: '78', nom: 'Yvelines' }, { dep: '91', nom: 'Essonne' }, { dep: '92', nom: 'Hauts-de-Seine' }, { dep: '93', nom: 'Seine-Saint-Denis' }, { dep: '94', nom: 'Val-de-Marne' }, { dep: '95', nom: 'Val-d’Oise' }]
/** Vrai si la commune est dans une zone exclue pour ce partenaire (pas d’intervention, pas de prix). */
export const horsZone = (p: Pick<Partenaire, 'deps_exclus'>, dep: string | null | undefined) => !!dep && !!p.deps_exclus?.includes(dep)
export const PARTENAIRE_DEFAUT = { prix_min: 70, prix_max: 85, interventions_min: 1, interventions_max: 3, conso: 9, hauteur_m: 2 }

/** Grille de prix par commune (jsonb) : tableaux alignés sur `insee`. */
export interface Grille {
  v: 1; insee: string[]; prix: number[]; exact: number[]; km: number[]; minFluide: number[]; minTrafic: number[]; litres: number[]; essence: number[]
  bMin: number; bMax: number; bRef?: number; courbe?: Courbe; base: 'temps' | 'km'; simulations: number
}

/** Tout ce qui change le résultat du calcul : si une valeur diffère de celle de la grille enregistrée, la grille est périmée. */
export function paramsGrille(p: Pick<Partenaire, 'depart_lat' | 'depart_lon' | 'prix_min' | 'prix_max' | 'interventions_min' | 'interventions_max' | 'conso'> & { reglages?: ReglagesTechnicien | null }, g: TarifReglages) {
  const r = tarifsPour(p, g)
  return { lat: p.depart_lat, lon: p.depart_lon, min: Number(p.prix_min), max: Number(p.prix_max), jMin: p.interventions_min, jMax: p.interventions_max, conso: Number(p.conso),
    gazole: r.gazole, creneau: r.creneau, base: r.base, sims: r.simulations, pas: r.pas, courbe: r.courbe }
}
/** JSON à clés triées : la base (jsonb) range les clés dans son propre ordre, une comparaison brute déclarerait à tort la grille périmée après rechargement. */
export const jsonStable = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))) : x))
export const grillePerimee = (p: Partenaire, r: TarifReglages) => !p.grille || jsonStable(p.grille_params) !== jsonStable(paramsGrille(p, r))
export const peutCalculer = (p: Pick<Partenaire, 'depart_lat' | 'depart_lon'>) => p.depart_lat != null && p.depart_lon != null

const arr = (a: number[], d: number) => a.map((v) => Math.round(v * 10 ** d) / 10 ** d)

/** Appelle le moteur fourni (src/vendor/tarif-technicien.js) sur toutes les communes avec le point de départ du partenaire. */
export async function calculerGrille(p: Partenaire, g: TarifReglages, communes: { code_insee: string; lat: number; lon: number; population: number }[], onProgress?: (f: number) => void): Promise<{ grille: Grille; params: ReturnType<typeof paramsGrille> }> {
  if (!peutCalculer(p)) throw new Error('Point de départ manquant')
  const r = tarifsPour(p, g)   // carburant, circulation et montée du prix de CE technicien
  const pts: CommuneKm[] = communes.map((c) => ({ ...TarifTechnicien.kmFromGps(c.lat, c.lon), pop: c.population }))
  const res = await TarifTechnicien.calculerTarifs(pts, {
    depart: TarifTechnicien.kmFromGps(p.depart_lat!, p.depart_lon!), N: r.simulations, jMin: p.interventions_min, jMax: p.interventions_max, creneau: r.creneau, base: r.base,
    conso: Number(p.conso), prixCarburant: r.gazole, prixMin: Number(p.prix_min), prixMax: Number(p.prix_max), pas: r.pas, onProgress })
  const B = r.base === 'km' ? res.km : res.minTrafic
  const { exact, bRef } = prixSelonCourbe(B, Number(p.prix_min), Number(p.prix_max), r.courbe)
  const prix = exact.map((e) => Math.min(Number(p.prix_max), Math.max(Number(p.prix_min), Math.round(e / r.pas) * r.pas)))
  return { params: paramsGrille(p, g), grille: { v: 1, insee: communes.map((c) => c.code_insee), prix, exact: arr(exact, 2), km: arr(res.km, 1), minFluide: arr(res.minFluide, 1),
    minTrafic: arr(res.minTrafic, 1), litres: arr(res.litres, 2), essence: arr(res.essence, 2), bMin: Math.round(res.bMin * 100) / 100, bMax: Math.round(res.bMax * 100) / 100, bRef: Math.round(bRef * 100) / 100, courbe: r.courbe, base: res.base, simulations: res.simulations } }
}


// ===== Prix d'un rendez-vous =====
export interface DetailPrix {
  v: 1; insee: string; commune: string; prixMin: number; prixMax: number; base: 'temps' | 'km'
  detourKm: number; detourMinFluide: number; detourMinTrafic: number; detourLitres: number; detourEssence: number
  partTrajet: number; prixExact: number; prix: number; pas: number
  /** trajet direct point de départ → client (estimation) */
  directKm: number | null; directMinFluide: number | null; directMinTrafic: number | null; directLitres: number | null; directEssence: number | null
  /** coût total de l'intervention pour nous = prix payé au partenaire (le carburant y est inclus) */
  coutTotal: number
  km: number; litres: number; essence: number
}

export function detailPrix(g: Grille, p: Pick<Partenaire, 'prix_min' | 'prix_max'>, insee: string, commune: string, pas: number, direct?: Trajet | null): DetailPrix | null {
  const i = g.insee.indexOf(insee)
  if (i < 0) return null
  const prix = g.prix[i]!, exact = g.exact[i]!, min = Number(p.prix_min)
  return {
    v: 1, insee, commune, prixMin: min, prixMax: Number(p.prix_max), base: g.base,
    detourKm: g.km[i]!, detourMinFluide: g.minFluide[i]!, detourMinTrafic: g.minTrafic[i]!, detourLitres: g.litres[i]!, detourEssence: g.essence[i]!,
    partTrajet: Math.round((exact - min) * 100) / 100, prixExact: exact, prix, pas,
    directKm: direct ? Math.round(direct.km * 10) / 10 : null, directMinFluide: direct ? Math.round(direct.minFluide) : null, directMinTrafic: direct ? Math.round(direct.minTrafic) : null,
    directLitres: direct ? Math.round(direct.litres * 100) / 100 : null, directEssence: direct ? Math.round(direct.essence * 100) / 100 : null,
    coutTotal: prix, km: direct ? Math.round(direct.km * 10) / 10 : g.km[i]!, litres: direct ? Math.round(direct.litres * 100) / 100 : g.litres[i]!, essence: direct ? Math.round(direct.essence * 100) / 100 : g.essence[i]!,
  }
}

/** Rang de prix de la commune dans son département (1 = la moins chère) et nombre de communes du département. */
export function rangDepartement(g: Grille, communes: { code_insee: string; dep: string }[], insee: string): { rang: number; sur: number } | null {
  const c = communes.find((x) => x.code_insee === insee)
  if (!c) return null
  const memes = communes.filter((x) => x.dep === c.dep && g.insee.includes(x.code_insee))
  const px = (x: { code_insee: string }) => g.exact[g.insee.indexOf(x.code_insee)]!
  const mon = px(c)
  return { rang: 1 + memes.filter((x) => px(x) < mon).length, sur: memes.length }
}
