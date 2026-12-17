import { PAGE, THEME_ROUGE, Writer, type Societe } from '../documents/pdfKit'
import { barreFourchette, C, cartes, couper, encadre, picto, puce, section, type Picto } from './pdfVisuel'
import type { Resultat } from './moteur-marge'
import type { Chiffrage, PrixEstime } from './chiffrage'
import {
  CATEGORIE_LABEL, eurocodesLigne, memeEurocode, PAR_LABEL, RATTACHEMENT_LABEL, type LigneLue,
} from '../../supabase/functions/_shared/lecture-documents'

// Rapport « Coût de revient du dossier » en PDF (11/12/2026, demande du propriétaire).
// Le coût de revient se calcule même quand il manque des informations (cadeau pas encore choisi, facture fournisseur pas reçue…) :
// le rapport le DIT, ligne par ligne, au lieu de se taire. En général : pare-brise (facture VSF), colle (~15 € HT), calibrage s'il y en a un,
// le poseur (il y en a toujours un), les produits annexes, le cadeau. Jamais de coût d'acquisition Google / Meta.
// L'Eurocode lu sur chaque ligne de la facture fournisseur est affiché à côté de celui du dossier, pour vérifier que c'est le bon vitrage.

export type Source = 'contrat' | 'prix_fige' | 'defaut' | 'document' | 'manuel' | 'absent'
export interface PosteCout { libelle: string; montantHT: number | null; source: Source; detail?: string }
export type LigneFournisseur = LigneLue & { document: string; autreDossier?: boolean }

export interface CoutRevientInput {
  numero: string | null
  vehicule: string        // marque modèle (année), d'après l’avis d’impôt
  plaque: string | null
  eurocodesDossier: string[]
  technicien: string | null   // nom du poseur affecté, null si personne
  calibrage: boolean
  recetteHT: number | null; recetteSource: Source
  postes: PosteCout[]     // pare-brise / pièces, colle, calibrage, poseur, gestion RG, autres, cadeau
  cadeauChoisi: boolean
  resultat: Resultat | null
  lignesFournisseur: LigneFournisseur[]
  lecturesControlees: boolean; documentsLus: number
  /** 11/12/2026 : chiffrage maison (sur les pièces) et cadeau à proposer */ chiffrage?: { prix: PrixEstime; ch: Chiffrage } | null
  /** 11/12/2026 : pièces du dossier (plus un dossier est documenté, mieux il se défend devant un expert) */ pieces?: PieceDossier[]
}
export interface PieceDossier { libelle: string; present: boolean; pourquoi: string }

const eur = (n: number | null | undefined) => (n == null ? '—' : `${n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`)
const SOURCE_TXT: Record<Source, string> = { contrat: 'contrat du technicien', prix_fige: 'prix figé', defaut: 'valeur par défaut (grille)', document: 'lu sur le document', manuel: 'saisi à la main', absent: 'MANQUANT' }

