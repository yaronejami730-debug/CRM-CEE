// Factures des techniciens (10/12/2026, SQL 154). Demande du propriétaire : « je vais envoyer les factures des techniciens (payées ou non) ;
// pour chaque pose je veux savoir ce qu'on lui doit, si la facture est reçue, si elle est payée, avec un décompte par technicien au fil de l'eau ».
// Plus l'« appel à facturation » automatique : dès que la pose est terminée ET justifiée dans l'app (toutes les photos), le technicien est prévenu
// une seule fois (notification + e-mail, jamais de SMS) avec le montant attendu et les mentions à mettre sur la facture.
// Contrat de sous-traitance, art. 6 (mission terminée = toutes les étapes et photos validées dans l'app), art. 8 (colle facturée à part,
// 30 € HT maximum par pose) et art. 10 (délais : sans expert payée entre 15 et 30 jours après l'émission ; avec expert au plus tard 60 jours ;
// à partir du 1er mars 2027, sans expert : sous 14 jours).
// Logique pure (aucun accès réseau) : utilisée par la fonction « technicien » (Deno) et par l'écran du CRM (tests vitest dans src/edge).

/** Art. 10 : à partir de cette date d'émission, une facture sans expert est payée sous 14 jours */
export const DATE_REGLE_14J = '2027-03-01'
/** Art. 8 : la colle est facturée sur une ligne distincte, 30 € HT au plus par pose */
export const COLLE_MAX_HT = 30

const JOUR = /^\d{4}-\d{2}-\d{2}$/
const arrondi = (n: number) => Math.round(n * 100) / 100

/** Date « AAAA-MM-JJ » + n jours (calcul en UTC : pas de piège d'heure d'été) */
export function ajouterJours(jour: string, n: number): string {
  const t = Date.parse(`${jour}T00:00:00Z`)
  return new Date(t + n * 86400_000).toISOString().slice(0, 10)
}

/** « 100 € », « 100,50 € » */
export function euros(n: number | null | undefined): string {
  const v = arrondi(Number(n) || 0)
  return `${Number.isInteger(v) ? String(v) : v.toFixed(2).replace('.', ',')} €`
}

export type Regle = 'expert_60' | 'sans_expert_15_30' | 'sans_expert_14'
export interface Echeance {
  regle: Regle
  /** paiement pas avant (sans expert avant le 1er mars 2027 : 15 jours) */
  auPlusTot: string | null
  /** paiement au plus tard */
  auPlusTard: string
  texte: string
}

/** Échéance de paiement d'une facture d'après sa date d'émission (contrat, art. 10) */
export function echeancePaiement(dateEmission: string | null | undefined, avecExpert: boolean): Echeance | null {
  if (!dateEmission || !JOUR.test(dateEmission.slice(0, 10))) return null
  const j = dateEmission.slice(0, 10)
  if (avecExpert) return { regle: 'expert_60', auPlusTot: null, auPlusTard: ajouterJours(j, 60), texte: 'avec expert : au plus tard 60 jours après la facture' }
  if (j >= DATE_REGLE_14J) return { regle: 'sans_expert_14', auPlusTot: null, auPlusTard: ajouterJours(j, 14), texte: 'sans expert : sous 14 jours après la facture' }
  return { regle: 'sans_expert_15_30', auPlusTot: ajouterJours(j, 15), auPlusTard: ajouterJours(j, 30), texte: 'sans expert : entre 15 et 30 jours après la facture' }
}

/** Phrase du délai pour le technicien (e-mail d'appel à facturation), selon la date du jour (sa facture sera émise vers ce jour-là) */
export function delaiPhrase(avecExpert: boolean, aujourdhui: string): string {
  if (avecExpert) return 'Dossier avec expert : votre facture est payée au plus tard 60 jours après sa date d’émission (plus tôt dès que le dossier le permet).'
  if (aujourdhui >= DATE_REGLE_14J) return 'Votre facture est payée sous 14 jours après sa date d’émission.'
  return 'Votre facture est payée entre 15 et 30 jours après sa date d’émission.'
}

