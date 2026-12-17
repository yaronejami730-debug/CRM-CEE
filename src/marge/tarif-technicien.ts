import { zoneDossier, type Zone } from '../../supabase/functions/_shared/photos-vitrage'
import type { LectureDocuments } from './lecture-documents'

// Marge automatique HT selon le contrat du technicien (10/12/2026, demande du propriétaire).
// Marge = recette − coûts, TOUT en HT.
//  - Recette : devis / facture Réseau Glace (lecture des documents si disponible, sinon saisie).
//  - Coûts : pièces (facture fournisseur, lignes de CE dossier), calibreur 105 € HT par défaut si calibrage,
//    technicien selon SON contrat (grille tarifs_technicien, SQL 153), colle en ligne distincte plafonnée, cadeau client.
//  - JAMAIS le coût d'acquisition (Google / Meta / leads) dans la marge du dossier : il reste dans la rentabilité globale.
// Chaque valeur préremplie garde sa source (contrat, prix figé, défaut, document, saisie) et reste modifiable.
// Pur, sans accès réseau : testé par tarif-technicien.test.ts.

export type CategoriePose = 'pare_brise' | 'laterale' | 'lunette' | 'toit' | 'autre'
export const NOM_CATEGORIE: Record<CategoriePose, string> = {
  pare_brise: 'Pare-brise', laterale: 'Vitre latérale / déflecteur / custode', lunette: 'Lunette arrière', toit: 'Toit vitré', autre: 'Autre élément',
}

/** Grille d'un technicien (table tarifs_technicien). Montant null = non renseigné dans le contrat. */
export interface TarifTechnicien {
  contact_id: string
  pare_brise: number | null
  pare_brise_avis5: number | null
  vitre_laterale: number | null
  lunette_arriere: number | null
  toit: number | null
  colle_plafond: number | null
  sans_tva: boolean
  idf_seulement: boolean
  note: string | null
}

export type SourceValeur = 'contrat' | 'prix_fige' | 'defaut' | 'document' | 'manuel'
export const NOM_SOURCE: Record<SourceValeur, string> = {
  contrat: 'contrat', prix_fige: 'prix figé', defaut: 'par défaut', document: 'document lu', manuel: 'saisi',
}

/** Catégorie du contrat pour une zone (photos-vitrage.ts) */
export function categoriePose(zone: Zone): CategoriePose {
  const c = zone.court
  if (c === 'pare-brise') return 'pare_brise'
  if (c.startsWith('lunette') || c.startsWith('vitre de porte arrière')) return 'lunette'
  if (zone.vue === 'toit') return 'toit'
  if (/^(vitre|custode)/.test(c)) return 'laterale'
  return 'autre'
}

/** Catégorie du dossier : éléments cochés à la saisie, sinon la colonne vitrage, sinon le pare-brise (même règle que les photos) */
export const categorieDossier = (d: { vitrage?: string | null; elements_endommages?: readonly string[] | null }) => categoriePose(zoneDossier(d))

const IDF = ['75', '77', '78', '91', '92', '93', '94', '95']
/** Lieu de l'intervention hors Île-de-France ? null = lieu inconnu */
export function horsIdf(codeInsee: string | null | undefined): boolean | null {
  const s = String(codeInsee ?? '').trim().toUpperCase()
  if (!/^(\d{2}|2A|2B)\d{3}$/.test(s)) return null
  return !IDF.includes(s.slice(0, 2))
}

/** Prix du contrat pour la catégorie (null = non renseigné) */
export function prixContrat(t: TarifTechnicien, cat: CategoriePose, avis5: boolean): number | null {
  switch (cat) {
    case 'pare_brise': return avis5 && t.pare_brise_avis5 != null ? t.pare_brise_avis5 : t.pare_brise
    case 'laterale': return t.vitre_laterale
    case 'lunette': return t.lunette_arriere
    case 'toit': return t.toit
    default: return null
  }
}

export interface CoutTechnicien {
  montant: number
  /** false : technicien en franchise de TVA, le prix payé est le coût */
  avecTVA: boolean
  source: SourceValeur
  explication: string
  alertes: string[]
  /** plafond HT de la colle par pose (null = pas de plafond connu) */
  plafondColle: number | null
}

const eur = (n: number) => `${String(Math.round(n * 100) / 100).replace('.', ',')} €`

