/** 16/12/2026 (demande du propriétaire, CRM seulement) : « Pack comptable » d'un avantage commercial = un seul PDF
 *  page de garde (titre + liste des pièces dans l'ordre, avec leurs pages) puis chaque pièce :
 *  - PDF → pages recopiées telles quelles (un PDF illisible ou protégé par mot de passe → page « Pièce non intégrable : nom ») ;
 *  - JPEG / PNG → une page A4 avec l'image ajustée dans les marges (A4 paysage pour une image très large) ;
 *  - autre image (WebP, HEIC) → convertie en JPEG par le navigateur (versJpeg), sinon page « Pièce non intégrable ».
 *  Ordre : facture du dossier, DERNIÈRE version de l'attestation seulement, puis les autres preuves par date (ordrePack).
 *  Les pages recopiées ne reçoivent ni pied ni numéro (rien ne se dessine par-dessus une pièce comptable). */
import { PDFDocument, rgb, type PDFImage, type PDFPage } from 'pdf-lib'
import { PAGE, THEME_ROUGE, Writer } from '../documents/pdfKit'
import { C, section } from '../marge/pdfVisuel'
import { toJpeg } from '../portal/image'
import { borner, enTete, lignes, net } from './pdfAttestation'
import type { KindPiece } from './types'

export interface PiecePack { nom: string; mime: string; octets: Uint8Array }

const { M, W, H } = PAGE

/** Ordre du pack : facture du dossier d'abord, puis la DERNIÈRE attestation seulement, puis les autres preuves par date croissante */
export function ordrePack<T extends { kind: KindPiece; version: number | null; created_at: string }>(pieces: T[]): T[] {
  const t = (p: T) => { const n = Date.parse(p.created_at); return Number.isNaN(n) ? 0 : n }
  const parDate = (a: T, b: T) => t(a) - t(b)
  const factures = pieces.filter((p) => p.kind === 'facture_dossier').sort(parDate)
  const attestation = pieces.filter((p) => p.kind === 'attestation').sort((a, b) => (b.version ?? 0) - (a.version ?? 0) || t(b) - t(a))[0]
  const autres = pieces.filter((p) => p.kind !== 'facture_dossier' && p.kind !== 'attestation').sort(parDate)
  return [...factures, ...(attestation ? [attestation] : []), ...autres]
}

/**
 * Image du navigateur (WebP, HEIC…) → JPEG ≤ 2400 px, qualité 0,85, fond blanc (toJpeg du portail : <img> puis createImageBitmap, puis canvas).
 * null hors navigateur ou si l'image ne se lit pas.
 */
export async function imageVersJpeg(octets: Uint8Array, mime: string): Promise<Uint8Array | null> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return null
  try {
    const b = await toJpeg(new Blob([octets as BlobPart], { type: mime || 'application/octet-stream' }))
    return new Uint8Array(await b.arrayBuffer())
  } catch { return null }
}

/** « %PDF- » dans les 1 024 premiers octets (certains PDF ont quelques octets avant l'en-tête) */
function commencePdf(o: Uint8Array): boolean {
  const sig = [0x25, 0x50, 0x44, 0x46, 0x2d]
  for (let i = 0; i <= Math.min(1024, o.length) - sig.length; i++) if (sig.every((c, k) => o[i + k] === c)) return true
  return false
}

type Sorte = 'pdf' | 'jpeg' | 'png' | 'image' | 'autre'
/** Nature d'une pièce : d'abord ses premiers octets (un type MIME peut mentir), puis le type MIME */
export function sortePiece(octets: Uint8Array, mime: string): Sorte {
  const o = octets
  if (o.length > 8 && o[0] === 0x89 && o[1] === 0x50 && o[2] === 0x4e && o[3] === 0x47) return 'png'
  if (o.length > 3 && o[0] === 0xff && o[1] === 0xd8 && o[2] === 0xff) return 'jpeg'
  const m = (mime || '').toLowerCase()
  if (commencePdf(o) || m === 'application/pdf') return 'pdf'
  if (m.startsWith('image/')) return 'image'
  return 'autre'
}

/** Légende en haut d'une page de pièce : « 2. Facture du dossier » */
function legende(w: Writer, page: PDFPage, texte: string) {
  const { width, height } = page.getSize()
  page.drawText(borner(w.bold, net(texte), 8.5, width - 2 * M), { x: M, y: height - M + 6, size: 8.5, font: w.bold, color: rgb(...C.gris) })
}

function pageImage(w: Writer, img: PDFImage, titre: string) {
  const paysage = img.width > img.height * 1.15
  const page = w.doc.addPage(paysage ? [H, W] : [W, H])
  const { width, height } = page.getSize()
  legende(w, page, titre)
  const bw = width - 2 * M, bh = height - 2 * M - 14
  const sc = Math.min(bw / img.width, bh / img.height)
  const iw = img.width * sc, ih = img.height * sc
  page.drawImage(img, { x: M + (bw - iw) / 2, y: M + (bh - ih) / 2, width: iw, height: ih })
}