/** La pose est payable (art. 6) : terminée dans l'app, toutes les photos demandées reçues, ni annulée ni suspendue */
export function poseJustifiee(d: { tech_done_at?: string | null; tech_contact_id?: string | null; statut?: string | null; pose_suspendue_at?: string | null }, requises: readonly string[], faites: ReadonlySet<string>): boolean {
  if (!d.tech_done_at || !d.tech_contact_id || d.statut === 'Annulé' || d.pose_suspendue_at) return false
  return requises.every((p) => faites.has(p))
}

/** Référence à reporter sur la facture : plaque, sinon numéro de dossier (les deux si on les a) */
export function referencePose(o: { plaque?: string | null; numero?: string | null }): string {
  return [o.plaque?.trim(), o.numero?.trim()].filter(Boolean).join(' / ') || 'votre intervention'
}

/** 15/12/2026 (demande du propriétaire) : l'appel à facturation part tout seul ce nombre de jours après la pose (sinon : bouton) */
export const APPEL_AUTO_JOURS = 15

/** 15/12/2026 (demande du propriétaire) : la RÉFÉRENCE à porter sur la facture du technicien (et sur le virement) :
 *  « AB-123-CD · D-26-0012 · DUPONT Marie » (plaque d'abord, puis n° de dossier, puis NOM Prénom du client) */
export function referenceFacture(o: { plaque?: string | null; numero?: string | null; client?: string | null }): string {
  return [o.plaque?.trim().toUpperCase(), o.numero?.trim(), o.client?.trim()].filter(Boolean).join(' · ') || 'votre intervention'
}

/** 15/12/2026 (propriétaire) : référence du virement = n° de la facture du technicien (lu par l'IA ou saisi) + plaque · dossier · NOM Prénom */
export function referenceVirement(o: { facture?: string | null; plaque?: string | null; numero?: string | null; client?: string | null }): string {
  const f = o.facture?.replace(/\s+/g, ' ').trim()
  const r = referenceFacture(o)
  return f ? `${f} · ${r}` : r
}

/** Notification de l'appel à facturation : « Appel à facturation : AB-123-CD / D-26-0012 — montant attendu 100 € (+ colle) » */
export function texteAppel(o: { plaque?: string | null; numero?: string | null; montant?: number | null; client?: string | null }): { titre: string; corps: string } {
  const ref = referencePose(o)
  const montant = o.montant != null && Number.isFinite(Number(o.montant)) ? ` — montant attendu ${euros(o.montant)} (+ colle)` : ''
  return {
    titre: '💶 Appel à facturation',
    corps: `Appel à facturation : ${ref}${montant}. Référence à mettre sur la facture : ${referenceFacture(o)}. Colle sur une ligne à part (${COLLE_MAX_HT} € HT max). Déposez-la dans l’app.`,
  }
}

// ===== Décompte par technicien =====
export interface PoseDec {
  dossier_id: string
  contact_id: string | null
  montant_du: number
  colle?: number | null
  avec_expert?: boolean | null
  payable_at?: string | null
  appel_at?: string | null
  facture_id?: string | null
}
export interface FactureDec {
  id: string
  contact_id: string
  date_emission: string
  montant: number
  payee_le?: string | null
  paye_montant?: number | null
}
export type EtatPoseFact = 'en_attente_photos' | 'a_appeler' | 'appel_envoye' | 'facture_recue' | 'en_retard' | 'payee'
export const LIBELLE_ETAT: Record<EtatPoseFact, string> = {
  en_attente_photos: 'Photos ou étapes manquantes',
  a_appeler: 'Payable : appel à facturation à envoyer',
  appel_envoye: 'Facture attendue',
  facture_recue: 'Facture reçue, à payer',
  en_retard: 'En retard de paiement',
  payee: 'Payée',
}

/** Une facture concerne-t-elle un dossier avec expert ? (au moins une de ses poses) */
const expertDe = (f: FactureDec, poses: readonly PoseDec[]) => poses.some((p) => p.facture_id === f.id && !!p.avec_expert)

/** Échéance d'une facture : la règle « avec expert » s'applique dès qu'une de ses poses a un expert */
export function echeanceFacture(f: FactureDec, poses: readonly PoseDec[]): Echeance | null {
  return echeancePaiement(f.date_emission, expertDe(f, poses))
}

