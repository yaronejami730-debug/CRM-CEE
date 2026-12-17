// 16/12/2026 (propriétaire) : « Tout télécharger » pour Réseau Glace = UN ZIP propre :
//   PLAQUE - NOM Prénom/
//     Documents/   Avis d’impôt - PLAQUE.pdf · Assurance - PLAQUE.pdf
//     Photos du bris de glace/   Gros plan de l'impact · Plan large · Kilometrage (- PLAQUE)
//     Fiche sinistre - PLAQUE.pdf   (généré à la demande, jamais stocké)
import { zipSync } from 'fflate'
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib'

export interface PieceZip { quoi: string; slot?: string | null; blob: Blob }
export interface InfosSinistre {
  numero: string | null; client: string; telephone: string | null; email: string | null; adresse: string | null; adresseIntervention: string | null
  plaque: string | null; vehicule: string | null; vin: string | null; assureur: string | null; contrat: string | null; sinistre: string | null
  dateSinistre: string | null; declare: boolean; lieu: string | null; elements: string[]; circonstances: string | null; rg: string | null
}

const propre = (s: string) => s.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim()
const ext = (b: Blob) => (b.type.includes('pdf') ? 'pdf' : b.type.includes('png') ? 'png' : b.type.includes('webp') ? 'webp' : 'jpg')
const NOM_PHOTO: Record<string, string> = { cl_bris_2: 'Gros plan de l’impact', cl_bris_1: 'Plan large', cl_bris_3: 'Kilometrage' }
/** pdf-lib (Helvetica) n'écrit que le jeu WinAnsi : on retire le reste (émojis…) */
const w = (s: string) => s.replace(/[’‘]/g, "'").replace(/[“”«»]/g, '"').replace(/[^\x20-\x7E -ÿ€]/g, '').trim()

export async function fichePdf(i: InfosSinistre): Promise<Uint8Array> {
  const pdf = await PDFDocument.create(), p = pdf.addPage([595, 842])
  const f = await pdf.embedFont(StandardFonts.Helvetica), fb = await pdf.embedFont(StandardFonts.HelveticaBold)
  const rouge = rgb(0.81, 0.23, 0.07), encre = rgb(0.09, 0.09, 0.1), gris = rgb(0.37, 0.35, 0.33)
  try {
    const png = await (await fetch('/logo-couleur.png')).arrayBuffer(), img = await pdf.embedPng(png), h = 34, l = (img.width / img.height) * h
    p.drawImage(img, { x: 48, y: 842 - 48 - h, width: l, height: h })
  } catch { p.drawText('EXPRESS PARE-BRISE', { x: 48, y: 780, size: 16, font: fb, color: rouge }) }
  let y = 730
  p.drawText(w('Fiche sinistre'), { x: 48, y, size: 22, font: fb, color: encre }); y -= 20
  p.drawText(w([i.numero, i.plaque, i.rg ? `Réseau Glace ${i.rg}` : ''].filter(Boolean).join('  ·  ')), { x: 48, y, size: 11, font: f, color: gris }); y -= 22
  const coupe = (t: string, font: PDFFont, size: number, max: number) => {
    const out: string[] = []; let cur = ''
    for (const mot of w(t).split(' ')) { const e = cur ? `${cur} ${mot}` : mot; if (font.widthOfTextAtSize(e, size) > max && cur) { out.push(cur); cur = mot } else cur = e }
    if (cur) out.push(cur); return out
  }
  const section = (titre: string, lignes: [string, string | null | undefined][]) => {
    const l = lignes.filter(([, v]) => v != null && String(v).trim())
    if (!l.length) return
    y -= 8; p.drawRectangle({ x: 48, y: y - 4, width: 499, height: 20, color: rgb(0.98, 0.93, 0.91) })
    p.drawText(w(titre), { x: 56, y: y + 2, size: 11, font: fb, color: rouge }); y -= 24
    for (const [k, v] of l) {
      p.drawText(w(k), { x: 56, y, size: 10, font: f, color: gris })
      const ls = coupe(String(v), fb, 10.5, 320)
      ls.forEach((t, n) => p.drawText(t, { x: 220, y: y - n * 14, size: 10.5, font: fb, color: encre }))
      y -= Math.max(1, ls.length) * 14 + 6
    }
  }
  section('Le sinistre', [['Date du sinistre', i.dateSinistre], ['Déjà déclaré à l’assurance', i.declare ? 'Oui' : 'Non'], ['Lieu du sinistre', i.lieu],
    ['Éléments endommagés', i.elements.join(', ')], ['Circonstances', i.circonstances]])
  section('Le véhicule', [['Immatriculation', i.plaque], ['Véhicule', i.vehicule], ['VIN', i.vin]])
  section('L’assurance', [['Assureur', i.assureur], ['N° de contrat', i.contrat], ['N° de sinistre', i.sinistre]])
  section('Le client', [['Nom', i.client], ['Téléphone', i.telephone], ['E-mail', i.email], ['Adresse', i.adresse], ['Adresse d’intervention', i.adresseIntervention]])
  p.drawText(w(`Généré le ${new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })} · Éco CEE`), { x: 48, y: 40, size: 8.5, font: f, color: gris })
  return pdf.save()
}

export async function zipReseauGlace(pieces: PieceZip[], i: InfosSinistre): Promise<{ blob: Blob; nom: string; n: number }> {
  const pl = (i.plaque ?? '').toUpperCase() || 'SANS PLAQUE', racine = propre(`${pl} - ${i.client}`)
  const fichiers: Record<string, Uint8Array> = {}, vus = new Set<string>()
  const ajouter = async (chemin: string, b: Blob) => {
    let c = chemin, n = 2
    while (vus.has(c)) c = chemin.replace(/(\.[a-z]+)$/, ` (${n++})$1`)
    vus.add(c); fichiers[`${racine}/${c}`] = new Uint8Array(await b.arrayBuffer())
  }
  let n = 0
  for (const x of pieces) {
    if (x.quoi === 'carte_grise') { await ajouter(`Documents/Avis d’impôt - ${pl}.${ext(x.blob)}`, x.blob); n++ }
    else if (x.quoi === 'attestation') { await ajouter(`Documents/Assurance - ${pl}.${ext(x.blob)}`, x.blob); n++ }
    else if (x.quoi === 'photo' && x.slot && NOM_PHOTO[x.slot]) { await ajouter(`Photos du bris de glace/${propre(NOM_PHOTO[x.slot])} - ${pl}.${ext(x.blob)}`, x.blob); n++ }
  }
  fichiers[`${racine}/Fiche sinistre - ${pl}.pdf`] = await fichePdf(i)
  return { blob: new Blob([zipSync(fichiers, { level: 0 })], { type: 'application/zip' }), nom: `${racine}.zip`, n }
}

/** Téléphone : feuille de partage ; ordinateur : téléchargement (copie locale, la saisie n'embarque pas le client Supabase) */
export async function enregistrer(b: Blob, nom: string) {
  const f = new File([b], nom, { type: b.type || 'application/octet-stream' })
  const nav = navigator as Navigator & { canShare?: (x: { files: File[] }) => boolean }
  if (matchMedia('(pointer: coarse)').matches && nav.canShare?.({ files: [f] })) {
    try { await navigator.share({ files: [f], title: nom }); return } catch (e) { if ((e as Error).name === 'AbortError') return }
  }
  const u = URL.createObjectURL(f), a = document.createElement('a')
  a.href = u; a.download = nom; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(u), 60_000)
}
