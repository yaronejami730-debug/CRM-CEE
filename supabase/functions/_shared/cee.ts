// Qualification CEE (pompe à chaleur, Coup de pouce Chauffage) : questions de la saisie, barème de revenus, catégorie du foyer.
// Logique pure, partagée par la saisie (src/saisie), le CRM et la fonction saisie-dossier. Testée par vitest (src/edge/cee.test.ts).
//
// Barème : plafonds de ressources Anah en vigueur depuis le 1er janvier 2026 (« ancien barème » : le nouveau barème 2027 n'est pas encore
// appliqué, demandé par le propriétaire le 17/12/2026). Source : Anah, janvier 2026 (relevé sur hellowatt.fr le 17/12/2026). Les 4 fiches :
//   bleue = très modeste, jaune = modeste, violette = intermédiaire, rose = supérieur (au-dessus du plafond intermédiaire).
// Revenu = somme des revenus fiscaux de référence (RFR) de tout le foyer. Passer au barème 2027 : remplacer BAREME et BAREME_VALIDITE.

export type Zone = 'idf' | 'hors_idf'
export type Categorie = 'tres_modeste' | 'modeste' | 'intermediaire' | 'superieur'
type Plafonnee = Exclude<Categorie, 'superieur'>

/** Plafonds pour 1 à 5 personnes, puis montant par personne supplémentaire. */
export const BAREME: Record<Plafonnee, Record<Zone, { base: readonly [number, number, number, number, number]; plus: number }>> = {
  tres_modeste: {
    idf: { base: [24031, 35270, 42357, 49455, 56580], plus: 7116 },
    hors_idf: { base: [17363, 25393, 30540, 35676, 40835], plus: 5151 },
  },
  modeste: {
    idf: { base: [29253, 42933, 51564, 60208, 68877], plus: 8663 },
    hors_idf: { base: [22259, 32553, 39148, 45735, 52348], plus: 6598 },
  },
  intermediaire: {
    idf: { base: [40851, 60051, 71846, 84562, 96817], plus: 12257 },
    hors_idf: { base: [31185, 45842, 55196, 64550, 73907], plus: 9357 },
  },
}
export const BAREME_VALIDITE = 'Ancien barème : plafonds 2026 (le nouveau barème 2027 n’est pas encore appliqué)'

export const CATEGORIE_LABEL: Record<Categorie, string> = {
  tres_modeste: 'Fiche bleue · très modeste', modeste: 'Fiche jaune · modeste', intermediaire: 'Fiche violette · intermédiaire', superieur: 'Fiche rose · supérieur',
}
export const CATEGORIE_COURT: Record<Categorie, string> = { tres_modeste: 'Bleue', modeste: 'Jaune', intermediaire: 'Violette', superieur: 'Rose' }

/** Plafond d'une catégorie pour un foyer de n personnes (n ≥ 1). */
export function plafond(cat: Plafonnee, zone: Zone, n: number): number {
  const b = BAREME[cat][zone], k = Math.max(1, Math.floor(n))
  return k <= 5 ? b.base[k - 1]! : b.base[4] + (k - 5) * b.plus
}

/** Fiche du foyer d'après le RFR (somme du foyer), le nombre de personnes et la zone. Un RFR égal au plafond reste dans la fiche. */
export function categorie(rfr: number, n: number, zone: Zone): Categorie {
  if (rfr <= plafond('tres_modeste', zone, n)) return 'tres_modeste'
  if (rfr <= plafond('modeste', zone, n)) return 'modeste'
  if (rfr <= plafond('intermediaire', zone, n)) return 'intermediaire'
  return 'superieur'
}

/** Île-de-France : départements 75, 77, 78, 91, 92, 93, 94, 95 (code INSEE de la commune ou code postal). */
export function zoneDe(codeInseeOuPostal: string | null | undefined): Zone | null {
  const c = (codeInseeOuPostal ?? '').trim()
  if (!/^\d[\dAB]\d{3}$/.test(c)) return null
  return ['75', '77', '78', '91', '92', '93', '94', '95'].includes(c.slice(0, 2)) ? 'idf' : 'hors_idf'
}

