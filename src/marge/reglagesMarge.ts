import { supabase } from '../supabase'
import { REGLAGES_CADEAU_DEFAUT, type ReglagesCadeau } from './cadeau'
import { CHIFFRAGE_DEFAUT, type ReglagesChiffrage } from './chiffrage'
import { REGLAGES_DEVIS_DEFAUT, type ReglagesDevis } from '../../supabase/functions/devis-optimise/lib'

// Réglages de la rentabilité (30/11/2026) : rangés dans app_settings (clé « marge »), modifiables par l'administrateur
// dans Réglages › Rentabilité. Montants HT. Les dépenses mensuelles et les charges fixes sont historisées par mois (« AAAA-MM »).
export interface ChargeFixe { libelle: string; montantHT: number }
export interface MoisMarge { forfaitLeadsHT: number; budgetsJourHT: { meta: number; google: number }; chargesFixes: ChargeFixe[] }
export interface ReglagesMarge {
  objectifMarge: number; nombreAssocies: number; objectifPosesJour: number
  technicienDefaut: number; reseauHT: number; calibrageCoutHT: number; calibrageFactureHT: number
  /** 11/12/2026 (propriétaire : « 10 à 15 € de colle ») : colle comptée d'office par pose, HT, plafonnée par le contrat du technicien */ colleDefautHT: number
  mois: Record<string, MoisMarge>
  /** module cadeau piloté par la marge (règle des 500 €) */ cadeau: ReglagesCadeau
  /** plafonds de l'optimisation du devis */ devis: ReglagesDevis
  /** 11/12/2026 : chiffrage maison (coefficients, colle facturée, cadeau à proposer) ; calibrage et colle (coût) viennent des champs ci-dessus */
  chiffrage: Omit<ReglagesChiffrage, 'colleCoutHT' | 'calibrageFactureHT' | 'calibrageCoutHT'>
}

export const CHARGES_DEFAUT: ChargeFixe[] = ['Camion', 'Assurances', 'Comptable', 'Logiciels', 'Téléphonie', 'Salaires et charges', 'Autres'].map((libelle) => ({ libelle, montantHT: 0 }))
export const MOIS_DEFAUT: MoisMarge = { forfaitLeadsHT: 1000, budgetsJourHT: { meta: 60, google: 50 }, chargesFixes: CHARGES_DEFAUT }
export const REGLAGES_MARGE_DEFAUT: ReglagesMarge = {
  objectifMarge: 500, nombreAssocies: 2, objectifPosesJour: 3,
  technicienDefaut: 80, reseauHT: 30, calibrageCoutHT: 105, calibrageFactureHT: 250, colleDefautHT: 15, mois: {},
  cadeau: REGLAGES_CADEAU_DEFAUT, devis: REGLAGES_DEVIS_DEFAUT,
  chiffrage: (({ colleCoutHT: _a, calibrageFactureHT: _b, calibrageCoutHT: _c, ...reste }) => reste)(CHIFFRAGE_DEFAUT),
}

/** Réglages complets du moteur de chiffrage, à partir des réglages de rentabilité */
export const reglagesChiffrage = (r: ReglagesMarge): ReglagesChiffrage => ({
  ...CHIFFRAGE_DEFAUT, ...r.chiffrage, calibrageFactureHT: r.calibrageFactureHT, calibrageCoutHT: r.calibrageCoutHT, colleCoutHT: r.colleDefautHT ?? CHIFFRAGE_DEFAUT.colleCoutHT,
})

export const moisDe = (d = new Date()) => d.toISOString().slice(0, 7)
/** Réglages du mois demandé, sinon du dernier mois réglé avant, sinon les valeurs par défaut */
export function reglagesDuMois(r: ReglagesMarge, mois: string): MoisMarge {
  const cles = Object.keys(r.mois).filter((m) => m <= mois).sort()
  return r.mois[cles[cles.length - 1] ?? ''] ?? MOIS_DEFAUT
}

export async function lireReglagesMarge(): Promise<ReglagesMarge> {
  const { data } = await supabase.from('app_settings').select('value').eq('key', 'marge').maybeSingle()
  const v = (data?.value ?? {}) as Partial<ReglagesMarge>
  return { ...REGLAGES_MARGE_DEFAUT, ...v, mois: v.mois ?? {}, cadeau: { ...REGLAGES_CADEAU_DEFAUT, ...(v.cadeau ?? {}) }, devis: { ...REGLAGES_DEVIS_DEFAUT, ...(v.devis ?? {}) }, chiffrage: { ...REGLAGES_MARGE_DEFAUT.chiffrage, ...(v.chiffrage ?? {}) } }
}
export async function ecrireReglagesMarge(r: ReglagesMarge): Promise<boolean> {
  const { error } = await supabase.from('app_settings').upsert({ key: 'marge', value: r })
  return !error
}
