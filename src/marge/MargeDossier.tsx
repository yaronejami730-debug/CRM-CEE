import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../supabase'
import { calculerDossier, REGLAGES_DEFAUT, type Dossier as Saisie, type Mode } from './moteur-marge'
import BlocCadeau from './BlocCadeau'
import BlocDevis, { type DevisEtat } from './BlocDevis'
import BlocAttestation from '../cadeaux/BlocAttestation'
import type { TypeAvantage } from '../cadeaux/attestation'
import CommentCalcule from './CommentCalcule'
import { lireReglagesMarge, REGLAGES_MARGE_DEFAUT, type ReglagesMarge } from './reglagesMarge'
import { eurocodesDe, lectureMarge, type LectureDocuments, type LectureMarge } from './lecture-documents'
import { buildCoutRevientPdf, piecesDossier, type CoutRevientInput, type PosteCout, type Source } from './pdfCoutRevient'
import { buildDevisEbauchePdf, mentionAvantageDossier } from './pdfDevisEbauche'
import { getSettings } from '../documents/docService'
import { chiffrer, estimerPrixVitrage, relevesDepuisDocuments, type Chiffrage, type PrixEstime, type ReleveVitrage } from './chiffrage'
import { reglagesChiffrage } from './reglagesMarge'
import { vitrageLabel } from '../dossiers/types'
import { colleRetenue, margeSansAcquisition, NOM_CATEGORIE, NOM_SOURCE, preremplirMarge, type Preremplissage, type SourceValeur, type TarifTechnicien } from './tarif-technicien'

// Onglet « Marge » du dossier, refait le 30/11/2026 sur le moteur unique (moteur-marge.ts, fourni par le propriétaire) : TOUT en HT.
//  1. On importe la facture envoyée à l'assurance (« non acquittée ») : l'IA lit HT / TVA / TTC / lignes / franchise (fonction marge-facture),
//     contrôlée au centime (HT + TVA = TTC). Tout reste modifiable à la main.
//  2. Trois réponses : la franchise (TTC, payée / offerte en remise / pas encaissée), le cadeau (chèque sans TVA ou objet TTC),
//     le pare-brise acheté chez VSF (montant saisi, une facture VSF peut couvrir deux dossiers).
//  3. Le reste est prérempli : technicien (prix figé du dossier, sinon 80 € sans TVA), calibrage sous-traitant 105 HT si calibrage,
//     Réseau Glace 30 HT, coût d'acquisition (dépenses des 30 derniers jours / dossiers avec une date d'intervention).
// Enregistré dans dossier_marges (ca = facture HT, couts, benefice = marge HT) ; la saisie complète va dans lignes[0] (v: 2).
// L'ancien calcul (lignes forfaitaires 200 / 120 / 105…) n'est plus utilisé. Administrateur seulement.
// 10/12/2026 (demande du propriétaire) : marge AUTOMATIQUE selon le contrat du technicien (tarif-technicien.ts, SQL 153).
//  - Technicien : prix de SON contrat selon le vitrage du dossier (pare-brise, latérale, lunette…), 5 étoiles si l'avis est connu ;
//    colle en ligne distincte, plafonnée par pose ; sinon prix figé, sinon coût par défaut.
//  - Recette et pièces : préremplies par la lecture des documents quand elle existe (lecture-documents.ts), toujours modifiables.
//  - Coût d'acquisition RETIRÉ de la marge du dossier (il reste dans la rentabilité globale).
//  Chaque valeur affiche sa source (contrat, défaut, document, saisi).


type Franchise = 'client' | 'remise' | 'perdue'
interface Champs {
  facture: string; factureMode: Mode; calibFacture: string; deduite: boolean
  franchise: string; franchiseQui: Franchise
  cadeau: string; cadeauCheque: boolean
  verre: string; verreMode: Mode
  technicien: string; technicienTVA: boolean
  calibrage: boolean; calibCout: string; reseau: string; autres: string
  /** @deprecated 10/12/2026 : l'acquisition n'entre plus dans la marge du dossier (anciennes saisies seulement) */ lead?: string
  /** colle facturée par le technicien (HT), plafond du contrat */ colle?: string; collePlafond?: number | null
  /** avis client 5 étoiles (tarif pare-brise majoré dans certains contrats) */ avis5?: boolean
  /** d'où vient chaque valeur (contrat, défaut, document, saisi) */ sources?: Partial<Record<CleSource, SourceValeur>>
  /** cadeau choisi dans le catalogue (règle des 500 €) ; dépassement du cadeau max confirmé par un administrateur */ cadeauId?: string | null; depassement?: { le: string } | null
  /** devis Réseau Glace : origine jamais modifiée, propositions, lignes cochées (qui, quand) */ devis?: DevisEtat | null
  /** 11/12/2026 : montant du rapport Sidexa (HT), pour comparaison seulement : jamais une base du chiffrage */ sidexa?: string
  /** dossier sous le seuil : décision manuelle */ decision?: { choix: 'accepter' | 'minimum' | 'refuser'; par: string; le: string } | null
}
type CleSource = 'facture' | 'verre' | 'technicien' | 'calibCout' | 'reseau' | 'colle'
interface Lu { numero: string | null; date: string | null; ttc: number | null; controles: string[] }
/** Résumé figé à chaque enregistrement (tableau de bord : marge, TVA, acquisition, calibrage) */
export interface Resume { le: string; factureHT: number; coutTotalHT: number; margeHT: number; tvaAReverser: number; tvaCollectee: number; tvaDeductible: number; lead: number; calibrage: boolean }
export interface Enregistre { v: 2; champs: Champs; lu?: Lu | null; resume?: Resume }