// ---------------------------------------------------------------- Questions de la saisie (dans l'ordre de l'appel)
export const RADIATEURS = [['aluminium', 'Aluminium'], ['acier', 'Acier'], ['fonte', 'Fonte'], ['plancher', 'Plancher chauffant']] as const
export const CHAUFFAGES = [
  ['gaz', 'Chaudière gaz'], ['fioul', 'Chaudière fioul'], ['charbon', 'Chaudière charbon'], ['bois', 'Chaudière / poêle bois'],
  ['electrique', 'Radiateurs électriques'], ['pac', 'Pompe à chaleur'], ['autre', 'Autre'],
] as const
export type Radiateur = (typeof RADIATEURS)[number][0]
export type Chauffage = (typeof CHAUFFAGES)[number][0]

export interface Qualif {
  maison_individuelle: boolean | null
  batiment_france: boolean | null        // classée / périmètre Bâtiments de France (ABF)
  plus_15_ans: boolean | null
  surface_m2: number | null
  compteur: 'mono' | 'tri' | null
  pieces_vie: number | null
  hauteur_plafond: number | null         // mètres
  radiateurs: Radiateur[]
  chauffage: Chauffage | null
  ecs_par_chauffage: boolean | null      // true : le chauffage produit l'eau chaude ; false : ballon séparé
  nb_personnes: number | null
  rfr: number | null                     // somme des RFR du foyer, en euros
}
export const QUALIF_VIDE: Qualif = {
  maison_individuelle: null, batiment_france: null, plus_15_ans: null, surface_m2: null, compteur: null, pieces_vie: null,
  hauteur_plafond: null, radiateurs: [], chauffage: null, ecs_par_chauffage: null, nb_personnes: null, rfr: null,
}

/** Le Coup de pouce Chauffage (bonification ×5) concerne le remplacement d'une chaudière charbon, fioul ou gaz par une PAC air/eau ou eau/eau. */
export const CHAUFFAGE_COUP_DE_POUCE: readonly Chauffage[] = ['gaz', 'fioul', 'charbon']

/** Ce qui rend le dossier non éligible (vide = éligible d'après les réponses). */
export function blocages(q: Qualif): string[] {
  const out: string[] = []
  if (q.maison_individuelle === false) out.push('Pas une maison individuelle')
  if (q.batiment_france === true) out.push('Maison classée / Bâtiments de France')
  if (q.plus_15_ans === false) out.push('Maison de moins de 15 ans')
  if (q.chauffage && !CHAUFFAGE_COUP_DE_POUCE.includes(q.chauffage)) out.push('Chauffage actuel hors Coup de pouce (gaz, fioul ou charbon attendu)')
  if (q.radiateurs.length === 0 && q.chauffage && CHAUFFAGE_COUP_DE_POUCE.includes(q.chauffage)) { /* émetteurs à préciser, pas bloquant */ }
  return out
}

/** Questions encore sans réponse (libellés), pour entourer en rouge dans la saisie. */
export const QUESTIONS: { cle: keyof Qualif; label: string }[] = [
  { cle: 'maison_individuelle', label: 'Maison individuelle' }, { cle: 'batiment_france', label: 'Bâtiments de France' },
  { cle: 'plus_15_ans', label: 'Construite il y a plus de 15 ans' }, { cle: 'surface_m2', label: 'Surface (m²)' },
  { cle: 'compteur', label: 'Monophasé ou triphasé' }, { cle: 'pieces_vie', label: 'Nombre de pièces à vivre' },
  { cle: 'hauteur_plafond', label: 'Hauteur sous plafond' }, { cle: 'radiateurs', label: 'Type de radiateurs' },
  { cle: 'chauffage', label: 'Chauffage actuel' }, { cle: 'ecs_par_chauffage', label: 'Eau chaude' },
  { cle: 'nb_personnes', label: 'Personnes au foyer' }, { cle: 'rfr', label: 'Revenu fiscal de référence' },
]
export function manquantes(q: Qualif): (keyof Qualif)[] {
  return QUESTIONS.map((x) => x.cle).filter((k) => { const v = q[k]; return Array.isArray(v) ? v.length === 0 : v === null })
}