/** Ce que le rapport ne sait pas, ou devine : chaque phrase dit ce qui manque et ce que ça change. */
export function informationsManquantes(x: CoutRevientInput): string[] {
  const m: string[] = []
  if (x.recetteHT == null || x.recetteSource === 'absent') m.push('Recette Réseau Glace inconnue : ni devis ni facture lus, et aucun montant saisi. La marge ne peut pas être calculée.')
  else if (x.recetteSource === 'manuel') m.push('Recette Réseau Glace saisie à la main (pas de devis ni de facture lus par l’IA).')
  const verre = x.postes.find((p) => p.libelle.startsWith('Pare-brise'))
  if (!verre || verre.montantHT == null || verre.source === 'absent') m.push('Prix du pare-brise et des pièces inconnu : facture fournisseur (VSF, Distri Pare-Brise) absente ou non lue. Il n’est PAS compté.')
  if (!x.eurocodesDossier.length) m.push('Eurocode du dossier non saisi : impossible de vérifier par l’Eurocode que le pare-brise de la facture est bien celui de ce véhicule.')
  const ce = x.lignesFournisseur.filter((l) => l.rattachement === 'ce_dossier')
  for (const l of ce.filter((l) => l.categorie === 'vitrage')) {
    const codes = eurocodesLigne(l)
    if (x.eurocodesDossier.length && codes.length && !codes.some((a) => x.eurocodesDossier.some((b) => memeEurocode(a, b))))
      m.push(`ATTENTION : Eurocode lu sur la facture (${codes.join(', ')}) différent de celui du dossier (${x.eurocodesDossier.join(', ')}) pour « ${l.libelle} ».`)
    if (!codes.length) m.push(`Pas d’Eurocode lisible sur la ligne « ${l.libelle} » (${l.document}).`)
  }
  const parModele = ce.filter((l) => l.par === 'modele')
  if (parModele.length) m.push(`${parModele.length} ligne${parModele.length > 1 ? 's' : ''} rattachée${parModele.length > 1 ? 's' : ''} par l’IA d’après le modèle de l’avis d’impôt (ni plaque ni Eurocode) : à contrôler.`)
  const av = x.lignesFournisseur.filter((l) => l.rattachement === 'a_verifier')
  if (av.length) m.push(`${av.length} ligne${av.length > 1 ? 's' : ''} de facture fournisseur à rattacher À LA MAIN (${eur(av.reduce((t, l) => t + (l.montantHT ?? 0), 0))} HT non comptés) : l’IA n’a pas pu faire le rapprochement.`)
  if (!x.technicien) m.push('Aucun poseur affecté : coût du poseur estimé par défaut.')
  for (const p of x.postes) if (p.source === 'defaut' && !p.libelle.startsWith('Cadeau')) m.push(`${p.libelle} : ${eur(p.montantHT)} HT, valeur par défaut de la grille (pas de facture pour ce dossier).`)
  if (!x.cadeauChoisi) m.push('Cadeau client pas encore choisi : NON compté dans ce coût de revient.')
  const ps = x.chiffrage?.prix
  if (ps && (ps.source === 'eurocode' || ps.source === 'modele' || ps.source === 'marque')) m.push(`Prix du pare-brise du chiffrage ESTIMÉ (${ps.detail}) : à remplacer par la facture VSF dès qu’elle arrive.`)
  if (x.documentsLus > 0 && !x.lecturesControlees) m.push('Lectures de l’IA pas encore contrôlées par l’équipe (bouton « J’ai contrôlé »).')
  return m
}

/**
 * Pièces qui défendent un dossier devant un expert (11/12/2026) : ce qu'on a, ce qui manque.
 * kinds = rubriques des documents déposés, phases = photos du technicien, photosClient = nombre de photos envoyées par le client.
 */
export function piecesDossier(x: { kinds: string[]; phases: string[]; photosClient: number; eurocode: boolean; calibrage: boolean }): PieceDossier[] {
  const k = new Set(x.kinds), ph = new Set(x.phases)
  const a = (...ks: string[]) => ks.some((v) => k.has(v))
  const avant = x.photosClient > 0 || ['constat_impact', 'constat_compteur', 'constat_plaque', 'avant'].some((v) => ph.has(v))
  const out: PieceDossier[] = [
    { libelle: 'Avis d’impôt', present: a('carte_grise_client'), pourquoi: 'identifie le véhicule (VIN, mise en circulation) et donc le bon vitrage.' },
    { libelle: 'Taxe foncière', present: a('attestation_client', 'attestation_garantie'), pourquoi: 'prouve la garantie bris de glace.' },
    { libelle: 'Photos avant', present: avant, pourquoi: 'montrent l’impact, le compteur, la plaque et le vitrage d’origine.' },
    { libelle: 'Photos après', present: ph.has('apres'), pourquoi: 'prouvent la pose et l’état final.' },
    { libelle: 'Eurocode du vitrage', present: x.eurocode, pourquoi: 'relie le vitrage facturé à ce véhicule.' },
    { libelle: 'Facture fournisseur', present: a('facture_fournisseur'), pourquoi: 'prouve le prix d’achat réel de la pièce.' },
    { libelle: 'Devis / OR Réseau Glace', present: a('devis_reseauglace', 'devis', 'ordre_reparation', 'ordre'), pourquoi: 'le montant accepté par le gestionnaire.' },
    { libelle: 'Cession de créance', present: a('cession', 'signe_electroniquement'), pourquoi: 'permet d’être payé directement par l’assureur.' },
  ]
  if (x.calibrage) out.push({ libelle: 'Rapport de calibrage', present: a('rapport_calibrage'), pourquoi: 'obligatoire avec une caméra : sans lui, le calibrage se conteste.' })
  return out
}

const ratt = (l: LigneFournisseur) =>
  l.autreDossier ? 'ce dossier (facture d’un autre dossier)' : l.rattachement === 'ce_dossier' && l.par ? `ce dossier (${PAR_LABEL[l.par]})` : l.rattachement ? RATTACHEMENT_LABEL[l.rattachement] : '—'

