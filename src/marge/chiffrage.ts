import { eurocodesLigne, lectureValide, memeEurocode } from '../../supabase/functions/_shared/lecture-documents'

// Moteur de chiffrage maison (11/12/2026, demande du propriétaire). On ne se base PAS sur Sidexa (parfois plus haut, parfois plus bas :
// des experts le retouchent). On se base sur les PIÈCES :
//   chiffrage = prix du pare-brise HT × coefficient (fourchette 2,6 → 2,9) + colle facturée (40 € HT) + calibrage facturé s'il y en a un ;
//   coût de revient = pare-brise HT + colle (~15 €) + calibreur (105 €) + poseur (prix du technicien du dossier) + produits annexes ;
//   cadeau À PROPOSER = un pourcentage de la marge (6 % par défaut), au moins 15 €, arrondi à 5 €. Une estimation : personne n'est engagé.
// Sans API Eurocode ni catalogue : le moteur APPREND de nos propres factures fournisseur lues par l'IA. Chaque pare-brise rattaché à un dossier
// devient un relevé (Eurocode, marque, modèle, année, prix HT). Pour un nouveau dossier : même Eurocode, sinon même modèle (année proche),
// sinon même marque. Le rapport dit toujours d'où vient le prix. Logique pure, testée par vitest (chiffrage.test.ts).

export interface ReglagesChiffrage {
  /** coefficient sur le prix d'achat HT du vitrage (fourchette) */ coefMin: number; coefMax: number
  /** coefficient sur le prix d'achat HT des accessoires (enjoliveurs, joints, clips…) ; null = même fourchette que le vitrage */ coefAccessoires: number | null
  colleFactureHT: number; colleCoutHT: number
  calibrageFactureHT: number; calibrageCoutHT: number
  /** Mode détaillé (si renseigné par le propriétaire) : taux horaire HT et temps de pose (heures) par vitrage ; la pièce est alors au coefficient pièce.
   *  Tant que ce n'est pas renseigné : « fourni et posé » = achat × coefficient (la règle du propriétaire). Jamais de valeur inventée. */
  tauxHoraireHT: number | null; tempsPose: Partial<Record<string, number>>; coefPiece: number | null
  /** cadeau à proposer : part (%) de la marge AU-DESSUS du plancher, minimum, arrondi, maximum (null = sans) */
  cadeauPct: number; cadeauPlancher: number; cadeauMin: number; cadeauArrondi: number; cadeauMax: number | null
}
export const CHIFFRAGE_DEFAUT: ReglagesChiffrage = {
  coefMin: 2.6, coefMax: 2.9, coefAccessoires: null, colleFactureHT: 40, colleCoutHT: 15, calibrageFactureHT: 250, calibrageCoutHT: 105,
  tauxHoraireHT: null, tempsPose: {}, coefPiece: null,
  cadeauPct: 10, cadeauPlancher: 150, cadeauMin: 15, cadeauArrondi: 5, cadeauMax: null,
}

/** Un pare-brise acheté, lu sur une facture fournisseur et rattaché à un dossier */
export interface ReleveVitrage {
  eurocodes: string[]; marque: string | null; modele: string | null; annee: number | null
  prixHT: number; date: string; document: string; dossier: string | null
}
export type SourcePrix = 'facture' | 'eurocode' | 'modele' | 'marque' | 'saisi' | 'aucune'
export interface PrixEstime { prixHT: number | null; source: SourcePrix; detail: string; releves: number }

const c2 = (n: number) => Math.round(n * 100) / 100
const norm = (s: string | null | undefined) => (s ?? '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9]/g, '')
const mediane = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : c2((s[m - 1] + s[m]) / 2) }
const eur = (n: number) => `${n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`

/** Relevés tirés des factures fournisseur lues (tous dossiers) : seulement les vitrages rattachés AVEC CERTITUDE à leur dossier */
export function relevesDepuisDocuments(docs: { id: string; label?: string | null; created_at: string; lecture_ia?: unknown;
  dossiers?: { numero?: string | null; marque?: string | null; modele?: string | null; annee?: number | null; ref_pare_brise?: string | null } | null }[]): ReleveVitrage[] {
  const out: ReleveVitrage[] = []
  for (const d of docs) {
    const l = lectureValide(d.lecture_ia)
    if (!l || l.type !== 'fournisseur') continue
    for (const x of l.lignes) {
      if (x.categorie !== 'vitrage' || x.rattachement !== 'ce_dossier' || x.par === 'modele' || !(x.montantHT && x.montantHT > 0)) continue
      const unit = x.quantite && x.quantite > 1 ? c2(x.montantHT / x.quantite) : x.montantHT
      const codes = eurocodesLigne(x)
      out.push({ eurocodes: codes, marque: d.dossiers?.marque ?? null, modele: d.dossiers?.modele ?? null, annee: d.dossiers?.annee ?? null,
        prixHT: unit, date: l.date ?? d.created_at.slice(0, 10), document: d.label ?? d.id, dossier: d.dossiers?.numero ?? null })
    }
  }
  return out
}