const taille = (n: number) => (n < 1024 ? `${n} o` : `${Math.max(1, Math.round(n / 1024)).toLocaleString('fr-FR')} Ko`)
function pageNonIntegrable(w: Writer, p: PiecePack, titre: string) {
  const page = w.doc.addPage([W, H])
  legende(w, page, titre)
  let y = H - M - 40
  for (const l of lignes(w.bold, net(`Pièce non intégrable : ${p.nom}`), 14, W - 2 * M, 3)) {
    page.drawText(l, { x: M, y, size: 14, font: w.bold, color: rgb(...C.alerte) }); y -= 19
  }
  const det = net(`Format : ${p.mime || 'inconnu'} · ${taille(p.octets?.length ?? 0)}`)
  page.drawText(borner(w.font, det, 9.5, W - 2 * M), { x: M, y: y - 4, size: 9.5, font: w.font, color: rgb(...C.gris) })
}

/** Ajoute une pièce au pack ; false si elle n'a pas pu être intégrée (une page « non intégrable » la remplace) */
async function ajouterPiece(w: Writer, p: PiecePack, versJpeg: (o: Uint8Array, m: string) => Promise<Uint8Array | null>, titre: string): Promise<boolean> {
  const octets = p.octets instanceof Uint8Array ? p.octets : new Uint8Array(0)
  const sorte = sortePiece(octets, p.mime)
  if (sorte === 'pdf') {
    try {
      // sans ignoreEncryption : un PDF protégé lève une erreur (ses pages recopiées seraient illisibles)
      const s = await PDFDocument.load(octets, { updateMetadata: false })
      if (!s.getPageCount()) throw new Error('PDF sans page')
      const pages = await w.doc.copyPages(s, s.getPageIndices())
      for (const pg of pages) w.doc.addPage(pg)
      return true
    } catch { pageNonIntegrable(w, p, titre); return false }
  }
  if (sorte === 'png' || sorte === 'jpeg') {
    try {
      pageImage(w, sorte === 'png' ? await w.doc.embedPng(octets) : await w.doc.embedJpg(octets), titre)
      return true
    } catch { /* image abîmée : le navigateur sait peut-être la relire */ }
  }
  if (sorte === 'image' || sorte === 'png' || sorte === 'jpeg') {
    const j = await versJpeg(octets, p.mime).catch(() => null)
    if (j) {
      try { pageImage(w, await w.doc.embedJpg(j), titre); return true } catch { /* conversion inutilisable */ }
    }
  }
  pageNonIntegrable(w, p, titre)
  return false
}

const datePack = (d: Date) =>
  `${d.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' })} à ${d.toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' })}`

/** PDF fusionné : page de garde puis les pièces, dans l'ordre reçu (le trier avant avec ordrePack) */
export async function fabriquerPack(o: { titre: string; pieces: PiecePack[]; versJpeg?: (octets: Uint8Array, mime: string) => Promise<Uint8Array | null> }): Promise<Uint8Array> {
  const w = await Writer.create(THEME_ROUGE)
  const garde = w.page
  const conv = o.versJpeg ?? imageVersJpeg
  const resume: { nom: string; debut: number; fin: number; ok: boolean }[] = []
  for (const [i, p] of o.pieces.entries()) {
    const debut = w.doc.getPageCount() + 1
    const ok = await ajouterPiece(w, p, conv, `${i + 1}. ${p.nom}`)
    resume.push({ nom: p.nom, debut, fin: w.doc.getPageCount(), ok })
  }

  // ---- page de garde (dessinée à la fin : les numéros de page sont alors connus) ----
  w.page = garde; w.y = H - M
  enTete(w, o.titre || 'Pack comptable')
  const n = resume.length, total = w.doc.getPageCount()
  const sous = net(`${n} pièce${n > 1 ? 's' : ''} · ${total} page${total > 1 ? 's' : ''} · généré le ${datePack(new Date())}`)
  garde.drawText(sous, { x: M, y: w.y - 9, size: 9, font: w.font, color: rgb(...w.theme.grey) }); w.y -= 22
  section(w, 'Pièces')
  const pas = 17, bas = M + 10
  const place = Math.max(1, Math.floor((w.y - bas) / pas))
  const vus = n > place ? resume.slice(0, place - 1) : resume
  vus.forEach((r, i) => {
    const pages = r.debut === r.fin ? `page ${r.debut}` : `pages ${r.debut} à ${r.fin}`
    const droite = net(r.ok ? pages : `${pages} · non intégrable`)
    const fd = w.font.widthOfTextAtSize(droite, 9.5)
    const num = `${i + 1}.`
    garde.drawText(num, { x: M, y: w.y - 9.5, size: 9.5, font: w.bold, color: rgb(...C.rouge) })
    garde.drawText(borner(w.font, net(r.nom) || '—', 9.5, W - 2 * M - 22 - fd - 14), { x: M + 22, y: w.y - 9.5, size: 9.5, font: w.font, color: rgb(...w.theme.ink) })
    garde.drawText(droite, { x: W - M - fd, y: w.y - 9.5, size: 9.5, font: w.font, color: rgb(...(r.ok ? w.theme.grey : C.alerte)) })
    garde.drawLine({ start: { x: M, y: w.y - pas + 3 }, end: { x: W - M, y: w.y - pas + 3 }, thickness: 0.4, color: rgb(...C.ligne) })
    w.y -= pas
  })
  if (vus.length < n) garde.drawText(net(`… et ${n - vus.length} autres pièces (pages suivantes)`), { x: M + 22, y: w.y - 9.5, size: 9.5, font: w.font, color: rgb(...w.theme.grey) })
  if (!n) garde.drawText('Aucune pièce.', { x: M, y: w.y - 9.5, size: 9.5, font: w.font, color: rgb(...w.theme.grey) })
  return w.doc.save()
}
