import { rgb } from 'pdf-lib'
import { PAGE, type Writer } from '../documents/pdfKit'
import { clean } from '../documents/amounts'

// Éléments visuels des PDF de la marge (11/12/2026, demande du propriétaire) : DA rouge du CRM, marge en vert,
// pictogrammes dessinés (la police standard des PDF n'a pas d'emoji) pour voir d'un coup d'œil ce qu'on sait et ce qu'on ne sait pas.

type RGB = [number, number, number]
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255]
// mêmes valeurs que src/theme.css
export const C = {
  rouge: hex('#4E8A2A'), rougeFonce: hex('#3A6B1E'), rougeFond: hex('#EDF5E6'),
  vert: hex('#157A53'), vertFond: hex('#E2F4EB'),
  ambre: hex('#B4440B'), ambreFond: hex('#FDEBE3'),
  alerte: hex('#B0213A'), alerteFond: hex('#FCE6E9'),
  bleu: hex('#1D58B5'), bleuFond: hex('#E5EEFC'),
  encre: hex('#17171A'), gris: hex('#5E5955'), ligne: hex('#ECE3DE'), blanc: [1, 1, 1] as RGB,
}

/** ok = sûr (document lu, contrat) · estime = valeur par défaut / estimation · manque = absent · alerte = incohérence · info = explication · idee = suggestion */
export type Picto = 'ok' | 'estime' | 'manque' | 'alerte' | 'info' | 'idee' | 'euro'
const PICTO: Record<Picto, { c: RGB; fond: RGB }> = {
  ok: { c: C.vert, fond: C.vertFond }, estime: { c: C.ambre, fond: C.ambreFond }, manque: { c: C.alerte, fond: C.alerteFond },
  alerte: { c: C.alerte, fond: C.alerteFond }, info: { c: C.bleu, fond: C.bleuFond }, idee: { c: C.rouge, fond: C.rougeFond }, euro: { c: C.vert, fond: C.vertFond },
}
export const couleurPicto = (p: Picto) => PICTO[p]

/** Pictogramme rond de rayon r centré en (x, y) (repère PDF). */
export function picto(w: Writer, p: Picto, x: number, y: number, r = 5.5) {
  const pg = w.page, { c } = PICTO[p], blanc = rgb(1, 1, 1)
  if (p === 'alerte') {
    pg.drawSvgPath(`M 0 ${-r * 1.05} L ${r * 1.1} ${r * 0.9} L ${-r * 1.1} ${r * 0.9} Z`, { x, y, color: rgb(...c) })
    pg.drawLine({ start: { x, y: y + r * 0.35 }, end: { x, y: y - r * 0.25 }, thickness: 1.3, color: blanc })
    pg.drawCircle({ x, y: y - r * 0.6, size: 0.75, color: blanc })
    return
  }
  pg.drawCircle({ x, y, size: r, color: rgb(...c) })
  const t = 1.25
  if (p === 'ok') {
    pg.drawLine({ start: { x: x - r * 0.45, y: y + r * 0.02 }, end: { x: x - r * 0.1, y: y - r * 0.38 }, thickness: t, color: blanc })
    pg.drawLine({ start: { x: x - r * 0.1, y: y - r * 0.38 }, end: { x: x + r * 0.5, y: y + r * 0.4 }, thickness: t, color: blanc })
  } else if (p === 'manque') {
    pg.drawLine({ start: { x: x - r * 0.4, y: y - r * 0.4 }, end: { x: x + r * 0.4, y: y + r * 0.4 }, thickness: t, color: blanc })
    pg.drawLine({ start: { x: x - r * 0.4, y: y + r * 0.4 }, end: { x: x + r * 0.4, y: y - r * 0.4 }, thickness: t, color: blanc })
  } else {
    const g = p === 'estime' ? '~' : p === 'info' ? 'i' : p === 'idee' ? '?' : '€'
    const sz = r * 1.45, f = w.bold
    pg.drawText(g, { x: x - f.widthOfTextAtSize(g, sz) / 2, y: y - sz * 0.36, size: sz, font: f, color: blanc })
  }
}

/** Découpe un texte en lignes qui tiennent dans `largeur`. */
export function couper(w: Writer, s: string, size: number, largeur: number, gras = false): string[] {
  const f = gras ? w.bold : w.font, out: string[] = []
  for (const bloc of clean(s).split('\n')) {
    let cur = ''
    for (const mot of bloc.split(' ')) {
      const t = cur ? `${cur} ${mot}` : mot
      if (f.widthOfTextAtSize(t, size) > largeur && cur) { out.push(cur); cur = mot } else cur = t
    }
    out.push(cur)
  }
  return out
}

const { M, W } = PAGE
const LARG = W - 2 * M

/** Titre de section : barre rouge + titre. */
export function section(w: Writer, titre: string, sous?: string) {
  w.need(70); w.y -= 8
  w.page.drawRectangle({ x: M, y: w.y - 14, width: 4, height: 15, color: rgb(...C.rouge) })
  w.page.drawText(clean(titre), { x: M + 11, y: w.y - 12, size: 12.5, font: w.bold, color: rgb(...C.encre) })
  w.y -= 20
  if (sous) { for (const l of couper(w, sous, 8.5, LARG)) { w.page.drawText(l, { x: M, y: w.y - 8.5, size: 8.5, font: w.font, color: rgb(...C.gris) }); w.y -= 11 } }
  w.y -= 7
}