/**
 * Prix du pare-brise HT pour ce dossier :
 * 1. la facture fournisseur de CE dossier (lue) ou un montant saisi ;
 * 2. sinon les relevés du même Eurocode (médiane) ;
 * 3. sinon même marque + même modèle, année à ±3 ans (médiane) ;
 * 4. sinon même marque (médiane, très approximatif) ; sinon rien.
 */
export function estimerPrixVitrage(v: { eurocodes: string[]; marque: string | null; modele: string | null; annee: number | null },
  connus: ReleveVitrage[], duDossier?: { prixHT: number | null; source: 'facture' | 'saisi' } | null): PrixEstime {
  if (duDossier?.prixHT && duDossier.prixHT > 0)
    return { prixHT: c2(duDossier.prixHT), source: duDossier.source, detail: duDossier.source === 'facture' ? 'facture fournisseur de ce dossier' : 'montant saisi dans l’onglet Marge', releves: 1 }
  const parCode = v.eurocodes.length ? connus.filter((r) => r.eurocodes.some((a) => v.eurocodes.some((b) => memeEurocode(a, b)))) : []
  if (parCode.length) return { prixHT: mediane(parCode.map((r) => r.prixHT)), source: 'eurocode', releves: parCode.length,
    detail: `même Eurocode sur ${parCode.length} facture${parCode.length > 1 ? 's' : ''} (${parCode.slice(0, 3).map((r) => r.dossier ?? r.document).join(', ')})` }
  const ma = norm(v.marque), mo = norm(v.modele)
  if (ma && mo) {
    const parModele = connus.filter((r) => norm(r.marque) === ma && norm(r.modele) === mo && (v.annee == null || r.annee == null || Math.abs(r.annee - v.annee) <= 3))
    if (parModele.length) return { prixHT: mediane(parModele.map((r) => r.prixHT)), source: 'modele', releves: parModele.length,
      detail: `même modèle (${v.marque} ${v.modele}) sur ${parModele.length} facture${parModele.length > 1 ? 's' : ''} : Eurocode à confirmer` }
  }
  if (ma) {
    const parMarque = connus.filter((r) => norm(r.marque) === ma)
    if (parMarque.length >= 2) return { prixHT: mediane(parMarque.map((r) => r.prixHT)), source: 'marque', releves: parMarque.length,
      detail: `moyenne de la marque ${v.marque} (${parMarque.length} factures) : très approximatif` }
  }
  return { prixHT: null, source: 'aucune', releves: 0, detail: 'aucune facture connue pour ce véhicule : saisir le prix du pare-brise ou déposer la facture VSF' }
}

export interface Accessoire { libelle: string; reference: string | null; prixAchatHT: number; document: string }
export interface EntreeChiffrage {
  vitrage: string; vitrageLibelle: string
  /** prix d'achat HT du vitrage et d'où il vient (facture de ce dossier, autre facture, estimation) */ prix: PrixEstime
  eurocodes: string[]
  /** accessoires lus sur la facture fournisseur de ce dossier (enjoliveurs, joints, clips, capteur…) */ accessoires: Accessoire[]
  calibrage: boolean
  /** coûts réels du dossier (HT) */ technicienHT: number; reseauHT: number; autresHT: number
  /** recette réelle si connue (devis / facture Réseau Glace) */ recetteReelleHT: number | null
  /** Sidexa : comparaison seulement, jamais une base */ sidexaHT: number | null
}
export interface LigneDevis { libelle: string; quantite: number; basseHT: number; hauteHT: number; justification: string }
export interface Chiffrage {
  mode: 'forfait' | 'detaille'
  lignes: LigneDevis[]
  venteBasseHT: number | null; venteHauteHT: number | null
  coutHT: number | null
  detailCout: { libelle: string; montant: number }[]
  /** marge sur laquelle le cadeau est estimé : la recette réelle si connue, sinon le chiffrage bas (prudent) */ margeReferenceHT: number | null; baseMarge: 'reelle' | 'chiffrage_bas' | null
  cadeau: { montant: number; explication: string } | null
  ecartSidexa: { pct: number; texte: string; sidexaHT: number } | null
  /** points qui rendraient le chiffrage difficile à défendre devant un expert */ alertes: string[]
}

