// Cadeau client piloté par la marge (30/11/2026, module 1 du cahier des charges « règle des 500 € »).
// Le cadeau se calcule sur ce qui DÉPASSE la cible (500 € par défaut), jamais l'inverse ; plafond croissant par palier ;
// mode rattrapage quand la moyenne glissante passe sous la cible. Coûts des cadeaux en TTC (TVA non récupérée).
// Logique pure, sans base : testée par vitest (cadeau.test.ts). Tous les montants viennent des réglages (app_settings « marge »).

export interface PrixReleve { enseigne: string; prixTTC: number; date: string; promo: boolean }
export interface Cadeau { id: string; nom: string; actif: boolean; prix: PrixReleve[]; /** prix réel du jour, facultatif (promo) */ prixDuJour?: number | null }
export interface Palier { margeMin: number; plafond: number }
export interface Rattrapage { moyenneMin: number; mode: 'normal' | 'rattrapage' | 'rattrapage_plus'; cible: number }
export interface ReglagesCadeau {
  margeCible: number; cadeauMinimum: number; seuilAlerte: number; fenetreMoyenne: number
  plafonds: Palier[]   // trié par margeMin croissant
  rattrapage: Rattrapage[]   // trié par moyenneMin décroissant
  catalogue: Cadeau[]
}

const releve = (enseigne: string, prixTTC: number, promo = false): PrixReleve => ({ enseigne, prixTTC, date: '2026-11-30', promo })
const cheque = (v: number): Cadeau => ({ id: `cheque_${v}`, nom: `Chèque cadeau ${v} €`, actif: true, prix: [releve('Chèque', v)] })

export const CATALOGUE_DEFAUT: Cadeau[] = [
  cheque(50), cheque(100), cheque(150), cheque(200), cheque(300),
  { id: 'gta', nom: 'Jeu GTA', actif: true, prix: [releve('—', 89)] },
  { id: 'switch_lite', nom: 'Switch Lite', actif: true, prix: [releve('Boulanger', 129)] },
  { id: 'tineco', nom: 'Aspirateur Tineco', actif: true, prix: [releve('—', 129)] },
  { id: 'ipad7', nom: 'iPad 7', actif: true, prix: [releve('—', 129.98)] },
  { id: 'air_fryer', nom: 'Ninja Air Fryer', actif: true, prix: [releve('—', 129.99)] },
  { id: 'trottinette', nom: 'Trottinette électrique', actif: true, prix: [releve('—', 120), releve('—', 150)] },
  { id: 'creami', nom: 'Ninja Creami', actif: true, prix: [releve('Boulanger', 139, true), releve('Boulanger', 198), releve('Amazon', 199)] },
  { id: 'pc', nom: 'PC portable', actif: true, prix: [releve('—', 187)] },
  { id: 'pneus', nom: 'Pneus', actif: false, prix: [] },
]

export const REGLAGES_CADEAU_DEFAUT: ReglagesCadeau = {
  margeCible: 500, cadeauMinimum: 50, seuilAlerte: 250, fenetreMoyenne: 30,
  plafonds: [{ margeMin: 0, plafond: 50 }, { margeMin: 550, plafond: 135 }, { margeMin: 700, plafond: 190 }, { margeMin: 1000, plafond: 200 }, { margeMin: 1500, plafond: 300 }],
  rattrapage: [{ moyenneMin: 500, mode: 'normal', cible: 500 }, { moyenneMin: 450, mode: 'rattrapage', cible: 550 }, { moyenneMin: 0, mode: 'rattrapage_plus', cible: 600 }],
  catalogue: CATALOGUE_DEFAUT,
}

const c2 = (n: number) => Math.round(n * 100) / 100

/** Coût de référence = moyenne de tous les prix relevés, arrondie à l'euro supérieur (null si aucun prix) */
export function coutReference(c: Cadeau): number | null {
  const p = c.prix.map((x) => x.prixTTC).filter((x) => Number.isFinite(x) && x > 0)
  if (!p.length) return null
  return Math.ceil(c2(p.reduce((s, x) => s + x, 0) / p.length))
}

/** Mode actif selon la moyenne glissante (marge après cadeau des derniers dossiers posés) ; sans historique : normal */
export function modeActif(r: ReglagesCadeau, moyenne: number | null): Rattrapage {
  const t = [...r.rattrapage].sort((a, b) => b.moyenneMin - a.moyenneMin)
  if (moyenne == null) return t[0] ?? { moyenneMin: r.margeCible, mode: 'normal', cible: r.margeCible }
  return t.find((x) => moyenne >= x.moyenneMin) ?? t[t.length - 1]!
}

