// 15/12/2026 (propriétaire) : les numéros s'affichent avec des espaces (« 07 53 30 84 83 »), plus lisibles. Affichage seulement :
// la valeur enregistrée ne change pas. +33 6… → 06… ; numéro étranger : groupé par 2 après l'indicatif ; sinon tel quel.
export function telFr(v: string | null | undefined): string {
  const brut = (v ?? '').trim()
  if (!brut) return ''
  const n = brut.replace(/[^\d+]/g, '')
  const fr = /^(?:\+33|0033)(\d{9})$/.exec(n)?.[1] ?? (/^0\d{9}$/.test(n) ? n.slice(1) : null)
  if (fr) return `0${fr}`.replace(/(\d{2})(?=\d)/g, '$1 ')
  const m = /^\+(\d{2})(\d{6,12})$/.exec(n)
  if (m) { const r = m[2]!, tete = r.length % 2 ? r.slice(0, 3) : r.slice(0, 2); return `+${m[1]} ${tete} ${r.slice(tete.length).replace(/(\d{2})(?=\d)/g, '$1 ')}` }
  return brut
}