const coefTxt = (n: number) => n.toLocaleString('fr-FR')
const origine = (p: PrixEstime) => p.source === 'facture' ? `prix d’achat lu sur la facture fournisseur du dossier`
  : p.source === 'saisi' ? 'prix d’achat saisi dans l’onglet Marge'
  : `prix d’achat ESTIMÉ (${p.detail})`

/**
 * Cadeau SUGGÉRÉ (11/12/2026, règles du propriétaire) : on suggère, on ne décide jamais.
 * - Pare-brise seulement. Lunette arrière, vitres latérales… : pas de cadeau (libre à l'équipe).
 * - Jamais moins de 15 € (« pas de cadeau à 5 balles ») : le minimum du minimum.
 * - Au-delà : une part de la marge AU-DESSUS d'un plancher protégé. Dupont (~520 € facturés) → 15 € ; Évangélista (~500 € de marge) → 35 €.
 */
export function cadeauAProposer(margeHT: number | null, r: ReglagesChiffrage = CHIFFRAGE_DEFAUT, vitrage = 'pare_brise'): { montant: number; explication: string } | null {
  if (vitrage !== 'pare_brise') return { montant: 0, explication: 'Pas de cadeau pour ce type de vitrage (seulement pour un pare-brise). Libre à vous d’en faire un.' }
  if (margeHT == null) return null
  const min = Math.max(15, r.cadeauMin)
  if (margeHT <= 0) return { montant: 0, explication: `Marge négative ou nulle (${eur(margeHT)}) : pas de cadeau suggéré. Si vous en faites un, au moins ${eur(min)}.` }
  if (margeHT <= r.cadeauPlancher) return { montant: min, explication: `Marge modeste (${eur(margeHT)}, sous ${eur(r.cadeauPlancher)}) : le minimum, ${eur(min)}.` }
  const brut = ((margeHT - r.cadeauPlancher) * r.cadeauPct) / 100
  const pas = r.cadeauArrondi > 0 ? r.cadeauArrondi : 1
  let montant = Math.max(min, Math.round(brut / pas) * pas)
  if (r.cadeauMax != null) montant = Math.max(min, Math.min(montant, r.cadeauMax))
  return { montant, explication: `${r.cadeauPct} % de la marge au-dessus de ${eur(r.cadeauPlancher)} : ${r.cadeauPct} % × ${eur(c2(margeHT - r.cadeauPlancher))} = ${eur(c2(brut))}, arrondi à ${eur(montant)}${brut < min ? ` (minimum ${eur(min)})` : ''}.` }
}