/** Où en est la pose (aujourd'hui = « AAAA-MM-JJ », heure de Paris) */
export function etatPose(p: PoseDec, f: FactureDec | undefined, poses: readonly PoseDec[], aujourdhui: string): EtatPoseFact {
  if (f) {
    if (f.payee_le) return 'payee'
    const e = echeanceFacture(f, poses)
    return e && e.auPlusTard < aujourdhui ? 'en_retard' : 'facture_recue'
  }
  if (p.appel_at) return 'appel_envoye'
  return p.payable_at ? 'a_appeler' : 'en_attente_photos'
}

export interface LigneDecompte {
  contact_id: string
  poses: number
  /** total dû selon le contrat (poses + colle déclarée) */
  du: number
  /** dû sur les poses dont la facture n'est pas encore arrivée */
  nonFacture: number
  /** total des factures reçues */
  facture: number
  /** total payé */
  paye: number
  /** reste à payer sur les factures reçues */
  reste: number
  /** montant des factures dont l'échéance est dépassée */
  enRetard: number
  /** prochaine échéance (« AAAA-MM-JJ ») parmi les factures non payées */
  prochaineEcheance: string | null
}

/** Décompte au fil de l'eau, technicien par technicien (dû, facturé, payé, reste à payer, retard, prochaine échéance) */
export function decompte(poses: readonly PoseDec[], factures: readonly FactureDec[], aujourdhui: string): LigneDecompte[] {
  const lignes = new Map<string, LigneDecompte>()
  const ligne = (c: string) => {
    let l = lignes.get(c)
    if (!l) { l = { contact_id: c, poses: 0, du: 0, nonFacture: 0, facture: 0, paye: 0, reste: 0, enRetard: 0, prochaineEcheance: null }; lignes.set(c, l) }
    return l
  }
  const ids = new Set(factures.map((f) => f.id))
  for (const p of poses) {
    if (!p.contact_id) continue
    const l = ligne(p.contact_id), du = (Number(p.montant_du) || 0) + (Number(p.colle) || 0)
    l.poses++; l.du += du
    if (!p.facture_id || !ids.has(p.facture_id)) l.nonFacture += du
  }
  for (const f of factures) {
    const l = ligne(f.contact_id), m = Number(f.montant) || 0
    l.facture += m
    if (f.payee_le) { l.paye += Number(f.paye_montant ?? m) || 0; continue }
    const e = echeanceFacture(f, poses)
    if (!e) continue
    if (e.auPlusTard < aujourdhui) l.enRetard += m
    if (!l.prochaineEcheance || e.auPlusTard < l.prochaineEcheance) l.prochaineEcheance = e.auPlusTard
  }
  return [...lignes.values()].map((l) => {
    const r = { ...l, du: arrondi(l.du), nonFacture: arrondi(l.nonFacture), facture: arrondi(l.facture), paye: arrondi(l.paye), enRetard: arrondi(l.enRetard) }
    return { ...r, reste: arrondi(Math.max(0, r.facture - r.paye)) }
  })
}

/** Totaux de tous les techniciens */
export function totalDecompte(l: readonly LigneDecompte[]): Omit<LigneDecompte, 'contact_id' | 'prochaineEcheance'> & { prochaineEcheance: string | null } {
  const t = { poses: 0, du: 0, nonFacture: 0, facture: 0, paye: 0, reste: 0, enRetard: 0, prochaineEcheance: null as string | null }
  for (const x of l) {
    t.poses += x.poses; t.du += x.du; t.nonFacture += x.nonFacture; t.facture += x.facture; t.paye += x.paye; t.reste += x.reste; t.enRetard += x.enRetard
    if (x.prochaineEcheance && (!t.prochaineEcheance || x.prochaineEcheance < t.prochaineEcheance)) t.prochaineEcheance = x.prochaineEcheance
  }
  return { ...t, du: arrondi(t.du), nonFacture: arrondi(t.nonFacture), facture: arrondi(t.facture), paye: arrondi(t.paye), reste: arrondi(t.reste), enRetard: arrondi(t.enRetard) }
}