const nb = (s: string) => { const n = Number(String(s).replace(/\s/g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0 }
const txt = (n: number | null | undefined) => (n == null ? '' : String(Math.round(n * 100) / 100).replace('.', ','))
const eur = (n: number) => `${n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`
const c2 = (n: number) => Math.round(n * 100) / 100

interface DossierMarge {
  id: string; numero?: string | null; franchise: number | null; calibrage_requis?: boolean | null; prix_partenaire?: number | null
  tech_contact_id?: string | null; vitrage?: string | null; elements_endommages?: string[] | null; rdv_code_insee?: string | null
  /** 16/12/2026 (attestation de remise du cadeau) : le dossier complet est passé par DossierView ; seuls ces champs servent au bloc */
  client_prenom?: string | null; client_nom?: string | null; client_adresse?: string | null; adresse_carte_grise?: string | null
  marque?: string | null; modele?: string | null; plaque?: string | null; date_intervention?: string | null
  /** cadeau annoncé au client (onglet Technicien, SQL 134/158) : repli du préremplissage de l'attestation */
  cadeau_id?: string | null; cadeau_nom?: string | null; cadeau_valeur?: number | null; cadeau_type?: string | null
}

function depart(d: DossierMarge, p: Preremplissage): Champs {
  return {
    facture: p.facture != null ? txt(p.facture) : '', factureMode: 'HT', calibFacture: p.calibFacture != null ? txt(p.calibFacture) : '', deduite: false,
    franchise: d.franchise ? txt(d.franchise) : '', franchiseQui: 'client',
    cadeau: '', cadeauCheque: true,
    verre: p.verre != null ? txt(p.verre) : '', verreMode: 'HT',
    technicien: txt(p.technicien), technicienTVA: p.technicienTVA,
    // 10/12/2026 (audit) : calibrage aussi quand le document Réseau Glace en facture un (même si la case du dossier n'est pas cochée)
    calibrage: !!d.calibrage_requis || p.calibFacture != null, calibCout: txt(p.calibCout), reseau: txt(p.reseau), autres: '',
    colle: p.colle ? txt(p.colle) : '', collePlafond: p.cout.plafondColle, avis5: false, sources: { ...p.sources },
  }
}

/** Champs saisis → entrée du moteur. La facture peut déjà déduire la franchise : on reconstitue le total brut. */
export function versMoteur(c: Champs): Partial<Saisie> {
  const t = REGLAGES_DEFAUT.tauxTVA
  const factHT = c.factureMode === 'HT' ? nb(c.facture) : nb(c.facture) / (1 + t)
  const fr = nb(c.franchise)
  const brutHT = factHT + (c.deduite && fr > 0 ? fr / (1 + t) : 0)
  const calibHT = Math.min(nb(c.calibFacture), brutHT)
  return {
    verreFacture: { valeur: brutHT - (c.calibrage ? calibHT : 0), mode: 'HT' },
    mainOeuvreFacture: { valeur: 0, mode: 'HT' }, autresLignesFacture: { valeur: 0, mode: 'HT' },
    calibrage: c.calibrage, calibrageFacture: { valeur: c.calibrage ? calibHT : 0, mode: 'HT' }, calibrageCout: { valeur: nb(c.calibCout), mode: 'HT' },
    verreAchat: { valeur: nb(c.verre), mode: c.verreMode },
    technicien: { valeur: nb(c.technicien), mode: 'HT' }, technicienAvecTVA: c.technicienTVA,
    colleTechnicien: { valeur: colleRetenue(nb(c.colle ?? ''), c.collePlafond ?? null).montant, mode: 'HT' },
    reseau: { valeur: nb(c.reseau), mode: 'HT' }, lead: { valeur: 0, mode: 'HT' }, autresCouts: { valeur: nb(c.autres), mode: 'HT' },
    cadeau: { valeur: nb(c.cadeau), mode: 'TTC' }, cadeauSansTVA: c.cadeauCheque,
    franchise: c.franchiseQui === 'client' ? 0 : fr, franchiseEnRemise: c.franchiseQui === 'remise',
  }
}

/** Preuve par la trésorerie : encaissé − payé − TVA reversée doit retomber sur la marge HT */
export function tresorerie(s: Partial<Saisie>, r: ReturnType<typeof calculerDossier>) {
  const t = REGLAGES_DEFAUT.tauxTVA, ht = (m?: { valeur: number; mode: Mode }) => (!m ? 0 : m.mode === 'HT' ? m.valeur : m.valeur / (1 + t))
  const nonEncaisse = !s.franchiseEnRemise ? (s.franchise ?? 0) : 0
  const encaisse = r.factureTTC - nonEncaisse
  const verreTTC = ht(s.verreAchat) * (1 + t)
  const tech = s.technicienAvecTVA ? (ht(s.technicien) + ht(s.colleTechnicien)) * (1 + t) : (s.technicien?.valeur ?? 0) + (s.colleTechnicien?.valeur ?? 0)
  const calib = s.calibrage ? ht(s.calibrageCout) * (1 + t) : 0
  const autres = (ht(s.reseau) + ht(s.autresCouts)) * (1 + t)
  const cadeau = s.cadeauSansTVA ? (s.cadeau?.valeur ?? 0) : (s.cadeau?.mode === 'HT' ? (s.cadeau?.valeur ?? 0) * (1 + t) : (s.cadeau?.valeur ?? 0))
  const reste = encaisse - verreTTC - tech - calib - autres - cadeau - r.tva.aReverser
  return { encaisse, verreTTC, tech, calib, autres, cadeau, reste: c2(reste), juste: Math.abs(reste - r.margeHT) <= 0.03 }
}

// 17/12/2026 (relecture, constat 5) : toute modification de la saisie part de l'état le plus récent (prev), jamais du « c » du rendu.
// Une réponse lente (lecture de la facture, lecture ou analyse du devis) ne remet plus d'anciennes valeurs : un cadeau tapé pendant
// l'attente (80 au lieu de 50) reste, et l'attestation ne se réécrit plus d'elle-même à l'ancien montant.
/** modification ordinaire : les champs donnés remplacent ceux de l'état le plus récent */
export function fusionChamps(prev: Champs | null, p: Partial<Champs>): Champs | null {
  return prev ? { ...prev, ...p } : prev
}
/** saisie à la main : la valeur prend la source « saisi », ajoutée aux sources les plus récentes */
export function fusionSaisie(prev: Champs | null, cle: CleSource, p: Partial<Champs>): Champs | null {
  return prev ? { ...prev, ...p, sources: { ...(prev.sources ?? {}), [cle]: 'manuel' } } : prev
}
/** facture lue par l'IA (fonction marge-facture) */
export interface FactureLue { total_ht: number | null; total_ttc: number | null; franchise_ttc: number | null; franchise_deduite: boolean | null }
/** facture lue appliquée sur l'état le plus récent : seuls la recette, le calibrage facturé et la franchise changent */
export function avecFactureLue(prev: Champs | null, fa: FactureLue, calib: number): Champs | null {
  if (!prev) return prev
  return { ...prev,
    facture: fa.total_ht != null ? txt(fa.total_ht) : txt(fa.total_ttc), factureMode: fa.total_ht != null ? 'HT' : 'TTC', sources: { ...(prev.sources ?? {}), facture: 'document' },
    calibFacture: calib > 0 ? txt(calib) : prev.calibFacture, calibrage: prev.calibrage || calib > 0,
    franchise: fa.franchise_ttc ? txt(fa.franchise_ttc) : prev.franchise, deduite: fa.franchise_deduite === true }
}

async function fichierB64(f: File): Promise<string> {
  const b = new Uint8Array(await f.arrayBuffer()); let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}

export default function MargeDossier({ dossier, lecture }: { dossier: DossierMarge; lecture?: LectureDocuments | null }) {
  const [c, setC] = useState<Champs | null>(null), [lu, setLu] = useState<Lu | null>(null), [ancien, setAncien] = useState<number | null>(null)
  const [moyennes, setMoyennes] = useState<number[]>([])
  const [tarif, setTarif] = useState<TarifTechnicien | null>(null), [nomTech, setNomTech] = useState(''), [g, setG] = useState<ReglagesMarge>(REGLAGES_MARGE_DEFAUT)
  const [busy, setBusy] = useState(''), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null), [le, setLe] = useState(''), [detail, setDetail] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const dRef = useRef(dossier); dRef.current = dossier
  // 10/12/2026 (fusion) : sans prop « lecture », l'onglet lit lui-même les documents du dossier déjà lus par l'IA (onglet Documents, SQL 152)
  const [lectureDocs, setLectureDocs] = useState<LectureDocuments | null>(null)
  const lectureEff = lecture ?? lectureDocs
  const lRef = useRef(lectureEff); lRef.current = lectureEff
  // 11/12/2026 : lecture complète (lignes fournisseur) et identité du véhicule, pour le PDF « Coût de revient »
  const [lmFull, setLmFull] = useState<LectureMarge | null>(null), [releves, setReleves] = useState<ReleveVitrage[]>([])
  const [ident, setIdent] = useState<{ plaque: string | null; ref_pare_brise: string | null; marque: string | null; modele: string | null; annee: number | null; vin?: string | null; client_prenom?: string | null; client_nom?: string | null } | null>(null)
  // 17/12/2026 (relecture, constat 9) : +1 à chaque attestation générée ou régénérée : le bloc Devis relit alors la mention de l'avantage
  const [versionAtt, setVersionAtt] = useState(0)

  useEffect(() => {
    let fini = false
    void (async () => {
      const { data } = await supabase.from('dossier_marges').select('lignes,benefice,updated_at').eq('dossier_id', dossier.id).maybeSingle()
      const v2 = Array.isArray(data?.lignes) && (data!.lignes as { v?: number }[])[0]?.v === 2 ? (data!.lignes as Enregistre[])[0] : null
      // 10/12/2026 : plus de coût d'acquisition ici (jamais dans la marge du dossier) ; le contrat du technicien du dossier à la place
      const cid = dRef.current.tech_contact_id ?? null
      const [tf, ct, reg, hist, docs, dv, autresDocs] = await Promise.all([
        cid ? supabase.from('tarifs_technicien').select('*').eq('contact_id', cid).maybeSingle() : Promise.resolve({ data: null }),
        cid ? supabase.from('contacts').select('nom,prenom,entreprise').eq('id', cid).maybeSingle() : Promise.resolve({ data: null }),
        lireReglagesMarge(),
        // marges après cadeau des derniers dossiers posés (moyenne glissante du module cadeau), sans ce dossier
        supabase.from('dossier_marges').select('dossier_id,lignes,dossiers!inner(date_intervention,statut)').neq('dossier_id', dossier.id).in('dossiers.statut', ['Posé', 'Clos', 'Facturé', 'Payé']).order('updated_at', { ascending: false }).limit(200),
        // 10/12/2026 : lectures IA des documents (devis / facture Réseau Glace, factures fournisseur) ; erreur (SQL 152 absent) = rien de lu
        supabase.from('dossier_documents').select('id,label,created_at,lecture_ia').eq('dossier_id', dossier.id).not('lecture_ia', 'is', null),
        // 11/12/2026 : plaque + Eurocode du dossier, et factures fournisseur lues dans les AUTRES dossiers (une facture VSF couvre souvent 2 pare-brise)
        supabase.from('dossiers').select('plaque,ref_pare_brise,marque,modele,annee,vin,client_prenom,client_nom').eq('id', dossier.id).maybeSingle(),
        // 11/12/2026 : toutes les factures fournisseur lues (2 ans) : elles servent aussi de base de prix au moteur de chiffrage (sans API)
        supabase.from('dossier_documents').select('id,label,created_at,lecture_ia,dossier_id,dossiers(numero,marque,modele,annee,ref_pare_brise)').eq('kind', 'facture_fournisseur')
          .not('lecture_ia', 'is', null).gte('created_at', new Date(Date.now() - 730 * 86400000).toISOString()).order('created_at', { ascending: false }).limit(1000),
      ])
      type DocL = { id: string; label?: string; created_at: string; lecture_ia?: unknown }
      const id = dv.data as { plaque: string | null; ref_pare_brise: string | null; marque: string | null; modele: string | null; annee: number | null; vin: string | null; client_prenom: string | null; client_nom: string | null } | null
      type DocR = DocL & { dossier_id: string; dossiers: { numero: string | null; marque: string | null; modele: string | null; annee: number | null; ref_pare_brise: string | null } | null }
      const tous = autresDocs.error ? [] : ((autresDocs.data ?? []) as unknown as DocR[])
      const ailleurs = tous.filter((x) => x.dossier_id !== dossier.id)
      const autres = id && !autresDocs.error ? { docs: ailleurs.filter((x) => x.created_at >= new Date(Date.now() - 180 * 86400000).toISOString()), plaque: id.plaque, eurocodes: eurocodesDe(id.ref_pare_brise) } : null
      const lm = docs.error ? null : lectureMarge((docs.data ?? []) as DocL[], autres)
      const lectureLue = lm && lm.documents > 0 ? lm : null
      const hs = ((hist.data ?? []) as unknown as { lignes: Enregistre[]; dossiers: { date_intervention: string | null } | null }[])
        .filter((x) => Array.isArray(x.lignes) && x.lignes[0]?.v === 2 && x.lignes[0].resume)
        .sort((a, b) => String(b.dossiers?.date_intervention ?? '').localeCompare(String(a.dossiers?.date_intervention ?? '')))
      // anciennes marges : l'acquisition y était comptée, on la rajoute pour comparer ce qui est comparable
      const moy = hs.map((x) => margeSansAcquisition(x.lignes[0]!.resume!))
      const t = (tf.data as TarifTechnicien | null) ?? null
      const co = ct.data as { nom: string | null; prenom: string | null; entreprise: string | null } | null
      if (fini) return
      setLectureDocs(lectureLue); if (!lRef.current) lRef.current = lectureLue
      setLmFull(lm); setIdent(id); setReleves(relevesDepuisDocuments(ailleurs))
      setTarif(t); setNomTech(co ? (co.entreprise || [co.prenom, co.nom].filter(Boolean).join(' ')) : ''); setG(reg); setMoyennes(moy)
      if (v2) { setC(v2.champs); setLu(v2.lu ?? null) }
      else { setC(depart(dRef.current, preremplirMarge({ dossier: dRef.current, tarif: t, avis5: false, reglages: reg, lecture: lRef.current }))); if (data) setAncien(Number(data.benefice)) }
      if (data) setLe(data.updated_at as string)
    })()
    return () => { fini = true }
  }, [dossier.id])

  const saisie = useMemo(() => (c ? versMoteur(c) : null), [c])

  // 11/12/2026 (demande du propriétaire) : chiffrage maison sur les pièces (jamais sur Sidexa) et cadeau à proposer
  function calculChiffrage(): { prix: PrixEstime; ch: Chiffrage } | null {
    if (!c) return null
    const ce = (lmFull?.lignesFournisseur ?? []).filter((l) => l.rattachement === 'ce_dossier')
    const somme = (xs: typeof ce) => Math.round(xs.reduce((t, l) => t + (l.montantHT ?? 0), 0) * 100) / 100
    const vitre = ce.filter((l) => l.categorie === 'vitrage'), annexes = ce.filter((l) => l.categorie !== 'vitrage')
    const verreHT = c.verre.trim() === '' ? null : c.verreMode === 'HT' ? nb(c.verre) : nb(c.verre) / 1.2
    const duDossier = vitre.length ? { prixHT: somme(vitre), source: 'facture' as const } : verreHT ? { prixHT: verreHT, source: 'saisi' as const } : null
    const eurocodes = eurocodesDe(ident?.ref_pare_brise)
    const prix = estimerPrixVitrage({ eurocodes, marque: ident?.marque ?? null, modele: ident?.modele ?? null, annee: ident?.annee ?? null }, releves, duDossier)
    const recette = c.facture.trim() === '' ? null : c.factureMode === 'HT' ? nb(c.facture) : nb(c.facture) / 1.2
    const vitrage = dossier.vitrage ?? "pare_brise"
    // accessoires réellement achetés pour ce dossier (enjoliveurs, joints, clips…) ; la colle du fournisseur est déjà dans le forfait kit
    const accessoires = vitre.length ? annexes.filter((l) => l.categorie !== 'frais' && !/colle|primaire|activateur/i.test(l.libelle) && (l.montantHT ?? 0) > 0)
      .map((l) => ({ libelle: l.libelle, reference: l.reference, prixAchatHT: l.montantHT ?? 0, document: l.document })) : []
    const ch = chiffrer({ vitrage, vitrageLibelle: vitrageLabel(vitrage), prix, eurocodes, accessoires, calibrage: c.calibrage, technicienHT: nb(c.technicien),
      reseauHT: nb(c.reseau), autresHT: nb(c.autres), recetteReelleHT: recette, sidexaHT: nb(c.sidexa ?? '') || null }, reglagesChiffrage(g))
    return { prix, ch }
  }

  // 11/12/2026 (demande du propriétaire) : ébauche de devis maison au nom du client, indicative, chaque ligne justifiée
  async function exporterDevis() {
    const cc = calculChiffrage()
    if (!cc) return
    setBusy('devis'); setMsg(null)
    try {
      const st = await getSettings()
      const veh = [ident?.marque, ident?.modele, ident?.annee ? `(${ident.annee})` : null].filter(Boolean).join(' ')
      const bytes = await buildDevisEbauchePdf({ numero: dossier.numero ?? null, client: [ident?.client_prenom, ident?.client_nom].filter(Boolean).join(' '), vehicule: veh,
        plaque: ident?.plaque ?? null, vin: ident?.vin ?? null, prix: cc.prix, ch: cc.ch,
        // 16/12/2026 : franchise offerte = ligne « Remise commerciale » chiffrée ; mention de l'avantage seulement si l'option des réglages est allumée
        franchiseOfferteTTC: c?.franchiseQui === 'remise' ? nb(c.franchise) : 0, mentionAvantage: await mentionAvantageDossier(dossier.id).catch(() => null) }, st.societe, new Date())
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }))
      const a = document.createElement('a'); a.href = url; a.download = `Ebauche-devis-${dossier.numero ?? dossier.id}.pdf`; a.click()
      setTimeout(() => URL.revokeObjectURL(url), 60000)
      setMsg({ ok: true, t: 'Ébauche de devis téléchargée (indicative).' })
    } catch { setMsg({ ok: false, t: 'L’ébauche de devis n’a pas pu être créée.' }) }
    setBusy('')
  }

  // 11/12/2026 : pièces du dossier (documents, photos) ; une lecture refusée = pièce comptée absente
  async function chargerPieces() {
    const [kd, tp, pc] = await Promise.all([
      supabase.from('dossier_documents').select('kind').eq('dossier_id', dossier.id),
      supabase.from('tech_photos').select('phase').eq('dossier_id', dossier.id),
      supabase.from('photos').select('id', { count: 'exact', head: true }).eq('dossier_id', dossier.id).eq('origine', 'client'),
    ])
    return piecesDossier({ kinds: ((kd.data ?? []) as { kind: string }[]).map((x) => x.kind), phases: ((tp.data ?? []) as { phase: string }[]).map((x) => x.phase),
      photosClient: pc.count ?? 0, eurocode: eurocodesDe(ident?.ref_pare_brise).length > 0, calibrage: !!c?.calibrage })
  }

  // 11/12/2026 (demande du propriétaire) : PDF « Coût de revient » du dossier, même incomplet : il dit ce qui manque
  async function exporterCoutRevient() {
    if (!c) return
    setBusy('pdf'); setMsg(null)
    try {
      const ht = (v: string, mode: Mode = 'HT') => (v.trim() === '' ? null : mode === 'HT' ? nb(v) : Math.round((nb(v) / 1.2) * 100) / 100)
      const src = (k: CleSource, v: string): Source => (v.trim() === '' ? 'absent' : ((c.sources ?? {})[k] ?? 'manuel'))
      const fo = lmFull?.lignesFournisseur ?? []
      const ce = fo.filter((l) => l.rattachement === 'ce_dossier')
      const somme = (xs: typeof fo) => Math.round(xs.reduce((t, l) => t + (l.montantHT ?? 0), 0) * 100) / 100
      const vitre = ce.filter((l) => l.categorie === 'vitrage'), annexes = ce.filter((l) => l.categorie !== 'vitrage')
      const postes: PosteCout[] = [
        { libelle: 'Pare-brise et pièces (VSF, Distri Pare-Brise)', montantHT: ht(c.verre, c.verreMode), source: src('verre', c.verre),
          detail: ce.length ? `Dont pare-brise ${eur(somme(vitre))}, produits annexes ${eur(somme(annexes))} (kit, joints, clips…), d’après les factures lues.` : undefined },
        { libelle: 'Colle', montantHT: ht(c.colle ?? ''), source: src('colle', c.colle ?? '') },
        ...(c.calibrage ? [{ libelle: 'Calibrage (calibreur)', montantHT: ht(c.calibCout), source: src('calibCout', c.calibCout) }] : []),
        { libelle: `Poseur${nomTech ? ` : ${nomTech}` : ''}`, montantHT: ht(c.technicien), source: src('technicien', c.technicien), detail: c.technicienTVA ? undefined : 'Poseur sans TVA : le montant payé est le coût.' },
        ...(nb(c.reseau) > 0 ? [{ libelle: 'Gestion Réseau Glace', montantHT: ht(c.reseau), source: src('reseau', c.reseau) }] : []),
        ...(nb(c.autres) > 0 ? [{ libelle: 'Autres coûts', montantHT: ht(c.autres), source: 'manuel' as Source }] : []),
        nb(c.cadeau) > 0 ? { libelle: `Cadeau client${c.cadeauCheque ? ' (chèque, sans TVA)' : ' (TTC, TVA non récupérée)'}`, montantHT: nb(c.cadeau), source: 'manuel' }
          : { libelle: 'Cadeau client', montantHT: null, source: 'absent', detail: 'Pas encore choisi : non compté.' },
      ]
      const veh = [ident?.marque, ident?.modele, ident?.annee ? `(${ident.annee})` : null].filter(Boolean).join(' ')
      const entree: CoutRevientInput = {
        numero: dossier.numero ?? null, vehicule: veh, plaque: ident?.plaque ?? null, eurocodesDossier: eurocodesDe(ident?.ref_pare_brise),
        technicien: nomTech || null, calibrage: c.calibrage,
        recetteHT: ht(c.facture, c.factureMode), recetteSource: src('facture', c.facture),
        postes, cadeauChoisi: nb(c.cadeau) > 0, resultat: r, lignesFournisseur: fo,
        lecturesControlees: !!lmFull?.toutControle, documentsLus: lmFull?.documents ?? 0,
        chiffrage: calculChiffrage(),
        pieces: await chargerPieces(),
      }
      const st = await getSettings()
      const bytes = await buildCoutRevientPdf(entree, st.societe, new Date())
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }))
      const a = document.createElement('a'); a.href = url; a.download = `Cout-de-revient-${dossier.numero ?? dossier.id}.pdf`; a.click()
      setTimeout(() => URL.revokeObjectURL(url), 60000)
      setMsg({ ok: true, t: 'PDF « Coût de revient » téléchargé.' })
    } catch { setMsg({ ok: false, t: 'Le PDF n’a pas pu être créé.' }) }
    setBusy('')
  }
  const r = useMemo(() => (saisie ? calculerDossier(saisie, { objectifMarge: g.objectifMarge, nombreAssocies: g.nombreAssocies }) : null), [saisie, g])
  const tr = useMemo(() => (saisie && r ? tresorerie(saisie, r) : null), [saisie, r])
  // marge avant cadeau (sans franchise offerte) et coût de la franchise offerte, pour le module cadeau
  const r0 = useMemo(() => (saisie ? calculerDossier({ ...saisie, cadeau: { valeur: 0, mode: 'TTC' } }, { objectifMarge: g.objectifMarge, nombreAssocies: g.nombreAssocies }) : null), [saisie, g])
  const franchiseCout = !saisie?.franchise ? 0 : saisie.franchiseEnRemise ? saisie.franchise / 1.2 : saisie.franchise
  if (!c || !r || !tr) return <p className="muted">Chargement…</p>
  // 17/12/2026 (relecture, constat 5) : mise à jour fonctionnelle (voir fusionChamps) : appelée après un await, elle ne ramène plus l'ancien état
  const maj = (p: Partial<Champs>) => { setMsg(null); setC((prev) => fusionChamps(prev, p)) }
  /** saisie à la main : la valeur prend la source « saisi » */
  const majS = (cle: CleSource, p: Partial<Champs>) => { setMsg(null); setC((prev) => fusionSaisie(prev, cle, p)) }
  // ce que dit le contrat (ou le défaut) pour ce dossier, avec l'avis 5 étoiles coché ou non
  const auto = preremplirMarge({ dossier, tarif, avis5: !!c.avis5, reglages: g, lecture: lectureEff })
  const plafondColle = c.collePlafond ?? auto.cout.plafondColle
  const colleSaisie = nb(c.colle ?? ''), colle = colleRetenue(colleSaisie, plafondColle)
  const badge = (cle: CleSource) => { const s = c.sources?.[cle]; return s ? <small className={`mg-source ${s}`}> · {NOM_SOURCE[s]}</small> : null }
  const renseigne = nb(c.facture) > 0 && nb(c.verre) > 0

  async function importer(f: File) {
    if (f.size > 8 * 1024 * 1024) { setMsg({ ok: false, t: 'Fichier trop lourd (8 Mo maximum).' }); return }
    const mime = f.type === 'application/pdf' ? 'application/pdf' : ['image/jpeg', 'image/png', 'image/webp'].includes(f.type) ? f.type : ''
    if (!mime) { setMsg({ ok: false, t: 'Format non pris en charge : PDF ou photo.' }); return }
    setBusy('import'); setMsg(null)
    try {
      const { data, error } = await supabase.functions.invoke('marge-facture', { body: { dossier: dossier.id, mime, b64: await fichierB64(f) } })
      if (error) throw new Error('Lecture impossible. Réessayez.')
      const j = data as { ok: boolean; message?: string; controles?: string[]; facture?: { numero: string | null; date: string | null; total_ht: number | null; total_ttc: number | null; total_tva: number | null; lignes: { type: string; montant_ht: number | null }[]; franchise_ttc: number | null; franchise_deduite: boolean | null } }
      if (!j.ok || !j.facture) throw new Error(j.message ?? 'Facture illisible : saisissez les montants à la main.')
      const fa = j.facture
      const calib = fa.lignes.filter((l) => l.type === 'calibrage').reduce((s, l) => s + (l.montant_ht ?? 0), 0)
      // 17/12/2026 (relecture, constat 5) : appliquée sur l'état le plus récent, pas sur le « c » d'avant la lecture (10 à 30 s d'attente)
      setC((c0) => avecFactureLue(c0, fa, calib))
      setLu({ numero: fa.numero, date: fa.date, ttc: fa.total_ttc, controles: j.controles ?? [] })
      setMsg({ ok: true, t: 'Facture lue : vérifiez les montants ci-dessous, puis répondez aux 3 questions.' })
    } catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
    setBusy('')
  }

  async function enregistrer() {
    setBusy('save'); setMsg(null)
    const resume: Resume = { le: new Date().toISOString(), factureHT: r!.factureHT, coutTotalHT: r!.coutTotalHT, margeHT: r!.margeHT, tvaAReverser: r!.tva.aReverser,
      tvaCollectee: r!.tva.collectee, tvaDeductible: r!.tva.deductible, lead: 0, calibrage: c!.calibrage }
    const lignes: Enregistre[] = [{ v: 2, champs: c!, lu, resume }]
    const { error } = await supabase.from('dossier_marges').upsert({ dossier_id: dossier.id, ca: Math.max(0, r!.factureHT), lignes, couts: r!.coutTotalHT, benefice: r!.margeHT, updated_at: new Date().toISOString() })
    setBusy('')
    if (error) setMsg({ ok: false, t: 'Enregistrement impossible. Réessayez.' }); else { setMsg({ ok: true, t: 'Marge enregistrée ✓' }); setLe(new Date().toISOString()); setAncien(null) }
  }

  const champ = (label: React.ReactNode, v: string, set: (s: string) => void, suffixe: React.ReactNode, aide?: React.ReactNode) => (
    <label className="mg-champ"><span>{label}</span>
      <span className="mg-saisie"><input value={v} inputMode="decimal" placeholder="0,00" onChange={(e) => set(e.target.value)} onFocus={(e) => e.target.select()} />{suffixe}</span>
      {aide && <small className="muted">{aide}</small>}</label>)
  const htttc = (m: Mode, set: (m: Mode) => void) => (
    <span className="mg-seg" role="group">{(['HT', 'TTC'] as const).map((x) => <button key={x} type="button" className={m === x ? 'on' : ''} onClick={() => set(x)}>{x}</button>)}</span>)
  const seg = <T extends string>(v: T, opts: [T, string][], set: (x: T) => void) => (
    <span className="mg-seg large" role="group">{opts.map(([k, l]) => <button key={k} type="button" className={v === k ? 'on' : ''} onClick={() => set(k)}>{l}</button>)}</span>)
  const margeAvantCadeau = (r0?.margeHT ?? 0) + franchiseCout
  const st = r.margeHT >= g.cadeau.margeCible ? { t: 'Objectif tenu', cls: 'ok' } : r.margeHT >= g.cadeau.seuilAlerte ? { t: 'Sous la cible', cls: 'moyen' } : { t: 'Sous le seuil', cls: 'bas' }
  const alertes = r.alertes.filter((a) => !/^Cadeau \+ franchise|plafond de|^Cadeau >/.test(a))

  return (
    <div className="mg">
      {ancien != null && <p className="mg-info">Ancien calcul (forfaits, HT et TTC mélangés) : {eur(ancien)}. Il sera remplacé dès que vous enregistrez ce nouveau calcul.</p>}

      <section className="mg-bloc">
        <h3>1. La facture envoyée à l’assurance</h3>
        <input ref={input} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importer(f) }} />
        <button type="button" className="btn primary mg-import" disabled={!!busy} onClick={() => input.current?.click()}>{busy === 'import' ? 'Lecture de la facture…' : '📄 Importer la facture (PDF ou photo)'}</button>
        {lu && <p className="muted small">Facture lue{lu.numero ? ` n° ${lu.numero}` : ''}{lu.date ? ` du ${new Date(`${lu.date}T12:00:00`).toLocaleDateString('fr-FR')}` : ''}{lu.ttc != null ? ` · ${eur(lu.ttc)} TTC` : ''}.</p>}
        {lu?.controles.map((t) => <p key={t} className="error small">⚠ {t}</p>)}
        <div className="mg-grille">
          {champ(<>Montant facturé{badge('facture')}</>, c.facture, (v) => majS('facture', { facture: v }), htttc(c.factureMode, (m) => maj({ factureMode: m })))}
          {c.calibrage && champ('Dont calibrage facturé', c.calibFacture, (v) => maj({ calibFacture: v }), <b className="mg-u">HT</b>)}
        </div>
        <label className="mg-case"><input type="checkbox" checked={c.deduite} onChange={(e) => maj({ deduite: e.target.checked })} /> Ce montant est déjà <b>sans la franchise</b> (l’assurance paie le total moins la franchise)</label>
      </section>

      <section className="mg-bloc">
        <h3>2. Franchise et pare-brise</h3>
        <div className="mg-q">
          {champ('Franchise', c.franchise, (v) => maj({ franchise: v }), <b className="mg-u">TTC</b>)}
          {nb(c.franchise) > 0 && seg(c.franchiseQui, [['client', 'Payée par le client'], ['remise', 'Offerte sur la facture'], ['perdue', 'Pas encaissée']], (v) => maj({ franchiseQui: v }))}
          {nb(c.franchise) > 0 && c.franchiseQui !== 'client' && <p className="mg-aide">{c.franchiseQui === 'remise'
            ? <>Offerte <b>sur la facture</b> : on facture {eur(nb(c.franchise))} TTC de moins, donc on ne paie pas de TVA dessus. Coût réel : <b>{eur(c2(nb(c.franchise) / 1.2))}</b> (le HT).</>
            : <>Pas encaissée : la facture reste au montant complet, on doit la TVA dessus, mais le client ne paie pas. Coût réel : <b>{eur(nb(c.franchise))}</b> (le TTC entier), soit {eur(c2(nb(c.franchise) - nb(c.franchise) / 1.2))} de plus qu’en remise.</>}</p>}
          {/* 16/12/2026 (demande du propriétaire) : la franchise offerte est une remise chiffrée, écrite sur la facture ; jamais « non encaissée et non affichée » */}
          {nb(c.franchise) > 0 && c.franchiseQui === 'remise' && <p className="mg-aide">Sur la facture Réseau Glace, ajoutez la ligne « Remise commerciale – franchise offerte : −{eur(nb(c.franchise))} TTC ».</p>}
          {nb(c.franchise) > 0 && c.franchiseQui === 'perdue' && <p className="mg-alerte">⚠ Franchise non encaissée et non affichée : à éviter ; préférez « Offerte sur la facture » (remise chiffrée).</p>}
        </div>
        <div className="mg-q" hidden>
          {champ('Cadeau au client', c.cadeau, (v) => maj({ cadeau: v }), <b className="mg-u">{c.cadeauCheque ? 'payé' : 'TTC'}</b>)}
          {nb(c.cadeau) > 0 && seg(c.cadeauCheque ? 'cheque' : 'objet', [['cheque', 'Chèque cadeau (sans TVA)'], ['objet', 'Objet acheté (prix TTC)']], (v) => maj({ cadeauCheque: v === 'cheque' }))}
        </div>
        <div className="mg-q">
          {champ(<>Pièces achetées (VSF, Distri Pare-Brise){badge('verre')}</>, c.verre, (v) => majS('verre', { verre: v }), htttc(c.verreMode, (m) => maj({ verreMode: m })), 'Le montant pour CE véhicule seulement (une facture fournisseur peut en couvrir deux).')}
          {lectureEff && ((auto.facture != null && nb(c.facture) !== auto.facture) || (auto.verre != null && nb(c.verre) !== auto.verre)) && <button type="button" className="mg-lien" onClick={() => maj({
            ...(auto.facture != null ? { facture: txt(auto.facture), factureMode: 'HT' as Mode } : {}), ...(auto.verre != null ? { verre: txt(auto.verre), verreMode: 'HT' as Mode } : {}),
            sources: { ...(c.sources ?? {}), ...(auto.facture != null ? { facture: 'document' as const } : {}), ...(auto.verre != null ? { verre: 'document' as const } : {}) } })}>
            Reprendre les montants des documents lus ({[auto.facture != null ? `recette ${eur(auto.facture)} HT` : '', auto.verre != null ? `pièces ${eur(auto.verre)} HT` : ''].filter(Boolean).join(', ')})</button>}
          {/* 11/12/2026 : pièces de ce véhicule trouvées sur une facture déposée dans un autre dossier (même plaque ou même Eurocode) */}
          {!!(lectureEff as { depuisAutresDossiers?: { document: string; montantHT: number }[] } | null)?.depuisAutresDossiers?.length && <p className="muted small">
            Dont, lu sur une facture d’un autre dossier (même plaque ou même Eurocode) : {(lectureEff as { depuisAutresDossiers: { document: string; montantHT: number }[] }).depuisAutresDossiers.map((x) => `${x.document} ${eur(x.montantHT)} HT`).join(' · ')}</p>}
        </div>
      </section>
      {(() => {
        const cc = calculChiffrage()
        if (!cc) return null
        const { prix, ch } = cc
        return (
          <section className="mg-bloc">
            <h3>Suggestions : chiffrage et cadeau</h3>
            <p className="muted small">Suggéré sur les pièces, jamais sur Sidexa. Libre à vous : rien n’est envoyé au client.</p>
            <p>Pare-brise : <b>{prix.prixHT == null ? 'prix inconnu' : `${eur(prix.prixHT)} HT`}</b> <span className="muted small">({prix.detail})</span></p>
            {ch.lignes.length > 0 && <ul className="small">{ch.lignes.map((l, i) => <li key={i}><b>{l.libelle}</b> : {l.basseHT === l.hauteHT ? eur(l.basseHT) : `${eur(l.basseHT)} à ${eur(l.hauteHT)}`} HT <span className="muted">— {l.justification}</span></li>)}</ul>}
            {ch.venteBasseHT != null && <p>Chiffrage suggéré : <b>{eur(ch.venteBasseHT)} à {eur(ch.venteHauteHT ?? 0)} HT</b> · coût de revient <b>{eur(ch.coutHT ?? 0)} HT</b></p>}
            {ch.alertes.map((a, i) => <p key={i} className="small" style={{ color: '#A15C00' }}>⚠ {a}</p>)}
            {ch.margeReferenceHT != null && <p>Marge {ch.baseMarge === 'reelle' ? 'avec la recette réelle' : 'sur le chiffrage bas (prudent)'} : <b>{eur(ch.margeReferenceHT)} HT</b></p>}
            {ch.cadeau && <p>🎁 Cadeau suggéré : <b>{ch.cadeau.montant > 0 ? eur(ch.cadeau.montant) : 'pas de cadeau'}</b> <span className="muted small">{ch.cadeau.explication}</span></p>}
            {champ('Rapport Sidexa (pour comparer seulement)', c.sidexa ?? '', (v) => maj({ sidexa: v }), <b className="mg-u">HT</b>)}
            {ch.ecartSidexa && <p className="muted small">{ch.ecartSidexa.texte}</p>}
          </section>)
      })()}

      <section className="mg-bloc">
        <h3>Cadeau client <span className="muted small">(piloté par la marge)</span></h3>
        <BlocCadeau g={g.cadeau} margeAvantCadeau={margeAvantCadeau} franchise={franchiseCout} moyennes={moyennes}
          choix={{ id: c.cadeauId ?? null, cout: nb(c.cadeau), depassement: c.depassement ?? null }}
          onChoix={(x) => maj({ cadeauId: x.id, cadeau: x.cout ? txt(x.cout) : '', cadeauCheque: true, depassement: x.depassement ?? null })} />
      </section>

      {/* 16/12/2026 (demande du propriétaire) : attestation de remise du cadeau (pièce comptable). Une seule saisie du montant :
          la valeur TTC du bloc écrit aussi le coût cadeau de la marge (chèque ou virement = sans TVA, objet = TTC). */}
      <section className="mg-bloc">
        <h3>Attestation de remise du cadeau <span className="muted small">(pièce comptable, jamais jointe à l’assurance sans votre clic)</span></h3>
        <BlocAttestation dossier={dossier} valeurMarge={String(c.cadeau ?? '').trim() ? nb(c.cadeau) : null} chequeMarge={c.cadeauCheque} cadeauIdMarge={c.cadeauId ?? null}
          nomCadeauMarge={g.cadeau.catalogue.find((x) => x.id === c.cadeauId)?.nom ?? null} lu={lu}
          onValeur={(valeur: number | null, type: TypeAvantage) => maj({ cadeau: txt(valeur), cadeauCheque: type !== 'objet' })}
          onGenere={() => setVersionAtt((n) => n + 1)} />
      </section>

      <section className="mg-bloc">
        <h3>Devis RéseauGlass <span className="muted small">(optimisation)</span></h3>
        <BlocDevis dossierId={dossier.id} gd={g.devis} gc={g.cadeau} etat={c.devis ?? { origine: null, totalHT: null, totalTTC: null, coches: {} }} onEtat={(e) => maj({ devis: e })}
          margeAvantCadeau={margeAvantCadeau} franchise={franchiseCout} moyennes={moyennes} franchiseOfferteTTC={c.franchiseQui === 'remise' ? nb(c.franchise) : 0} rafraichir={versionAtt} />
      </section>

      <section className="mg-bloc">
        <h3>3. Coûts préremplis <span className="muted small">(modifiables)</span></h3>
        <p className="muted small">Technicien{nomTech ? ` : ${nomTech}` : dossier.tech_contact_id ? '' : ' : pas encore choisi'} · vitrage : {NOM_CATEGORIE[auto.categorie].toLowerCase()}. {auto.cout.explication}</p>
        {auto.cout.alertes.map((a) => <p key={a} className="mg-alerte">⚠ {a}</p>)}
        <div className="mg-grille">
          {champ(<>Technicien{badge('technicien')}</>, c.technicien, (v) => majS('technicien', { technicien: v }), <b className="mg-u">{c.technicienTVA ? 'HT' : 'sans TVA'}</b>,
            nb(c.technicien) !== auto.technicien ? <button type="button" className="mg-lien" onClick={() => maj({ technicien: txt(auto.technicien), technicienTVA: auto.technicienTVA, collePlafond: auto.cout.plafondColle, sources: { ...(c.sources ?? {}), technicien: auto.sources.technicien } })}>Reprendre {eur(auto.technicien)} ({NOM_SOURCE[auto.sources.technicien]})</button> : undefined)}
          {champ(<>Colle (technicien){badge('colle')}</>, c.colle ?? '', (v) => majS('colle', { colle: v, collePlafond: plafondColle }), <b className="mg-u">{c.technicienTVA ? 'HT' : 'sans TVA'}</b>,
            colle.depasse ? <span className="error">Plafond du contrat : {eur(colle.montant)} par pose (compté {eur(colle.montant)}, pas {eur(colleSaisie)}).</span>
              : plafondColle != null ? `En supplément selon la quantité, ${eur(plafondColle)} maximum par pose.` : 'En supplément, si le technicien la facture.')}
          {champ(<>Réseau Glace (gestion){badge('reseau')}</>, c.reseau, (v) => majS('reseau', { reseau: v }), <b className="mg-u">HT</b>)}
          {c.calibrage && champ(<>Calibreur{badge('calibCout')}</>, c.calibCout, (v) => majS('calibCout', { calibCout: v }), <b className="mg-u">HT</b>)}
          {champ('Autres coûts (carburant, livraison…)', c.autres, (v) => maj({ autres: v }), <b className="mg-u">HT</b>)}
        </div>
        {auto.categorie === 'pare_brise' && <label className="mg-case"><input type="checkbox" checked={!!c.avis5} onChange={(e) => {
          // l'avis change le prix du contrat : on le reprend, sauf si le montant a été saisi à la main
          const a = preremplirMarge({ dossier, tarif, avis5: e.target.checked, reglages: g, lecture: lectureEff })
          maj({ avis5: e.target.checked, ...(c.sources?.technicien === 'manuel' ? {} : { technicien: txt(a.technicien), sources: { ...(c.sources ?? {}), technicien: a.sources.technicien } }) })
        }} /> Le client a laissé un avis 5 étoiles{tarif?.pare_brise_avis5 != null ? ` (contrat : ${eur(tarif.pare_brise_avis5)} au lieu de ${eur(tarif.pare_brise ?? 0)})` : ''}</label>}
        <label className="mg-case"><input type="checkbox" checked={c.technicienTVA} onChange={(e) => maj({ technicienTVA: e.target.checked })} /> Le technicien facture avec TVA (sinon : micro-entrepreneur, son prix est le coût)</label>
        <label className="mg-case"><input type="checkbox" checked={c.calibrage} onChange={(e) => maj({ calibrage: e.target.checked })} /> Calibrage sur ce dossier</label>
        <p className="muted small">Le coût d’acquisition (Google, Meta, leads) n’entre pas dans la marge du dossier : il est suivi dans la rentabilité globale.</p>
      </section>

      <section className={`mg-res ${renseigne ? st.cls : 'vide'}`}>
        {!renseigne ? <p className="mg-vide">Rentabilité non renseignée : il faut au moins le montant facturé et le prix du pare-brise.</p> : <>
          <div className="mg-res-tete"><span>Marge du dossier</span><b>{eur(r.margeHT)} <small>HT</small></b><span className={`mg-statut ${st.cls}`}>{st.t}</span></div>
          <div className="mg-chiffres">
            <div><span>Facturé</span><b>{eur(r.factureHT)} HT</b><small>{eur(r.factureTTC)} TTC</small></div>
            <div><span>Coûts</span><b>{eur(r.coutTotalHT)} HT</b></div>
            <div><span>Taux de marge</span><b>{Math.round(r.tauxMarge * 1000) / 10} %</b></div>
            <div><span>Par associé</span><b>{eur(r.margeParAssocie)}</b></div>
            <div><span>Objectif {g.objectifMarge} HT</span><b className={r.ecartObjectif >= 0 ? 'pos' : 'neg'}>{r.ecartObjectif >= 0 ? '+' : ''}{eur(r.ecartObjectif)}</b></div>
            <div><span>TVA à reverser</span><b>{eur(r.tva.aReverser)}</b><small>{eur(r.tva.collectee)} − {eur(r.tva.deductible)}</small></div>
          </div>
          {alertes.map((a) => <p key={a} className="mg-alerte">⚠ {a}</p>)}
          {r.margeHT < g.cadeau.seuilAlerte && <div className="mg-decision">
            <b>Dossier sous le seuil ({eur(g.cadeau.seuilAlerte)}) : décision manuelle</b>
            <span className="mg-seg large" role="group">{([['accepter', 'Accepter tel quel'], ['minimum', 'Cadeau minimum, sans franchise offerte'], ['refuser', 'Refuser le dossier']] as const).map(([k, l]) => (
              <button key={k} type="button" className={c.decision?.choix === k ? 'on' : ''} onClick={async () => {
                const { data } = await supabase.auth.getUser()
                const decision = { choix: k, par: data.user?.email ?? 'administrateur', le: new Date().toISOString() }
                const min = g.cadeau.catalogue.find((x) => x.id === `cheque_${g.cadeau.cadeauMinimum}`)
                maj(k === 'minimum' ? { decision, franchiseQui: 'client', cadeau: txt(g.cadeau.cadeauMinimum), cadeauCheque: true, cadeauId: min?.id ?? null, depassement: null } : { decision })
              }}>{l}</button>))}</span>
            {c.decision && <small className="muted">Décision « {c.decision.choix === 'accepter' ? 'accepter tel quel' : c.decision.choix === 'minimum' ? 'cadeau minimum sans franchise offerte' : 'refuser le dossier'} » par {c.decision.par} le {new Date(c.decision.le).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} (gardée à l’enregistrement).</small>}
          </div>}
          {!tr.juste && <p className="mg-alerte">⚠ Erreur : la preuve par la trésorerie ({eur(tr.reste)}) ne retombe pas sur la marge ({eur(r.margeHT)}).</p>}
          <button type="button" className="mg-lien" onClick={() => setDetail(!detail)}>{detail ? '▾' : '▸'} Comment c’est calculé</button>
          {detail && saisie && <CommentCalcule s={saisie} r={r} tr={tr} franchise={nb(c.franchise)} deduite={c.deduite} />}
        </>}
      </section>

      <button type="button" className="btn primary mg-save" disabled={!!busy || !renseigne} onClick={() => void enregistrer()}>{busy === 'save' ? 'Enregistrement…' : 'Enregistrer la marge'}</button>
      <button type="button" className="btn mg-save" disabled={!!busy} onClick={() => void exporterCoutRevient()}>{busy === 'pdf' ? 'Création du PDF…' : '📄 Coût de revient (PDF)'}</button>
      <button type="button" className="btn mg-save" disabled={!!busy} onClick={() => void exporterDevis()}>{busy === 'devis' ? 'Création du PDF…' : '📝 Ébauche de devis (PDF)'}</button>
      {msg && <p className={msg.ok ? 'tech-ok' : 'error'} role="status">{msg.t}</p>}
      {le && !msg && <p className="muted small">Dernier enregistrement : {new Date(le).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</p>}
    </div>
  )
}
