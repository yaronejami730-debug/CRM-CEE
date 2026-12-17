import { PAGE, THEME_ROUGE, Writer, type Societe } from '../documents/pdfKit'
import type { Chiffrage, PrixEstime } from './chiffrage'
import { barreFourchette, C, cartes, couper, encadre, puce, section } from './pdfVisuel'
import { lireSaisie, nomType } from '../cadeaux/attestation'
import { derniereAttestation, type AvantageRow, type PieceRow, type ReglagesCadeaux } from '../cadeaux/types'

// Ébauche de devis maison (11/12/2026, demande du propriétaire) : « un PDF avec une ébauche de devis pour madame Une telle ».
// Chiffrage SUGGÉRÉ sur les pièces (jamais sur Sidexa), chaque ligne justifiée pour rester défendable devant un expert.
// On raisonne au plus bas (ce qu'un expert accepte sans discuter) mais on PROPOSE le haut (défendable si le dossier est documenté) :
// l'écart entre les deux se défend par la documentation. 11/12 : jamais de « marge », « bénéfice », « chiffre d'affaires » dans ce document. Le propriétaire choisit ensuite ce qu'il garde dans le vrai devis Réseau Glace.

export interface DevisEbaucheInput {
  numero: string | null; client: string; vehicule: string; plaque: string | null; vin: string | null
  prix: PrixEstime; ch: Chiffrage
  /** 16/12/2026 (propriétaire) : franchise offerte au client, en TTC. > 0 : ligne chiffrée « Remise commerciale (franchise offerte) »
   *  déduite du total (HT = TTC / 1,2, la TVA de l'ébauche). 0 ou absent : ébauche inchangée. */
  franchiseOfferteTTC?: number | null
  /** 16/12/2026 : mention NON chiffrée de l'avantage remis au client (réglage « Mentionner l'avantage sur le devis et la facture »,
   *  éteint par défaut, et attestation générée). null ou absent : rien n'est écrit. Voir texteMentionAvantage. */
  mentionAvantage?: string | null
}

const eur = (n: number | null | undefined) => (n == null ? '—' : `${n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`)
const r2 = (n: number) => Math.round(n * 100) / 100
const { M } = PAGE
const moins = (n: number) => `–${eur(n)}`

/** 16/12/2026 : remise « franchise offerte » : le TTC saisi et son HT (TVA 20 % de l'ébauche). null s'il n'y a rien à déduire. */
export function remiseFranchise(ttc: number | null | undefined): { ttc: number; ht: number } | null {
  if (ttc == null || !Number.isFinite(ttc) || ttc <= 0) return null
  const t = r2(ttc)
  return { ttc: t, ht: r2(t / 1.2) }
}

/** 16/12/2026 : « Avantage commercial remis au client : Chèque cadeau de 50,00 € TTC ». Seulement si le réglage est allumé ET qu'une
 *  attestation existe pour le dossier ; type et valeur pris dans la dernière version de l'attestation (ce qui a été attesté). */
export function texteMentionAvantage(o: {
  reglages: Pick<ReglagesCadeaux, 'mentionDevis'>
  avantage: Pick<AvantageRow, 'saisie'> | null
  pieces: Pick<PieceRow, 'kind' | 'version' | 'instantane'>[]
}): string | null {
  if (!o.reglages.mentionDevis || !o.avantage) return null
  const att = derniereAttestation(o.pieces)
  if (!att) return null
  const s = lireSaisie(att.instantane?.saisie ?? o.avantage.saisie)
  if (!s.type || s.valeur == null || s.valeur <= 0) return null
  // « Virement bancaire (exceptionnel) » : la parenthèse est une consigne interne, pas une mention pour le client
  const nom = nomType(s.type).replace(/\s*\(.*\)\s*$/, '')
  return `Avantage commercial remis au client : ${nom} de ${eur(s.valeur)} TTC`
}

/** 16/12/2026 : lit le réglage « cadeaux » puis l'avantage du dossier (administrateur). null si l'option est éteinte, s'il n'y a pas
 *  d'attestation, ou si la lecture échoue (l'ébauche se fait alors sans mention, jamais bloquée). Module des cadeaux chargé
 *  à la demande : il ne pèse ni sur l'ébauche ni sur ses tests. Utilisé par BlocDevis (affichage) et par l'ébauche (MargeDossier). */
export async function mentionAvantageDossier(dossierId: string): Promise<string | null> {
  try {
    const { chargerAvantage, lireReglagesCadeauxBase } = await import('../cadeaux/service')
    const reglages = await lireReglagesCadeauxBase()
    if (!reglages.mentionDevis) return null
    const { avantage, pieces } = await chargerAvantage(dossierId)
    return texteMentionAvantage({ reglages, avantage, pieces })
  } catch { return null }
}