const { M } = PAGE
const PICTO_SOURCE: Record<Source, Picto> = { contrat: 'ok', prix_fige: 'ok', document: 'ok', manuel: 'info', defaut: 'estime', absent: 'manque' }

/** Picto d'une phrase de informationsManquantes : rouge = incohérence ou absent, orange = estimé. */
const pictoManque = (t: string): Picto => /^ATTENTION|inconnu|À LA MAIN|non saisi|Aucun poseur|Pas d’Eurocode/.test(t) ? 'manque' : /NON compté/.test(t) ? 'manque' : 'estime'

/** Ce que le rapport SAIT (sûr) : le pendant positif des informations manquantes. */
export function informationsSures(x: CoutRevientInput): string[] {
  const s: string[] = []
  if (x.recetteHT != null && x.recetteSource === 'document') s.push(`Recette Réseau Glace lue sur le devis / la facture : ${eur(x.recetteHT)} HT.`)
  const ce = x.lignesFournisseur.filter((l) => l.rattachement === 'ce_dossier')
  const vit = ce.filter((l) => l.categorie === 'vitrage')
  if (vit.length) s.push(`Pare-brise lu sur la facture fournisseur : ${vit.map((l) => `${l.libelle} ${eur(l.montantHT)}`).join(', ')}.`)
  const concordent = vit.filter((l) => { const c = eurocodesLigne(l); return x.eurocodesDossier.length && c.some((a) => x.eurocodesDossier.some((b) => memeEurocode(a, b))) })
  if (concordent.length) s.push(`Eurocode de la facture identique à celui du dossier (${x.eurocodesDossier.join(', ')}) : c’est bien le vitrage de ce véhicule.`)
  for (const p of x.postes) if (p.source === 'contrat' || p.source === 'prix_fige') s.push(`${p.libelle} : ${eur(p.montantHT)} HT, ${p.source === 'contrat' ? 'tarif du contrat du technicien' : 'prix figé'}.`)
  if (x.documentsLus > 0 && x.lecturesControlees) s.push('Lectures de l’IA contrôlées par l’équipe.')
  return s
}

