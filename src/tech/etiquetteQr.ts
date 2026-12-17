// 15/12/2026 (demande du propriétaire) : étiquette QR code à coller sur le pare-brise commandé, pour ne pas mélanger les vitrages
// quand le technicien en a plusieurs en stock. PDF A4 de 8 étiquettes identiques (à découper), dans l'app du technicien et au CRM.
// Contenu : plaque, véhicule, client, téléphone, n° de dossier Éco CEE, et n° Réseau Glace s'il existe (sinon absent).
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import QRCode from 'qrcode'
import { telFr } from '../lib/telFr'

export interface InfosEtiquette {
  numero?: string | null; rg_dossier?: string | null; plaque?: string | null; marque?: string | null; modele?: string | null
  client_prenom?: string | null; client_nom?: string | null; client_telephone?: string | null
}

/** Lignes de l'étiquette (et du QR code) : jamais de ligne vide ; Réseau Glace seulement s'il est connu */
export function lignesEtiquette(d: InfosEtiquette): { k: string; v: string }[] {
  const t = (v: string | null | undefined) => (v ?? '').replace(/\s+/g, ' ').trim()
  const client = [t(d.client_nom).toUpperCase(), t(d.client_prenom)].filter(Boolean).join(' ')
  return [
    { k: 'Plaque', v: t(d.plaque).toUpperCase() },
    { k: 'Véhicule', v: [t(d.marque), t(d.modele)].filter(Boolean).join(' ') },
    { k: 'Client', v: client },
    { k: 'Téléphone', v: t(d.client_telephone) ? telFr(t(d.client_telephone)) ?? t(d.client_telephone) : '' },
    { k: 'Dossier Éco CEE', v: t(d.numero) },
    { k: 'Dossier Réseau Glace', v: t(d.rg_dossier) },
  ].filter((l) => l.v)
}

/** Texte encodé dans le QR code */
export function texteQr(d: InfosEtiquette): string {
  return ['EXPRESS PARE-BRISE', ...lignesEtiquette(d).map((l) => `${l.k} : ${l.v}`)].join('\n')
}

// Helvetica (WinAnsi) : on remplace ce qu'elle ne sait pas écrire
const winAnsi = (s: string) => s.replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/[^\x20-\x7E -ÿ]/g, '')

/** logo : octets PNG du logo (public/logo-couleur.png) ; absent (tests), le nom est écrit en texte */
export async function etiquettePdf(d: InfosEtiquette, logo?: Uint8Array): Promise<Blob> {
  const pdf = await PDFDocument.create()
  pdf.setTitle(`Étiquette ${d.plaque ?? d.numero ?? ''}`.trim())
  const page = pdf.addPage([595.28, 841.89])   // A4
  const [gras, normal] = await Promise.all([pdf.embedFont(StandardFonts.HelveticaBold), pdf.embedFont(StandardFonts.Helvetica)])
  const png = await QRCode.toDataURL(texteQr(d), { errorCorrectionLevel: 'M', margin: 1, width: 360 })
  const qr = await pdf.embedPng(png)
  const lignes = lignesEtiquette(d)
  const img = logo ? await pdf.embedPng(logo).catch(() => null) : null
  const cols = 2, rows = 4, mx = 24, my = 24
  const w = (595.28 - 2 * mx) / cols, h = (841.89 - 2 * my) / rows
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = mx + c * w, y = 841.89 - my - (r + 1) * h
    page.drawRectangle({ x: x + 4, y: y + 4, width: w - 8, height: h - 8, borderColor: rgb(0.75, 0.75, 0.75), borderWidth: 0.6, borderDashArray: [3, 3] })
    // 15/12/2026 : logo centré en haut, filet orange, puis QR code à gauche et texte à droite
    let haut = y + h - 14
    if (img) { const lw = 128, lh = lw * img.height / img.width; page.drawImage(img, { x: x + (w - lw) / 2, y: haut - lh, width: lw, height: lh }); haut -= lh + 6 }
    else { const t = 'EXPRESS PARE-BRISE'; page.drawText(t, { x: x + (w - gras.widthOfTextAtSize(t, 12)) / 2, y: haut - 12, size: 12, font: gras, color: rgb(0.1, 0.12, 0.2) }); haut -= 18 }
    page.drawLine({ start: { x: x + 14, y: haut }, end: { x: x + w - 14, y: haut }, thickness: 1, color: rgb(0.93, 0.33, 0.13) })
    haut -= 8
    const q = Math.min(112, haut - (y + 12))
    page.drawImage(qr, { x: x + 12, y: haut - q, width: q, height: q })
    const tx = x + 12 + q + 10, maxW = w - (tx - x) - 12
    let ty = haut - 20
    const ecrire = (s: string, taille0: number, f = normal) => {
      let t = winAnsi(s), taille = taille0
      while (taille > 7 && f.widthOfTextAtSize(t, taille) > maxW) taille -= 0.5   // on réduit d'abord la taille, on ne coupe qu'en dernier recours
      while (t.length > 1 && f.widthOfTextAtSize(t, taille) > maxW) t = t.slice(0, -1)
      page.drawText(t, { x: tx, y: ty, size: taille, font: f, color: rgb(0.1, 0.12, 0.2) }); ty -= taille + 4
    }
    const pl = lignes.find((l) => l.k === 'Plaque')
    if (pl) { ecrire(pl.v, 22, gras); ty -= 4 }
    for (const l of lignes.filter((x) => x.k !== 'Plaque')) {
      ecrire(l.k === 'Dossier Éco CEE' ? `Dossier ${l.v}` : l.k === 'Dossier Réseau Glace' ? `Réseau Glace ${l.v}` : l.v, l.k === 'Client' ? 11 : 10, l.k === 'Client' ? gras : normal)
    }
  }
  const octets = await pdf.save()
  return new Blob([octets.buffer as ArrayBuffer], { type: 'application/pdf' })
}

/** Ouvre / télécharge l'étiquette */
export async function telechargerEtiquette(d: InfosEtiquette) {
  const logo = await fetch('/logo-couleur.png').then((r) => (r.ok ? r.arrayBuffer() : null)).then((b) => (b ? new Uint8Array(b) : undefined)).catch(() => undefined)
  const blob = await etiquettePdf(d, logo)
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = `etiquette-${(d.plaque || d.numero || 'dossier').replace(/[^A-Za-z0-9-]/g, '')}.pdf`
  document.body.appendChild(a); a.click(); a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
