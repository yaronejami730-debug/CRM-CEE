import type { Dossier } from '../dossiers/types'

// Utilitaires sans dépendance PDF (polices standard = WinAnsi)
const OK_EXTRA = new Set(['€', '‘', '’', '“', '”', '–', '—', '…', '•', 'Œ', 'œ'])
export function clean(s: string): string {
  return s.replace(/[  ]/g, ' ').replace(/[^\n]/g, (c) => (c.charCodeAt(0) <= 0xff || OK_EXTRA.has(c) ? c : '?'))
}
export const money = (n: number | null | undefined) =>
  n == null ? '—' : clean(n.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' }))
export const r2 = (n: number) => Math.round(n * 100) / 100
export const dfr = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString('fr-FR') : '—')


export interface Line { label: string; ttc: number; ht: number; tva: number }
export function lines(d: Dossier): Line[] {
  const raw: [string, number | null][] = [
    ['Pare-brise (fourniture)', d.montant_vitrage], ['Pose', d.montant_pose],
    ['Calibrage ADAS', d.montant_calibrage], ['Accessoires', d.montant_accessoires]]
  return raw.filter(([, v]) => v != null && v > 0).map(([label, v]) => {
    const ttc = r2(v as number), ht = r2(ttc / 1.2)
    return { label, ttc, ht, tva: r2(ttc - ht) }
  })
}
export function totals(d: Dossier) {
  const l = lines(d)
  const ttc = r2(l.reduce((a, x) => a + x.ttc, 0)), ht = r2(l.reduce((a, x) => a + x.ht, 0))
  const franchise = d.franchise ?? 0
  return { ht, tva: r2(ttc - ht), ttc, franchise, assureur: r2(Math.max(0, ttc - franchise)) }
}