/** Ligne avec pictogramme à gauche, texte coupé sur plusieurs lignes. */
export function puce(w: Writer, p: Picto, texte: string, size = 9, gras?: string) {
  const lignes = couper(w, (gras ? `${gras} ` : '') + texte, size, LARG - 18)
  w.need(lignes.length * (size + 3) + 4)
  picto(w, p, M + 5.5, w.y - size * 0.4, 5)
  lignes.forEach((l, i) => {
    if (i === 0 && gras && l.startsWith(clean(gras))) {
      const g = clean(gras)
      w.page.drawText(g, { x: M + 16, y: w.y - size, size, font: w.bold, color: rgb(...C.encre) })
      w.page.drawText(l.slice(g.length), { x: M + 16 + w.bold.widthOfTextAtSize(g, size), y: w.y - size, size, font: w.font, color: rgb(...C.encre) })
    } else w.page.drawText(l, { x: M + 16, y: w.y - size, size, font: w.font, color: rgb(...C.encre) })
    w.y -= size + 3
  })
  w.y -= 3
}

/** Encadré coloré avec pictogramme, titre et lignes de texte. */
export function encadre(w: Writer, p: Picto, titre: string, lignesTexte: string[], size = 8.8) {
  const { c, fond } = PICTO[p]
  const corps = lignesTexte.flatMap((t) => couper(w, t, size, LARG - 34))
  const h = 12 + 13 + corps.length * (size + 3.2) + 8
  w.need(h + 6)
  const top = w.y
  w.page.drawRectangle({ x: M, y: top - h, width: LARG, height: h, color: rgb(...fond) })
  w.page.drawRectangle({ x: M, y: top - h, width: 3, height: h, color: rgb(...c) })
  picto(w, p, M + 15, top - 15.5, 5.5)
  w.page.drawText(clean(titre), { x: M + 26, y: top - 19, size: 10, font: w.bold, color: rgb(...c) })
  let y = top - 25
  for (const l of corps) { w.page.drawText(l, { x: M + 26, y: y - size, size, font: w.font, color: rgb(...C.encre) }); y -= size + 3.2 }
  w.y = top - h - 8
}

export interface Carte { titre: string; valeur: string; sous?: string; couleur: RGB; fond: RGB }
/** Rangée de cartes de chiffres clés (recette, coûts, marge…). */
export function cartes(w: Writer, cs: Carte[]) {
  const gap = 8, cw = (LARG - gap * (cs.length - 1)) / cs.length, h = 58
  w.need(h + 10)
  const top = w.y
  cs.forEach((k, i) => {
    const x = M + i * (cw + gap)
    w.page.drawRectangle({ x, y: top - h, width: cw, height: h, color: rgb(...k.fond) })
    w.page.drawRectangle({ x, y: top - 3, width: cw, height: 3, color: rgb(...k.couleur) })
    w.page.drawText(clean(k.titre).toUpperCase(), { x: x + 9, y: top - 17, size: 7, font: w.bold, color: rgb(...C.gris) })
    let v = clean(k.valeur), sz = 16
    while (sz > 9 && w.bold.widthOfTextAtSize(v, sz) > cw - 16) sz -= 1
    w.page.drawText(v, { x: x + 9, y: top - 37, size: sz, font: w.bold, color: rgb(...k.couleur) })
    if (k.sous) {
      let s = clean(k.sous)
      while (s.length > 3 && w.font.widthOfTextAtSize(s, 7) > cw - 16) s = s.slice(0, -2) + '…'
      w.page.drawText(s, { x: x + 9, y: top - 50, size: 7, font: w.font, color: rgb(...C.gris) })
    }
    v = ''
  })
  w.y = top - h - 12
}

/**
 * Barre de fourchette : bas (ce qu'un expert accepte sans discuter) → haut (défendable si le dossier est documenté),
 * avec des repères (recette réelle, Sidexa). L'écart entre les deux = la marge de négociation, pas la marge commerciale.
 */
export function barreFourchette(w: Writer, bas: number, haut: number, reperes: { libelle: string; valeur: number; couleur: RGB }[], fmt: (n: number) => string) {
  const h = 44 + 11 * Math.max(1, reperes.length)
  w.need(h + 8)
  const vals = [bas, haut, ...reperes.map((r) => r.valeur)]
  const min = Math.min(...vals), max = Math.max(...vals), pad = (max - min) * 0.12 || 20
  const lo = min - pad, hi = max + pad, x0 = M + 10, larg = LARG - 20
  const X = (v: number) => x0 + ((v - lo) / (hi - lo)) * larg
  const yb = w.y - 30
  w.page.drawRectangle({ x: x0, y: yb - 3, width: larg, height: 6, color: rgb(...C.ligne) })
  w.page.drawRectangle({ x: X(bas), y: yb - 5, width: Math.max(2, X(haut) - X(bas)), height: 10, color: rgb(...C.rouge), opacity: 0.85 })
  const etiquette = (txt: string, x: number, y: number, couleur: RGB, gras = true) => {
    const f = gras ? w.bold : w.font, sz = 7.5, tw = f.widthOfTextAtSize(clean(txt), sz)
    const xx = Math.min(Math.max(x - tw / 2, M), W - M - tw)
    w.page.drawText(clean(txt), { x: xx, y, size: sz, font: f, color: rgb(...couleur) })
  }
  etiquette(`Bas ${fmt(bas)}`, X(bas), yb + 10, C.rouge)
  etiquette(`Haut ${fmt(haut)}`, X(haut), yb + 10, C.rouge)
  reperes.forEach((r, i) => {
    const x = X(r.valeur)
    w.page.drawLine({ start: { x, y: yb + 7 }, end: { x, y: yb - 9 }, thickness: 1.6, color: rgb(...r.couleur) })
    etiquette(`${r.libelle} ${fmt(r.valeur)}`, x, yb - 19 - (i % 2) * 10, r.couleur)
  })
  w.y -= h
}
