// Plaque SIV : AA-123-AA
export function formatPlate(raw: string): string {
  const c = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7)
  const a = c.slice(0, 2), b = c.slice(2, 5), d = c.slice(5, 7)
  return [a, b, d].filter(Boolean).join('-')
}
export const isPlate = (p: string) => /^[A-Z]{2}-\d{3}-[A-Z]{2}$/.test(p)


export const num = (s: string): number | null => {
  const n = parseFloat(s.replace(',', '.'))
  return Number.isFinite(n) ? n : null
}
export const eur = (n: number | null | undefined) =>
  n == null ? '—' : n.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' })
