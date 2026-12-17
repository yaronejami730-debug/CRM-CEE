/** 16/12/2026 (demande du propriétaire, CRM seulement) : PDF « Attestation de remise d'un avantage commercial ».
 *  - UNE seule page A4, quoi qu'il arrive : chaque champ libre est borné (retour à la ligne limité, puis coupe avec « … »),
 *    et rien n'est écrit par les méthodes du Writer qui ajoutent une page (need) une fois l'en-tête passé.
 *  - Direction artistique du PDF « Coût de revient » : THEME_ROUGE, logo-couleur.png (même chargement que Writer.create), Helvetica.
 *  - Contenu dans l'ordre du cahier : logo, titre, ligne société, bloc Dossier, texte d'attestation, trois cases (une seule cochée),
 *    « Fait à Paris, le … », zone signataire de la société et zone « Bon pour réception – le client ».
 *  - Jamais d'IBAN complet : seuls les 4 derniers caractères (saisie.ibanFin) sont imprimés, et tout IBAN valide glissé dans un
 *    champ libre est masqué. Aucune phrase non vérifiable (pas de « sans incidence sur le prix… »). */
import { rgb, type PDFFont, type PDFImage } from 'pdf-lib'
import { PAGE, THEME_ROUGE, Writer, clean } from '../documents/pdfKit'
import { C, section } from '../marge/pdfVisuel'
import { libelleVirement, type TypeAvantage } from './attestation'
import { ibanCompact, ibanValide } from './iban'
import { montantEnLettres } from './montantEnLettres'
import type { Instantane } from './types'

const { M, W } = PAGE
const LARG = W - 2 * M
const TITRE = 'Attestation de remise d’un avantage commercial'
const SOCIETE_NOM = 'EXPRESS PARE BRISE'
const BORD: [number, number, number] = [0.72, 0.69, 0.67]
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']

// ---- textes ----

/** Masque tout IBAN valide écrit dans un texte libre (il ne reste que « …1234 »). Filet de sécurité : la saisie n'en contient pas. */
export function masquerIban(s: string): string {
  return s.replace(/[A-Za-z]{2}\d{2}(?:[ ]?[A-Za-z0-9]){11,34}/g, (m) => {
    // le motif peut avaler un mot qui suit : on cherche le plus long début qui soit un IBAN valide
    for (let n = m.length; n >= 15; n--) {
      const t = m.slice(0, n), c = ibanCompact(t)
      if (!t.endsWith(' ') && ibanValide(c)) return `…${c.slice(-4)}${m.slice(n)}`
    }
    return m
  })
}

