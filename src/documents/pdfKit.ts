import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import type { Dossier } from '../dossiers/types'
import type { Fix } from '../lib/geo'

export { EMPTY_SOCIETE, type Societe } from './societe'
import type { Societe } from './societe'

export interface SigInfo { png: Uint8Array; nom: string; when: Date; fix: Fix | null }

export { clean, money, lines, totals, type Line } from './amounts'
import { clean, money, totals, lines, dfr, r2 } from './amounts'

// ---- rédacteur PDF ----
const M = 48, W = 595, H = 842
const GREY = rgb(0.42, 0.47, 0.56), LINE = rgb(0.8, 0.84, 0.9)
type RGB = [number, number, number]
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255]
/** Couleurs d'un document. Par défaut : bleu marine (documents officiels). « rouge » : la DA du CRM (src/theme.css). */
export interface Theme { accent: RGB; ink: RGB; shade: RGB; grey: RGB; fact: RGB; logo: string }
export const THEME_MARINE: Theme = { accent: [0.04, 0.16, 0.36], ink: [0.08, 0.13, 0.24], shade: [0.93, 0.95, 0.98], grey: [0.42, 0.47, 0.56], fact: [0.04, 0.16, 0.36], logo: 'eh2-logo-carre.png' }
export const THEME_ROUGE: Theme = { accent: hex('#4E8A2A'), ink: hex('#17171A'), shade: hex('#EDF5E6'), grey: hex('#5E5955'), fact: hex('#17171A'), logo: 'eh2-logo.png' }

// Logo Eco Habitat (public/eh2-logo-carre.png ou logo-couleur.png), chargé une seule fois par fichier. Sans logo (hors navigateur, hors ligne) : en-tête texte.
const logoBytes = new Map<string, Promise<Uint8Array | null>>()
function loadLogo(file: string): Promise<Uint8Array | null> {
  let p = logoBytes.get(file)
  if (!p) {
    p = (async () => {
      try {
        const r = await fetch(`${import.meta.env.BASE_URL}${file}`)
        return r.ok ? new Uint8Array(await r.arrayBuffer()) : null
      } catch { return null }
    })().then((b) => { if (!b) logoBytes.delete(file); return b })
    logoBytes.set(file, p)
  }
  return p
}

export const PAGE = { M, W, H }