export function plafondPour(r: ReglagesCadeau, margeReference: number): number {
  const t = [...r.plafonds].sort((a, b) => a.margeMin - b.margeMin)
  let p = t[0]?.plafond ?? r.cadeauMinimum
  for (const x of t) if (margeReference >= x.margeMin) p = x.plafond
  return p
}

export interface BudgetCadeau {
  margeAvantCadeau: number; franchise: number; margeReference: number; mode: Rattrapage; cible: number
  budget: number; plafond: number; cadeauMax: number
  ligne: string   // le calcul en une phrase
}
/** marge_de_reference = marge avant cadeau − franchise offerte ; budget = référence − cible ; cadeau max = min(budget, plafond), jamais sous le minimum */
export function budgetCadeau(r: ReglagesCadeau, margeAvantCadeau: number, franchiseOfferte: number, moyenne: number | null): BudgetCadeau {
  const mode = modeActif(r, moyenne)
  const margeReference = c2(margeAvantCadeau - franchiseOfferte)
  const budget = c2(margeReference - mode.cible)
  const plafond = plafondPour(r, margeReference)
  const cadeauMax = Math.max(r.cadeauMinimum, Math.min(budget, plafond))
  const e = (n: number) => `${n.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} €`
  const ligne = `Marge avant cadeau ${e(margeAvantCadeau)}${franchiseOfferte ? ` − franchise ${e(franchiseOfferte)}` : ''} = référence ${e(margeReference)} ; − cible ${e(mode.cible)} = budget ${e(budget)} ; plafond du palier ${e(plafond)} → cadeau max ${e(cadeauMax)}`
    + (budget < r.cadeauMinimum ? ` (minimum garanti ${e(r.cadeauMinimum)})` : '') + '.'
  return { margeAvantCadeau, franchise: franchiseOfferte, margeReference, mode, cible: mode.cible, budget, plafond, cadeauMax, ligne }
}

export interface OptionCadeau { cadeau: Cadeau; cout: number; proposable: boolean; margeRestante: number; manque: number; gainPromo: number }
/** Cadeaux actifs avec un prix, triés par coût : proposables (coût ≤ cadeau max) et grisés (avec la marge qui manque pour les débloquer) */
export function optionsCadeau(r: ReglagesCadeau, b: BudgetCadeau): OptionCadeau[] {
  return r.catalogue.filter((c) => c.actif).map((c) => ({ c, cout: coutReference(c) })).filter((x): x is { c: Cadeau; cout: number } => x.cout != null)
    .map(({ c, cout }) => ({
      cadeau: c, cout, proposable: cout <= b.cadeauMax + 1e-9, margeRestante: c2(b.margeReference - cout),
      // il manque assez de marge de référence pour que min(budget, plafond) atteigne ce coût
      manque: cout <= b.cadeauMax ? 0 : manquePour(r, b, cout),
      gainPromo: c.prixDuJour != null && c.prixDuJour > 0 && c.prixDuJour < cout ? c2(cout - c.prixDuJour) : 0,
    }))
    .sort((a, b2) => a.cout - b2.cout)
}

/** Marge de référence qui manque pour débloquer ce coût : il faut à la fois budget ≥ coût (référence ≥ coût + cible) ET un palier dont le plafond ≥ coût */
function manquePour(r: ReglagesCadeau, b: BudgetCadeau, cout: number): number {
  const palier = [...r.plafonds].sort((x, y) => x.margeMin - y.margeMin).find((x) => x.plafond >= cout)
  if (!palier) return Infinity
  return c2(Math.max(0, Math.max(cout + b.cible, palier.margeMin) - b.margeReference))
}

/** Moyenne glissante avant / après l'ajout de ce dossier (marges après cadeau) */
export function impactMoyenne(marges: number[], fenetre: number, margeApres: number): { avant: number | null; apres: number } {
  const f = marges.slice(0, fenetre)
  const avant = f.length ? c2(f.reduce((s, x) => s + x, 0) / f.length) : null
  const g = [margeApres, ...marges].slice(0, fenetre)
  return { avant, apres: c2(g.reduce((s, x) => s + x, 0) / g.length) }
}

/** Faut-il analyser le devis ? marge avant cadeau − cadeau minimum < cible ; alerte rouge si < seuil d'alerte */
export function declencheDevis(r: ReglagesCadeau, margeAvantCadeau: number): { analyser: boolean; alerte: boolean } {
  const reste = margeAvantCadeau - r.cadeauMinimum
  return { analyser: reste < r.margeCible, alerte: reste < r.seuilAlerte }
}

export const NOM_MODE: Record<Rattrapage['mode'], string> = { normal: 'Normal', rattrapage: 'Rattrapage', rattrapage_plus: 'Rattrapage+' }