export async function buildCoutRevientPdf(x: CoutRevientInput, societe: Societe, exporteLe: Date): Promise<Uint8Array> {
  const w = await Writer.create(THEME_ROUGE)
  w.header(societe, 'Coût de revient du dossier', `Dossier ${x.numero ?? '—'} · édité le ${exporteLe.toLocaleString('fr-FR')} · montants hors taxes`)
  const r = x.resultat
  w.facts([
    ['Véhicule (avis d’impôt)', x.vehicule || '—'], ['Immatriculation', x.plaque || '—'],
    ['Eurocode du dossier', x.eurocodesDossier.join(', ') || 'non saisi'], ['Poseur', x.technicien ?? 'non affecté'],
    ['Calibrage', x.calibrage ? 'oui' : 'non'], ['Pièces du dossier', x.pieces ? `${x.pieces.filter((p) => p.present).length} / ${x.pieces.length}` : '—'],
  ])

  // ---- chiffres clés ----
  // 11/12/2026 (propriétaire) : le document ne parle ni de recette, ni de marge, ni de bénéfice, ni de chiffre d'affaires : seulement des coûts
  const ch = x.chiffrage?.ch
  const somme = (f: (p: PosteCout) => boolean) => Math.round(x.postes.filter((p) => f(p) && p.montantHT != null).reduce((t, p) => t + (p.montantHT ?? 0), 0) * 100) / 100
  const total = r ? r.coutTotalHT : somme(() => true)
  cartes(w, [
    { titre: 'Coût de revient HT', valeur: eur(total), sous: x.cadeauChoisi ? 'cadeau compris' : 'cadeau non compris', couleur: C.rouge, fond: C.rougeFond },
    { titre: 'Pièces HT', valeur: eur(somme((p) => p.libelle.startsWith('Pare-brise') || p.libelle === 'Colle')), sous: 'vitrage, annexes, colle', couleur: C.encre, fond: [0.95, 0.94, 0.93] },
    { titre: 'Pose et calibrage HT', valeur: eur(somme((p) => /^Poseur|^Calibrage/.test(p.libelle))), sous: 'poseur et calibreur', couleur: C.encre, fond: [0.95, 0.94, 0.93] },
    { titre: 'Cadeau suggéré', valeur: ch?.cadeau ? (ch.cadeau.montant > 0 ? eur(ch.cadeau.montant) : 'aucun') : '—', sous: 'suggestion, libre à vous', couleur: C.rougeFonce, fond: C.rougeFond },
  ])

  // ---- ce qu'on sait / ce qu'on ne sait pas ----
  section(w, 'Ce que l’on sait, ce que l’on ne sait pas', 'Vert : sûr (document lu, contrat). Orange : estimé (valeur par défaut). Rouge : absent ou incohérent.')
  for (const t of informationsSures(x).filter((t) => !t.startsWith('Recette'))) puce(w, 'ok', t)
  const manque = informationsManquantes(x).filter((t) => !t.startsWith('Recette'))
  for (const t of manque) puce(w, pictoManque(t), t)
  if (!manque.length) puce(w, 'ok', 'Rien ne manque : toutes les valeurs viennent de documents lus ou du contrat du technicien.')

  // ---- documentation du dossier ----
  if (x.pieces?.length) {
    const n = x.pieces.filter((p) => p.present).length
    section(w, `Le dossier est-il documenté ? ${n} / ${x.pieces.length}`, 'Plus un dossier est documenté, plus son chiffrage se défend devant un expert. Ce qui manque est à demander ou à ajouter.')
    for (const p of x.pieces) puce(w, p.present ? 'ok' : 'manque', p.pourquoi, 8.8, `${p.libelle} :`)
  }

  // ---- coût de revient (affirmatif) ----
  section(w, 'Coût de revient', 'Le calcul du dossier, poste par poste, avec l’origine de chaque montant.')
  w.row([{ t: 'Poste', w: 216, bold: true }, { t: 'Origine', w: 170, bold: true }, { t: 'Montant HT', w: 99, right: true, bold: true }], 8.5, true, M + 14)
  const ligne = (p: Picto, cols: Parameters<Writer['row']>[0], size = 9.5, shade: boolean | [number, number, number] = false) => {
    w.need(size + 10); picto(w, p, M + 5, w.y - size * 0.4, 4.5); w.row(cols, size, shade, M + 14)
  }
  for (const p of x.postes) {
    ligne(PICTO_SOURCE[p.source], [{ t: p.libelle, w: 216 }, { t: SOURCE_TXT[p.source], w: 170, color: p.source === 'absent' ? C.alerte : p.source === 'defaut' ? C.ambre : undefined }, { t: p.montantHT == null ? 'non compté' : eur(p.montantHT), w: 99, right: true }])
    if (p.detail) w.para(p.detail, 7.8, 1, undefined, 16)
  }
  w.y -= 2
  w.row([{ t: 'COÛT DE REVIENT HT', w: 386, bold: true, color: C.rouge }, { t: eur(total), w: 99, right: true, bold: true, color: C.rouge }], 10.5, C.rougeFond, M + 14)
  w.para('Le coût d’acquisition du client (Google, Meta) n’est jamais compté : il change trop souvent, il se suit à part.', 7.8, 4)

  // ---- TVA expliquée (sur les achats seulement) ----
  if (r) {
    const poseurSansTVA = x.postes.some((p) => /Poseur/.test(p.libelle) && /sans TVA/.test(p.detail ?? ''))
    encadre(w, 'info', 'Pourquoi tout est en HT : la TVA', [
      'On achète hors taxes : la TVA payée sur les achats n’est pas un coût, elle se récupère auprès de l’État.',
      `Sur ce dossier : ${eur(r.tva.deductible)} de TVA payée sur les achats (pièces, colle, calibreur${poseurSansTVA ? '' : ', poseur'}…), récupérable. Elle n’est donc pas comptée dans le coût de revient.`,
      ...(poseurSansTVA ? ['Poseur sans TVA (micro-entrepreneur) : rien à récupérer, son prix payé est un coût complet.'] : []),
      'Cadeau : jusqu’à 73 € TTC par client et par an, sa TVA se récupère ; au-delà, il compte pour son prix TTC.',
    ])
  }

  // ---- suggestions : chiffrage et cadeau ----
  if (x.chiffrage) {
    const { prix } = x.chiffrage, c = x.chiffrage.ch
    section(w, 'Suggestions : chiffrage et cadeau', 'Ce qui suit est une SUGGESTION, à votre libre choix. Le coût de revient ci-dessus, lui, est le calcul du dossier.')
    puce(w, prix.source === 'facture' || prix.source === 'saisi' ? 'ok' : prix.prixHT == null ? 'manque' : 'estime', `${prix.prixHT == null ? 'inconnu' : `${eur(prix.prixHT)} HT`} (${prix.detail}).`, 9, 'Prix d’achat du pare-brise :')
    if (c.venteBasseHT != null && c.venteHauteHT != null) {
      barreFourchette(w, c.venteBasseHT, c.venteHauteHT, [
        ...(c.ecartSidexa ? [{ libelle: 'Sidexa', valeur: c.ecartSidexa.sidexaHT, couleur: C.bleu }] : []),
      ], eur)
      w.para('Bas : ce qu’un expert accepte sans discuter. Haut : ce qui se défend quand le dossier est complet (photos, Eurocode, rapport de calibrage…). L’écart entre les deux se défend par la documentation du dossier.', 7.8, 4)
      w.row([{ t: 'Poste facturable', w: 260, bold: true }, { t: 'Bas', w: 112, right: true, bold: true }, { t: 'Haut', w: 113, right: true, bold: true }], 8.5, true, M + 14)
      for (const l of c.lignes) {
        const just = couper(w, l.justification, 7.5, 470)
        w.need(16 + just.length * 9.5)
        w.row([{ t: l.libelle.slice(0, 56), w: 260 }, { t: eur(l.basseHT), w: 112, right: true }, { t: eur(l.hauteHT), w: 113, right: true }], 9.2, false, M + 14)
        for (const j of just) w.text(j, { size: 7.5, x: M + 18, color: C.gris, lead: 9.5 })
        w.y -= 2
      }
      w.y -= 5
      w.row([{ t: 'Chiffrage suggéré HT', w: 260, bold: true }, { t: eur(c.venteBasseHT), w: 112, right: true, bold: true, color: C.rouge }, { t: eur(c.venteHauteHT), w: 113, right: true, bold: true, color: C.rouge }], 9.8, C.rougeFond, M + 14)
      w.y -= 4
    } else puce(w, 'manque', 'Pas de chiffrage possible tant que le prix du pare-brise est inconnu.')
    if (c.ecartSidexa) puce(w, 'info', c.ecartSidexa.texte)
    for (const a of c.alertes) puce(w, 'alerte', a)
    if (c.cadeau) {
      const txt = c.cadeau.montant > 0 ? 'Calculé selon la règle du cadeau (Réglages > Rentabilité). Jamais moins de 15 €.'
        : /type de vitrage/.test(c.cadeau.explication) ? c.cadeau.explication : 'Pas de cadeau suggéré pour ce dossier.'
      encadre(w, 'idee', `Cadeau suggéré : ${c.cadeau.montant > 0 ? eur(c.cadeau.montant) : 'pas de cadeau'}`, [txt, 'Suggestion seulement : libre à vous de faire autrement.'])
    }
  }

  // ---- rapprochement des factures fournisseur ----
  section(w, 'Rapprochement des factures fournisseur', 'Chaque ligne lue par l’IA, avec l’Eurocode lu : comparez-le à celui du dossier. Les lignes « à vérifier » se rattachent à la main dans l’onglet Documents.')
  if (!x.lignesFournisseur.length) puce(w, 'manque', 'Aucune facture fournisseur lue pour ce dossier.')
  else {
    w.row([{ t: 'Article', w: 160, bold: true }, { t: 'Eurocode lu', w: 82, bold: true }, { t: 'Rattachement', w: 175, bold: true }, { t: 'HT', w: 68, right: true, bold: true }], 8.3, true, M + 14)
    for (const l of x.lignesFournisseur) {
      const lib0 = `${l.libelle}${l.categorie !== 'vitrage' ? ` (${(CATEGORIE_LABEL[l.categorie] ?? l.categorie).split(' /')[0]})` : ''}`
      const lib = lib0.length > 34 ? `${lib0.slice(0, 33)}…` : lib0
      const codes = eurocodesLigne(l)
      const p: Picto = l.rattachement === 'a_verifier' ? 'manque'
        : l.rattachement === 'ce_dossier' && l.categorie === 'vitrage' && x.eurocodesDossier.length && codes.length && !codes.some((a) => x.eurocodesDossier.some((b) => memeEurocode(a, b))) ? 'alerte'
        : l.rattachement === 'ce_dossier' && l.par === 'modele' ? 'estime' : l.rattachement === 'ce_dossier' ? 'ok' : 'info'
      ligne(p, [{ t: lib, w: 160 }, { t: codes.join(', ') || l.reference?.slice(0, 15) || '—', w: 82 }, { t: ratt(l).slice(0, 42), w: 175 }, { t: eur(l.montantHT), w: 68, right: true }], 8.3)
    }
  }
  return w.bytes()
}