/** Ébauche de devis maison : chaque ligne porte sa justification, pour rester défendable devant un expert. Indicatif, sans engagement. */
export function chiffrer(e: EntreeChiffrage, r: ReglagesChiffrage = CHIFFRAGE_DEFAUT): Chiffrage {
  const pv = e.prix.prixHT
  const alertes: string[] = []
  const temps = r.tempsPose[e.vitrage] ?? null
  const detaille = pv != null && r.tauxHoraireHT != null && r.tauxHoraireHT > 0 && temps != null && temps > 0 && r.coefPiece != null && r.coefPiece > 0
  const lignes: LigneDevis[] = []
  const code = e.eurocodes.length ? ` (Eurocode ${e.eurocodes.join(', ')})` : ''
  if (pv != null) {
    if (detaille) {
      lignes.push({ libelle: `${e.vitrageLibelle}${code}`, quantite: 1, basseHT: c2(pv * r.coefPiece!), hauteHT: c2(pv * r.coefPiece!),
        justification: `${origine(e.prix)} : ${eur(pv)} HT × coefficient pièce ${coefTxt(r.coefPiece!)}.` })
      lignes.push({ libelle: `Main-d’œuvre dépose / repose (${coefTxt(temps!)} h)`, quantite: temps!, basseHT: c2(temps! * r.tauxHoraireHT!), hauteHT: c2(temps! * r.tauxHoraireHT!),
        justification: `Temps de pose ${coefTxt(temps!)} h × taux horaire ${eur(r.tauxHoraireHT!)} HT (grille Eco Habitat).` })
    } else {
      lignes.push({ libelle: `${e.vitrageLibelle} fourni et posé${code}`, quantite: 1, basseHT: c2(pv * r.coefMin), hauteHT: c2(pv * r.coefMax),
        justification: `${origine(e.prix)} : ${eur(pv)} HT × ${coefTxt(r.coefMin)} à ${coefTxt(r.coefMax)} (fourniture, dépose, repose).` })
    }
    lignes.push({ libelle: 'Kit de collage (colle, primaire, activateur)', quantite: 1, basseHT: r.colleFactureHT, hauteHT: r.colleFactureHT, justification: `Forfait ingrédients de collage ${eur(r.colleFactureHT)} HT (grille Eco Habitat).` })
    const ca = r.coefAccessoires
    for (const a of e.accessoires) lignes.push({ libelle: `${a.libelle}${a.reference ? ` (réf. ${a.reference})` : ''}`, quantite: 1,
      basseHT: c2(a.prixAchatHT * (ca ?? r.coefMin)), hauteHT: c2(a.prixAchatHT * (ca ?? r.coefMax)),
      justification: `Pièce réellement achetée : ${eur(a.prixAchatHT)} HT sur ${a.document} × ${ca != null ? coefTxt(ca) : `${coefTxt(r.coefMin)} à ${coefTxt(r.coefMax)}`}. À garder seulement si elle est posée.` })
    if (e.calibrage) lignes.push({ libelle: 'Calibrage caméra ADAS', quantite: 1, basseHT: r.calibrageFactureHT, hauteHT: r.calibrageFactureHT,
      justification: `Véhicule équipé d’une caméra : calibrage obligatoire après remplacement, forfait ${eur(r.calibrageFactureHT)} HT (grille). Rapport de calibrage à joindre.` })
    if (e.prix.source === 'modele' || e.prix.source === 'marque') alertes.push(`Prix du vitrage estimé d’après ${e.prix.source === 'modele' ? 'le modèle' : 'la marque'}, pas d’après sa référence : à confirmer par la facture VSF avant de s’en servir face à un expert.`)
    if (!e.eurocodes.length) alertes.push('Pas d’Eurocode dans le dossier : un expert demande la référence exacte du vitrage.')
  }
  const venteBasseHT = pv == null ? null : c2(lignes.reduce((t, x) => t + x.basseHT, 0))
  const venteHauteHT = pv == null ? null : c2(lignes.reduce((t, x) => t + x.hauteHT, 0))
  const annexesHT = c2(e.accessoires.reduce((t, a) => t + a.prixAchatHT, 0))
  const detailCout = [
    ...(pv != null ? [{ libelle: 'Pare-brise', montant: pv }] : []),
    { libelle: 'Colle', montant: r.colleCoutHT },
    ...(e.calibrage ? [{ libelle: 'Calibreur', montant: r.calibrageCoutHT }] : []),
    { libelle: 'Poseur', montant: e.technicienHT },
    ...(annexesHT > 0 ? [{ libelle: 'Produits annexes', montant: annexesHT }] : []),
    ...(e.reseauHT > 0 ? [{ libelle: 'Gestion Réseau Glace', montant: e.reseauHT }] : []),
    ...(e.autresHT > 0 ? [{ libelle: 'Autres coûts', montant: e.autresHT }] : []),
  ]
  const coutHT = pv == null ? null : c2(detailCout.reduce((t, x) => t + x.montant, 0))
  const baseMarge = e.recetteReelleHT != null && e.recetteReelleHT > 0 ? 'reelle' as const : venteBasseHT != null ? 'chiffrage_bas' as const : null
  const recette = baseMarge === 'reelle' ? e.recetteReelleHT : venteBasseHT
  const margeReferenceHT = recette != null && coutHT != null ? c2(recette - coutHT) : null
  const ref = venteBasseHT != null && venteHauteHT != null ? (venteBasseHT + venteHauteHT) / 2 : null
  let ecartSidexa: Chiffrage['ecartSidexa'] = null
  if (e.sidexaHT && e.sidexaHT > 0 && ref != null) {
    const pct = Math.round(((ref - e.sidexaHT) / e.sidexaHT) * 1000) / 10
    const p = Math.abs(pct).toLocaleString('fr-FR')
    ecartSidexa = { pct, sidexaHT: e.sidexaHT, texte: `Le chiffrage suggéré (milieu de fourchette ${eur(c2(ref))}) est ${pct >= 0 ? `${p} % au-dessus` : `${p} % en dessous`} de Sidexa (${eur(e.sidexaHT)}). Pour information seulement.` }
    if (venteHauteHT! > e.sidexaHT * 1.1) alertes.push(`Le haut de la fourchette (${eur(venteHauteHT!)}) dépasse Sidexa de plus de 10 % : rester plutôt vers le bas pour être défendable.`)
  }
  return { mode: detaille ? 'detaille' : 'forfait', lignes, venteBasseHT, venteHauteHT, coutHT, detailCout, margeReferenceHT, baseMarge, cadeau: cadeauAProposer(margeReferenceHT, r, e.vitrage), ecartSidexa, alertes }
}