/** Coût du technicien pour le dossier : contrat, sinon prix figé du dossier, sinon coût par défaut */
export function coutTechnicien(p: {
  tarif: TarifTechnicien | null; categorie: CategoriePose; avis5: boolean; horsIdf: boolean | null
  prixFige?: number | null; defaut: number
}): CoutTechnicien {
  const alertes: string[] = []
  const t = p.tarif
  const avecTVA = t ? !t.sans_tva : false
  const plafondColle = t?.colle_plafond ?? null
  if (t) {
    const prix = prixContrat(t, p.categorie, p.avis5)
    if (prix != null) {
      if (t.idf_seulement && p.horsIdf === true) alertes.push('Intervention hors Île-de-France : le contrat prévoit un prix convenu à part. Vérifiez le montant du technicien.')
      const avis = p.categorie === 'pare_brise' && p.avis5 && t.pare_brise_avis5 != null ? ' avec avis client 5 étoiles' : ''
      return { montant: prix, avecTVA, source: 'contrat', explication: `Contrat du technicien : ${NOM_CATEGORIE[p.categorie].toLowerCase()}${avis} = ${eur(prix)}${avecTVA ? ' HT' : ' (sans TVA)'}.`, alertes, plafondColle }
    }
    alertes.push(`${NOM_CATEGORIE[p.categorie]} : tarif non renseigné dans le contrat du technicien, à compléter (Réglages › Rentabilité › Tarifs des techniciens).`)
  }
  if (p.prixFige != null) return { montant: p.prixFige, avecTVA, source: 'prix_fige', explication: `Prix figé sur le dossier : ${eur(p.prixFige)}.`, alertes, plafondColle }
  return { montant: p.defaut, avecTVA, source: 'defaut', explication: `${t ? '' : 'Pas de contrat enregistré pour ce technicien : '}coût par défaut ${eur(p.defaut)}.`.replace(/^c/, 'C'), alertes, plafondColle }
}

/** Colle facturée par le technicien : ligne distincte, plafonnée par pose */
export function colleRetenue(saisie: number, plafond: number | null): { montant: number; depasse: boolean } {
  const s = Math.max(0, saisie)
  if (plafond != null && s > plafond) return { montant: plafond, depasse: true }
  return { montant: s, depasse: false }
}

export interface Preremplissage {
  technicien: number; technicienTVA: boolean; calibCout: number; reseau: number
  facture?: number; verre?: number
  /** 11/12/2026 : colle par pose comptée d'office (réglage, plafonnée par le contrat) */ colle: number
  /** 10/12/2026 (audit) : calibrage facturé lu dans le document Réseau Glace (HT) */ calibFacture?: number
  sources: { technicien: SourceValeur; calibCout: SourceValeur; reseau: SourceValeur; colle?: SourceValeur; facture?: SourceValeur; verre?: SourceValeur }
  categorie: CategoriePose; cout: CoutTechnicien
}

/** Marge du dossier SANS acquisition : les marges enregistrées avant le 10/12/2026 comptaient le lead en coût, on le rajoute */
export const margeSansAcquisition = (r: { margeHT: number; lead?: number | null }) => Math.round((r.margeHT + (r.lead ?? 0)) * 100) / 100

/** Valeurs de départ de l'onglet Marge (chaque valeur garde sa source) */
export function preremplirMarge(p: {
  dossier: { vitrage?: string | null; elements_endommages?: readonly string[] | null; rdv_code_insee?: string | null; prix_partenaire?: number | null }
  tarif: TarifTechnicien | null; avis5: boolean
  reglages: { technicienDefaut: number; calibrageCoutHT: number; reseauHT: number; colleDefautHT?: number }
  lecture?: LectureDocuments | null
}): Preremplissage {
  const categorie = categorieDossier(p.dossier)
  const cout = coutTechnicien({ tarif: p.tarif, categorie, avis5: p.avis5, horsIdf: horsIdf(p.dossier.rdv_code_insee), prixFige: p.dossier.prix_partenaire ?? null, defaut: p.reglages.technicienDefaut })
  const out: Preremplissage = {
    technicien: cout.montant, technicienTVA: cout.avecTVA, calibCout: p.reglages.calibrageCoutHT, reseau: p.reglages.reseauHT,
    colle: Math.max(0, Math.min(p.reglages.colleDefautHT ?? 15, cout.plafondColle ?? Infinity)),
    sources: { technicien: cout.source, calibCout: 'defaut', reseau: 'defaut', colle: 'defaut' }, categorie, cout,
  }
  const l = p.lecture
  if (l && typeof l.recetteHT === 'number' && l.recetteHT > 0) { out.facture = l.recetteHT; out.sources.facture = 'document' }
  if (l && typeof l.piecesHT === 'number' && l.piecesHT > 0) { out.verre = l.piecesHT; out.sources.verre = 'document' }
  // 10/12/2026 (audit) : une ligne calibrage dans la recette → calibrage coché et son montant repris (sinon la recette comptait le calibrage
  // facturé mais pas le coût du calibreur : marge trop haute de 105 € HT)
  if (l && typeof l.calibrageHT === 'number' && l.calibrageHT > 0) out.calibFacture = l.calibrageHT
  return out
}