const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null)
const nombre = (v: unknown, min: number, max: number, entier = false): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.replace(/\s/g, '').replace(',', '.')) : NaN
  if (!Number.isFinite(n) || n < min || n > max) return null
  return entier ? Math.round(n) : Math.round(n * 100) / 100
}
/** Lecture sûre de ce qu'envoie la saisie (liste blanche, bornes). Ce qui est invalide devient null. */
export function lireQualif(raw: unknown): Qualif {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const rads = Array.isArray(o.radiateurs) ? [...new Set((o.radiateurs as unknown[]).filter((r): r is Radiateur => RADIATEURS.some(([k]) => k === r)))] : []
  return {
    maison_individuelle: bool(o.maison_individuelle), batiment_france: bool(o.batiment_france), plus_15_ans: bool(o.plus_15_ans),
    surface_m2: nombre(o.surface_m2, 10, 2000, true), compteur: o.compteur === 'mono' || o.compteur === 'tri' ? o.compteur : null,
    pieces_vie: nombre(o.pieces_vie, 1, 30, true), hauteur_plafond: nombre(o.hauteur_plafond, 1.8, 8),
    radiateurs: rads, chauffage: CHAUFFAGES.some(([k]) => k === o.chauffage) ? (o.chauffage as Chauffage) : null,
    ecs_par_chauffage: bool(o.ecs_par_chauffage), nb_personnes: nombre(o.nb_personnes, 1, 20, true), rfr: nombre(o.rfr, 0, 1_000_000, true),
  }
}

/** Résumé pour la fiche et la messagerie du dossier. */
export function resume(q: Qualif, zone: Zone | null): { categorie: Categorie | null; blocages: string[]; texte: string } {
  const cat = q.rfr != null && q.nb_personnes && zone ? categorie(q.rfr, q.nb_personnes, zone) : null
  const lab = (l: readonly (readonly [string, string])[], k: string | null) => l.find(([x]) => x === k)?.[1] ?? '—'
  const on = (b: boolean | null, oui: string, non: string) => (b === null ? '—' : b ? oui : non)
  const lignes = [
    `Logement : ${on(q.maison_individuelle, 'maison individuelle', 'PAS une maison individuelle')}, ${on(q.batiment_france, 'Bâtiments de France', 'hors Bâtiments de France')}, ${on(q.plus_15_ans, 'plus de 15 ans', 'moins de 15 ans')}`,
    `Surface : ${q.surface_m2 ?? '—'} m² · ${q.pieces_vie ?? '—'} pièces à vivre · plafond ${q.hauteur_plafond ?? '—'} m · ${q.compteur === 'mono' ? 'monophasé' : q.compteur === 'tri' ? 'triphasé' : '—'}`,
    `Chauffage : ${lab(CHAUFFAGES, q.chauffage)} · radiateurs ${q.radiateurs.map((r) => lab(RADIATEURS, r).toLowerCase()).join(', ') || '—'} · eau chaude ${on(q.ecs_par_chauffage, 'par le chauffage', 'ballon séparé')}`,
    `Foyer : ${q.nb_personnes ?? '—'} personne(s) · RFR ${q.rfr != null ? `${q.rfr.toLocaleString('fr-FR')} €` : '—'} · ${zone === 'idf' ? 'Île-de-France' : zone === 'hors_idf' ? 'hors Île-de-France' : 'zone inconnue'} → ${cat ? CATEGORIE_LABEL[cat] : 'catégorie à calculer'}`,
  ]
  const b = blocages(q)
  if (b.length) lignes.push(`⚠ Non éligible : ${b.join(' ; ')}`)
  return { categorie: cat, blocages: b, texte: lignes.join('\n') }
}