export class Writer {
  doc!: PDFDocument; page!: PDFPage; font!: PDFFont; bold!: PDFFont; y = H - M
  logo: Awaited<ReturnType<PDFDocument['embedPng']>> | null = null
  societe: Societe | null = null
  theme: Theme = THEME_MARINE
  static async create(theme: Theme = THEME_MARINE) {
    const w = new Writer(); w.theme = theme; w.doc = await PDFDocument.create()
    w.font = await w.doc.embedFont(StandardFonts.Helvetica); w.bold = await w.doc.embedFont(StandardFonts.HelveticaBold)
    const lb = await loadLogo(theme.logo); if (lb) w.logo = await w.doc.embedPng(lb)
    w.page = w.doc.addPage([W, H]); return w
  }
  need(h: number) { if (this.y - h < M) { this.page = this.doc.addPage([W, H]); this.y = H - M } }
  text(s: string, o: { size?: number; bold?: boolean; x?: number; color?: [number, number, number]; lead?: number } = {}) {
    const size = o.size ?? 10, f = o.bold ? this.bold : this.font, lead = o.lead ?? size + 4
    this.need(lead); this.page.drawText(clean(s), { x: o.x ?? M, y: this.y - size, size, font: f, color: rgb(...(o.color ?? this.theme.ink)) })
    this.y -= lead
  }
  para(s: string, size = 10, gap = 4, lead?: number, indent = 0) {
    for (const block of clean(s).split('\n')) {
      if (!block.trim()) { this.y -= size * 0.7; continue }
      let cur = ''
      for (const word of block.split(' ')) {
        const t = cur ? `${cur} ${word}` : word
        if (this.font.widthOfTextAtSize(t, size) > W - 2 * M - indent) { this.text(cur, { size, lead, x: M + indent }); cur = word } else cur = t
      }
      if (cur) this.text(cur, { size, lead, x: M + indent })
    }
    this.y -= gap
  }
  hr() { this.need(8); this.page.drawLine({ start: { x: M, y: this.y - 2 }, end: { x: W - M, y: this.y - 2 }, thickness: 0.6, color: rgb(0.8, 0.84, 0.9) }); this.y -= 8 }
  row(cols: { t: string; w: number; right?: boolean; bold?: boolean; color?: RGB }[], size = 9.5, shade: boolean | RGB = false, x0 = M) {
    this.need(size + 8); let x = x0
    if (shade) this.page.drawRectangle({ x: M, y: this.y - size - 4, width: W - 2 * M, height: size + 9, color: rgb(...(shade === true ? this.theme.shade : shade)) })
    for (const c of cols) {
      const f = c.bold ? this.bold : this.font, t = clean(c.t)
      const tw = f.widthOfTextAtSize(t, size)
      this.page.drawText(t, { x: c.right ? x + c.w - tw - 4 : x + 2, y: this.y - size, size, font: f, color: rgb(...(c.color ?? this.theme.ink)) })
      x += c.w
    }
    this.y -= size + 6
  }
  header(societe: Societe, title: string, sub?: string) {
    this.societe = societe
    const top = this.y, lh = 38
    // Logo à gauche, coordonnées de la société à droite
    if (this.logo) {
      const lw = (this.logo.width / this.logo.height) * lh
      this.page.drawImage(this.logo, { x: M, y: top - lh, width: lw, height: lh })
    } else this.page.drawText(clean(societe.nom || 'Eco Habitat'), { x: M, y: top - 22, size: 16, font: this.bold, color: rgb(...this.theme.accent) })
    const info = [societe.nom, societe.adresse, [societe.tel, societe.email].filter(Boolean).join(' · ')].filter(Boolean)
    info.forEach((l, i) => {
      const f = i === 0 ? this.bold : this.font, t = clean(l), sz = i === 0 ? 9.5 : 8.5
      this.page.drawText(t, { x: W - M - f.widthOfTextAtSize(t, sz), y: top - 11 - i * 11.5, size: sz, font: f, color: i === 0 ? rgb(...this.theme.accent) : GREY })
    })
    this.y = top - Math.max(lh, info.length * 11.5) - 10
    this.page.drawRectangle({ x: M, y: this.y, width: W - 2 * M, height: 2.5, color: rgb(...this.theme.accent) })
    this.y -= 22
    this.text(title.toUpperCase(), { size: 19, bold: true, color: this.theme.accent })
    if (sub) this.text(sub, { size: 9.5, color: this.theme.grey })
    this.y -= 10
  }
  // Cadre « informations clés » : paires libellé / valeur sur deux colonnes
  facts(items: [string, string][]) {
    const colW = (W - 2 * M - 24) / 2, rowH = 30, rows = Math.ceil(items.length / 2), h = rows * rowH + 14
    this.need(h + 6)
    const top = this.y
    this.page.drawRectangle({ x: M, y: top - h, width: W - 2 * M, height: h, color: rgb(...this.theme.shade) })
    this.page.drawRectangle({ x: M, y: top - h, width: 3, height: h, color: rgb(...this.theme.accent) })
    items.forEach(([k, v], i) => {
      const x = M + 16 + (i % 2) * (colW + 8), y = top - 12 - Math.floor(i / 2) * rowH
      this.page.drawText(clean(k).toUpperCase(), { x, y: y - 7, size: 7, font: this.bold, color: rgb(...this.theme.grey) })
      let val = clean(v)
      while (val.length > 1 && this.bold.widthOfTextAtSize(val, 10) > colW - 8) val = val.slice(0, -2) + '…'
      this.page.drawText(val, { x, y: y - 19, size: 10, font: this.bold, color: rgb(...this.theme.fact) })
    })
    this.y = top - h - 14
  }
  async signature(label: string, sig?: SigInfo, x0 = M, bw = 230, bh = 90, moveY = true) {
    this.need(150); this.page.drawText(clean(label), { x: x0, y: this.y - 9.5, size: 9.5, font: this.bold, color: rgb(0.08, 0.13, 0.24) }); this.y -= 13.5
    const y0 = this.y - bh
    this.page.drawRectangle({ x: x0, y: y0, width: bw, height: bh, borderColor: rgb(0.6, 0.65, 0.75), borderWidth: 0.8 })
    if (!moveY) return y0
    if (sig) {
      const img = await this.doc.embedPng(sig.png)
      const sc = Math.min((bw - 8) / img.width, (bh - 8) / img.height)
      this.page.drawImage(img, { x: x0 + 4, y: y0 + 4, width: img.width * sc, height: img.height * sc })
      const g = sig.fix ? `GPS ${sig.fix.lat.toFixed(5)}, ${sig.fix.lng.toFixed(5)} (±${Math.round(sig.fix.accuracy)} m)` : 'GPS indisponible'
      this.y = y0 - 4
      this.text(`Signé sur écran par ${sig.nom}`, { size: 8.5, bold: true })
      this.text(`le ${sig.when.toLocaleDateString('fr-FR')} à ${sig.when.toLocaleTimeString('fr-FR')} · ${g}`, { size: 8.5 })
    } else this.y = y0 - 4
    return y0
  }
  // Pied de page sur chaque page : mentions légales + numéro de page
  footer() {
    const s = this.societe, pages = this.doc.getPages()
    const legal = s ? clean([s.nom, s.forme && `${s.forme}${s.capital ? ` au capital de ${s.capital} €` : ''}`, s.siren && `SIREN ${s.siren}`, s.rcs && `RCS ${s.rcs}`, s.tva && `TVA ${s.tva}`].filter(Boolean).join(' · ')) : ''
    pages.forEach((p, i) => {
      p.drawLine({ start: { x: M, y: 38 }, end: { x: W - M, y: 38 }, thickness: 0.6, color: LINE })
      if (legal) p.drawText(legal, { x: M, y: 24, size: 7.5, font: this.font, color: GREY, maxWidth: W - 2 * M - 50 })
      const n = `${i + 1} / ${pages.length}`
      p.drawText(n, { x: W - M - this.font.widthOfTextAtSize(n, 8), y: 24, size: 8, font: this.font, color: GREY })
    })
  }
  bytes() { this.footer(); return this.doc.save() }
}