/** Texte prêt à dessiner : contrôles et tabulations retirés (WinAnsi ne les encode pas), espaces resserrés, IBAN masqué, clean() */
export function net(s: string | null | undefined): string {
  // eslint-disable-next-line no-control-regex
  return clean(masquerIban(String(s ?? '').replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ').replace(/\s+/g, ' ').trim()))
}

/** Montant au format français : « 30,00 € » ; « — » si absent */
export const eur = (n: number | null | undefined) =>
  n == null || !Number.isFinite(n) ? '—' : clean(`${n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`)

/** AAAA-MM-JJ qui existe vraiment (le 31/02 est refusé) */
function jourValide(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T12:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/** « 2026-12-16 » → « 16/12/2026 » ; un horodatage ISO est lu à l'heure de Paris ; un autre texte est gardé tel quel ; vide → « — » */
export function dateCourte(s: string | null | undefined): string {
  const t = (s ?? '').trim()
  if (!t) return '—'
  if (jourValide(t)) return `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)}`
  if (/^\d{4}-\d{2}-\d{2}T/.test(t) && !Number.isNaN(Date.parse(t))) return new Date(t).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' })
  return net(t) || '—'
}

/** « 2026-12-16 » → « 16 décembre 2026 » (« 1er » pour le premier du mois) ; '' si la date est illisible */
export function dateEnLettres(s: string | null | undefined): string {
  const t = (s ?? '').trim()
  if (!jourValide(t)) return ''
  const j = Number(t.slice(8, 10)), m = Number(t.slice(5, 7))
  return `${j === 1 ? '1er' : j} ${MOIS[m - 1]} ${t.slice(0, 4)}`
}

/** Jour AAAA-MM-JJ à Paris d'un horodatage ISO ('' si illisible) */
function jourParis(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d)
  const v = (k: string) => p.find((x) => x.type === k)?.value ?? ''
  return `${v('year')}-${v('month')}-${v('day')}`
}

// ---- mesure : retour à la ligne borné ----

/** Coupe un texte trop large : il finit par « … » et tient dans `largeur` */
export function borner(f: PDFFont, s: string, size: number, largeur: number): string {
  if (f.widthOfTextAtSize(s, size) <= largeur) return s
  let t = s
  while (t.length > 0 && f.widthOfTextAtSize(`${t.trimEnd()}…`, size) > largeur) t = t.slice(0, -1)
  return `${t.trimEnd()}…`
}

/** Lignes d'au plus `largeur` (un mot trop long est coupé), au plus `max` lignes : la dernière finit alors par « … » */
export function lignes(f: PDFFont, s: string, size: number, largeur: number, max: number): string[] {
  const out: string[] = []
  let cur = ''
  for (const mot0 of s.split(' ').filter(Boolean)) {
    let mot = mot0
    // mot plus large que la ligne (adresse ou désignation sans espaces) : coupé en morceaux
    while (f.widthOfTextAtSize(mot, size) > largeur) {
      if (cur) { out.push(cur); cur = '' }
      let n = mot.length
      while (n > 1 && f.widthOfTextAtSize(mot.slice(0, n), size) > largeur) n--
      out.push(mot.slice(0, n)); mot = mot.slice(n)
    }
    if (!mot) continue
    const t = cur ? `${cur} ${mot}` : mot
    if (f.widthOfTextAtSize(t, size) > largeur && cur) { out.push(cur); cur = mot } else cur = t
  }
  if (cur) out.push(cur)
  if (out.length <= max) return out
  const garde = out.slice(0, max)
  garde[max - 1] = borner(f, `${garde[max - 1]} ${out[max]}`, size, largeur)
  return garde
}

// ---- dessin ----

/** Écrit des lignes à partir de w.y (sans jamais ajouter de page) */
function ecrire(w: Writer, ls: string[], o: { size: number; lead: number; x?: number; gras?: boolean; couleur?: [number, number, number] }) {
  for (const l of ls) {
    w.page.drawText(l, { x: o.x ?? M, y: w.y - o.size, size: o.size, font: o.gras ? w.bold : w.font, color: rgb(...(o.couleur ?? w.theme.ink)) })
    w.y -= o.lead
  }
}

/** Taille de titre la plus grande (≤ max) qui tient sur la largeur ; sinon deux lignes au plus */
function titre(w: Writer, t: string, max = 18, min = 12) {
  const s = net(t).toUpperCase()
  let size = max
  while (size > min && w.bold.widthOfTextAtSize(s, size) > LARG) size -= 0.5
  ecrire(w, lignes(w.bold, s, size, LARG, 2), { size, lead: size + 5, gras: true, couleur: w.theme.accent })
}

/** En-tête de la DA rouge : logo (ou nom en texte hors ligne / en test), barre d'accent, titre. Sert aussi au pack comptable. */
export function enTete(w: Writer, titreDoc: string) {
  const top = w.y, lh = 40
  if (w.logo) {
    let h = lh, lw = (w.logo.width / w.logo.height) * h
    if (lw > 260) { lw = 260; h = (w.logo.height / w.logo.width) * lw }
    w.page.drawImage(w.logo, { x: M, y: top - h, width: lw, height: h })
  } else w.page.drawText('EXPRESS PARE-BRISE', { x: M, y: top - 24, size: 16, font: w.bold, color: rgb(...w.theme.accent) })
  w.y = top - lh - 10
  w.page.drawRectangle({ x: M, y: w.y, width: LARG, height: 2.5, color: rgb(...w.theme.accent) })
  w.y -= 18
  titre(w, titreDoc)
}

/** Format de l'image d'après ses premiers octets */
function formatImage(o: Uint8Array): 'png' | 'jpeg' | null {
  if (o.length > 8 && o[0] === 0x89 && o[1] === 0x50 && o[2] === 0x4e && o[3] === 0x47) return 'png'
  if (o.length > 3 && o[0] === 0xff && o[1] === 0xd8 && o[2] === 0xff) return 'jpeg'
  return null
}
async function integrer(w: Writer, o: Uint8Array | null | undefined): Promise<PDFImage | null> {
  if (!o || !o.length) return null
  try {
    const f = formatImage(o)
    return f === 'png' ? await w.doc.embedPng(o) : f === 'jpeg' ? await w.doc.embedJpg(o) : null
  } catch { return null }
}

/** Cadre de signature : image ajustée et centrée, sinon cadre vide (avec un libellé gris facultatif) */
function cadre(w: Writer, x: number, top: number, bw: number, bh: number, img: PDFImage | null, vide?: string) {
  w.page.drawRectangle({ x, y: top - bh, width: bw, height: bh, borderColor: rgb(...BORD), borderWidth: 0.8 })
  if (img) {
    const sc = Math.min((bw - 12) / img.width, (bh - 12) / img.height)
    const iw = img.width * sc, ih = img.height * sc
    w.page.drawImage(img, { x: x + (bw - iw) / 2, y: top - bh + (bh - ih) / 2, width: iw, height: ih })
  } else if (vide) w.page.drawText(net(vide), { x: x + 7, y: top - 14, size: 7.5, font: w.font, color: rgb(...w.theme.grey) })
}

/** Case à cocher dessinée (la police standard n'a pas de ☐ / ☑) : coche en deux traits, comme le picto « ok » */
function caseACocher(w: Writer, x: number, yHaut: number, cochee: boolean) {
  const s = 10.5, y = yHaut - s
  w.page.drawRectangle({ x, y, width: s, height: s, borderColor: rgb(...(cochee ? w.theme.accent : w.theme.ink)), borderWidth: 0.9,
    color: cochee ? rgb(...w.theme.shade) : undefined })
  if (cochee) {
    const c = rgb(...w.theme.accent)
    w.page.drawLine({ start: { x: x + 2.2, y: y + 5.6 }, end: { x: x + 4.5, y: y + 2.6 }, thickness: 1.5, color: c })
    w.page.drawLine({ start: { x: x + 4.5, y: y + 2.6 }, end: { x: x + 8.6, y: y + 8.6 }, thickness: 1.5, color: c })
  }
}

// ---- contenu ----

/** Phrase d'attestation (avant les trois cases) */
export function texteAttestation(x: Instantane, f: PDFFont, size: number): string {
  const s = x.saisie
  const nom = borner(f, net(`${x.client?.prenom ?? ''} ${x.client?.nom ?? ''}`), size, LARG * 0.8) || '—'
  const qui = s.civilite ? `${s.civilite} ${nom}` : nom
  const adresse = net(s.adresse)
  const dem = adresse ? `, demeurant ${borner(f, adresse, size, LARG * 1.8)}` : ''
  const v = borner(f, net(x.conditions?.version), size, LARG * 0.3)
  const dc = (x.conditions?.date ?? '').trim()
  const cond = v ? ` (conditions version ${v}${dc ? ` du ${dateCourte(dc)}` : ''})` : ''
  return `La société ${SOCIETE_NOM} atteste avoir remis à ${qui}${dem}, dans le cadre de son offre commerciale${cond} :`
}

/** Texte des trois cases : la ligne du type choisi est remplie, les deux autres restent en libellé court */
export function lignesCases(x: Instantane, f: PDFFont, size: number, largeur: number): { type: TypeAvantage; cochee: boolean; texte: string }[] {
  const s = x.saisie, v = eur(s.valeur)
  const b = (t: string, k: number) => borner(f, net(t), size, largeur * k)
  const cheque = () => {
    const det = [b(s.emetteur, 0.7), net(s.numero) && `n° ${b(s.numero, 0.5)}`].filter(Boolean).join(', ')
    return `un chèque cadeau de ${v} TTC${det ? ` (${det})` : ''}`
  }
  const objet = () => `le cadeau suivant : ${b(s.designation, 1.6) || '—'}, valeur ${v} TTC`
  const virement = () => {
    const lettres = s.valeur != null ? montantEnLettres(s.valeur) : ''
    // seulement les 4 derniers caractères, même si le champ contenait davantage
    const fin = String(s.ibanFin ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(-4)
    const ref = b(s.refVirement, 0.8) || net(libelleVirement(x.dossier?.numero, s.factureNumero))
    return `un virement bancaire de ${v}${lettres ? ` (${lettres})` : ''}${fin ? `, IBAN se terminant par ${fin}` : ''}, référence ${ref}`
  }
  return [
    { type: 'cheque', cochee: s.type === 'cheque', texte: s.type === 'cheque' ? cheque() : 'un chèque cadeau' },
    { type: 'objet', cochee: s.type === 'objet', texte: s.type === 'objet' ? objet() : 'un cadeau' },
    { type: 'virement', cochee: s.type === 'virement', texte: s.type === 'virement' ? virement() : 'un virement bancaire' },
  ]
}

/**
 * Construit l'attestation (une page A4). `images` : PNG ou JPEG ; sans image, le cadre reste vide (signature à la main).
 * `meta.version` : « Version n » en petit dans le pied de page, avec la date de génération (x.genereLe, heure de Paris).
 */
export async function buildAttestationPdf(
  x: Instantane,
  images: { signatureClient?: Uint8Array | null; signatureSociete?: Uint8Array | null },
  meta?: { version?: number },
): Promise<Uint8Array> {
  const w = await Writer.create(THEME_ROUGE)
  const s = x.saisie

  // ---- en-tête : logo, titre, ligne société ----
  enTete(w, TITRE)
  ecrire(w, lignes(w.font, net(x.societe), 8.5, LARG, 2), { size: 8.5, lead: 11, couleur: w.theme.grey })
  w.y -= 8

  // ---- dossier ----
  section(w, 'Dossier')
  const fact = [net(s.factureNumero) && `n° ${net(s.factureNumero)}`, s.factureDate && `du ${dateCourte(s.factureDate)}`].filter(Boolean).join(' ')
  w.facts([
    ['N° de dossier', net(x.dossier?.numero) || '—'], ['Facture', fact || '—'],
    ['Véhicule', net(`${x.dossier?.marque ?? ''} ${x.dossier?.modele ?? ''}`) || '—'], ['Immatriculation', net(x.dossier?.plaque) || '—'],
    ['Date d’intervention', dateCourte(x.dossier?.dateIntervention)],
  ])

  // ---- texte d'attestation ----
  const tp = 11
  ecrire(w, lignes(w.font, texteAttestation(x, w.font, tp), tp, LARG, 7), { size: tp, lead: 16 })
  w.y -= 10

  // ---- trois cases, une seule cochée ----
  const tc = 10.5, xTexte = M + 22, largTexte = W - M - xTexte
  for (const c of lignesCases(x, w.font, tc, largTexte)) {
    caseACocher(w, M + 4, w.y + 0.5, c.cochee)
    ecrire(w, lignes(w.font, c.texte, tc, largTexte, c.cochee ? 4 : 1), { size: tc, lead: 15.5, x: xTexte, couleur: c.cochee ? w.theme.ink : w.theme.grey })
    w.y -= 9
  }

  // ---- lieu et date ----
  w.y -= 10
  const le = dateEnLettres(s.dateRemise) || dateEnLettres(jourParis(x.genereLe))
  ecrire(w, [net(`Fait à Paris, le ${le || '—'}.`)], { size: tp, lead: 16 })

  // ---- signatures côte à côte ----
  w.y -= 26
  const gap = 20, bw = (LARG - gap) / 2, bh = 110, xd = M + bw + gap, y0 = w.y
  const sig = (x.signataire?.qualite ?? '').trim() || 'Président'
  const qui = net(x.signataire?.nom) ? `${net(x.signataire?.nom)}, ${net(sig)}` : net(sig)
  ecrire(w, [`Pour ${SOCIETE_NOM}`], { size: 9.5, lead: 13.5, gras: true })
  ecrire(w, [borner(w.font, qui, 9, bw)], { size: 9, lead: 16, couleur: w.theme.grey })
  const topCadre = w.y
  w.y = y0
  ecrire(w, [net('Bon pour réception – le client')], { size: 9.5, lead: 13.5, x: xd, gras: true })
  cadre(w, M, topCadre, bw, bh, await integrer(w, images.signatureSociete), 'Signature et cachet')
  cadre(w, xd, topCadre, bw, bh, await integrer(w, images.signatureClient))
  w.y = topCadre - bh

  // ---- pied de page : version et date de génération ----
  const g = new Date(x.genereLe), gOk = !Number.isNaN(g.getTime())
  const quand = gOk ? `générée le ${g.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' })} à ${g.toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' })}` : ''
  const pied = [meta?.version != null ? `Version ${meta.version}` : '', quand].filter(Boolean).join(' · ')
  w.page.drawLine({ start: { x: M, y: 38 }, end: { x: W - M, y: 38 }, thickness: 0.6, color: rgb(...C.ligne) })
  if (pied) w.page.drawText(net(pied.charAt(0).toUpperCase() + pied.slice(1)), { x: M, y: 24, size: 7.5, font: w.font, color: rgb(...w.theme.grey) })

  // une seule page par construction (champs bornés, rien n'appelle need() après le bloc Dossier) ; garde-fou si cela changeait :
  // mieux vaut une erreur visible qu'une attestation tronquée en silence
  if (w.doc.getPageCount() !== 1) throw new Error('Attestation sur plus d’une page : contenu à raccourcir.')
  return w.doc.save()
}