export async function buildDevisEbauchePdf(x: DevisEbaucheInput, societe: Societe, le: Date): Promise<Uint8Array> {
  const w = await Writer.create(THEME_ROUGE)
  w.header(societe, 'Ébauche de devis', `Dossier ${x.numero ?? '—'} · ${le.toLocaleDateString('fr-FR')} · chiffrage suggéré, indicatif, sans engagement`)
  w.facts([['Client', x.client || '—'], ['Véhicule', x.vehicule || '—'], ['Immatriculation', x.plaque || '—'], ['VIN', x.vin || '—']])
  const { ch } = x
  if (!ch.lignes.length || ch.venteBasseHT == null || ch.venteHauteHT == null) {
    encadre(w, 'manque', 'Chiffrage impossible pour l’instant', ['Le prix d’achat du vitrage est inconnu. Déposez la facture fournisseur (VSF, Distri Pare-Brise) ou saisissez le prix d’achat dans l’onglet Marge.'])
    return w.bytes()
  }
  const haut = ch.venteHauteHT, bas = ch.venteBasseHT
  // 16/12/2026 : les cartes et la fourchette restent sur le prix des prestations (ce que l'expert juge) ; la remise est déduite du total
  const remise = remiseFranchise(x.franchiseOfferteTTC)
  cartes(w, [
    { titre: 'Proposé HT', valeur: eur(haut), sous: 'haut défendable', couleur: C.rouge, fond: C.rougeFond },
    { titre: 'Proposé TTC', valeur: eur(r2(haut * 1.2)), sous: remise ? `avant remise de ${eur(remise.ttc)}` : `dont TVA 20 % : ${eur(r2(haut * 0.2))}`, couleur: C.encre, fond: [0.95, 0.94, 0.93] },
    { titre: 'Plancher expert HT', valeur: eur(bas), sous: 'accepté sans discussion', couleur: C.ambre, fond: C.ambreFond },
    { titre: 'Écart défendable HT', valeur: eur(r2(haut - bas)), sous: 'à défendre par le dossier', couleur: C.vert, fond: C.vertFond },
  ])
  barreFourchette(w, bas, haut, ch.ecartSidexa ? [{ libelle: 'Sidexa', valeur: ch.ecartSidexa.sidexaHT, couleur: C.bleu }] : [], eur)

  section(w, 'Détail suggéré', 'Chaque ligne avec sa justification. La main-d’œuvre et le calibrage se comptent en temps, le reste à l’unité.')
  w.row([{ t: 'Désignation', w: 262, bold: true }, { t: 'Plancher HT', w: 115, right: true, bold: true }, { t: 'Proposé HT', w: 122, right: true, bold: true }], 8.5, true)
  for (const l of ch.lignes) {
    const just = couper(w, `Justification : ${l.justification}`, 7.5, 480)
    w.need(16 + just.length * 9.5)
    w.row([{ t: l.libelle.slice(0, 58), w: 262 }, { t: eur(l.basseHT), w: 115, right: true, color: C.ambre }, { t: eur(l.hauteHT), w: 122, right: true, bold: true }], 9.3)
    for (const j of just) w.text(j, { size: 7.5, x: M + 8, color: C.gris, lead: 9.5 })
    w.y -= 3
  }
  // 16/12/2026 (propriétaire) : franchise offerte = remise commerciale chiffrée, déduite du total (même HT dans les deux colonnes)
  if (remise) {
    w.need(16 + 9.5)
    w.row([{ t: 'Remise commerciale (franchise offerte)', w: 262, bold: true }, { t: moins(remise.ht), w: 115, right: true }, { t: moins(remise.ht), w: 122, right: true, bold: true }], 9.3)
    w.text(`Franchise offerte au client : ${moins(remise.ttc)} TTC, soit ${moins(remise.ht)} HT, déduite du total.`, { size: 7.5, x: M + 8, color: C.gris, lead: 9.5 })
    w.y -= 3
  }
  const basNet = remise ? r2(bas - remise.ht) : bas, hautNet = remise ? r2(haut - remise.ht) : haut
  w.y -= 5
  w.row([{ t: remise ? 'Total HT après remise' : 'Total HT', w: 262, bold: true }, { t: eur(basNet), w: 115, right: true, color: C.ambre }, { t: eur(hautNet), w: 122, right: true, bold: true, color: C.rouge }], 9.8, C.rougeFond)
  w.row([{ t: 'TVA 20 %', w: 262 }, { t: eur(r2(basNet * 0.2)), w: 115, right: true }, { t: eur(r2(hautNet * 0.2)), w: 122, right: true }], 9.3)
  w.row([{ t: 'Total TTC', w: 262, bold: true }, { t: eur(r2(basNet * 1.2)), w: 115, right: true }, { t: eur(r2(hautNet * 1.2)), w: 122, right: true, bold: true, color: C.rouge }], 9.8, C.rougeFond)
  // 16/12/2026 : mention de l'avantage remis, sans montant dans les colonnes (option des réglages « cadeaux », éteinte par défaut)
  const mention = x.mentionAvantage?.trim()
  if (mention) { w.y -= 4; w.para(mention, 8.8, 2) }

  section(w, 'Comment ce chiffrage a été fait')
  puce(w, 'info', ch.mode === 'forfait'
    ? 'Prix d’achat réel du vitrage (facture fournisseur) multiplié par un coefficient qui couvre la fourniture, la dépose et la repose ; ingrédients de collage et calibrage au forfait de notre grille ; accessoires au prix d’achat réel multiplié par le même coefficient.'
    : 'Prix d’achat réel du vitrage multiplié par le coefficient pièce ; main-d’œuvre au temps de pose multiplié par notre taux horaire ; ingrédients de collage et calibrage au forfait de notre grille.')
  puce(w, 'info', 'On pense au plus bas (le plancher qu’un expert accepte), on propose le plus haut défendable. Plus le dossier est documenté (photos avant / après, Eurocode, rapport de calibrage), plus le haut se défend.')
  if (ch.ecartSidexa) puce(w, 'info', ch.ecartSidexa.texte)
  for (const a of ch.alertes) puce(w, 'alerte', a, 9, 'À vérifier :')
  puce(w, 'idee', 'à vous de choisir les lignes et les montants du vrai devis. Document interne, sans valeur contractuelle ; le devis définitif est établi sur la plateforme du gestionnaire de sinistres.', 9, 'Suggestion, libre à vous :')
  return w.bytes()
}
