/** 16/12/2026 : montant en toutes lettres pour l'attestation de remise d'un avantage commercial (virement : « deux cents euros »).
 *  Orthographe traditionnelle : traits d'union sous cent, « et » à 21, 31… 71, « quatre-vingts » et « cents » au pluriel seulement
 *  quand rien ne suit, « mille » invariable. De 0 à 999 999,99 € ; hors de cette plage ou valeur illisible : chaîne vide (l'appelant
 *  n'écrit alors que les chiffres, jamais un montant en lettres faux). */
const U = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf']
const D = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante']

/** `finale` : le nombre termine son groupe (sinon « quatre-vingt mille », sans s) */
function sous100(n: number, finale: boolean): string {
  if (n < 20) return U[n]
  if (n < 70) { const d = Math.floor(n / 10), u = n % 10; return u === 0 ? D[d] : u === 1 ? `${D[d]} et un` : `${D[d]}-${U[u]}` }
  if (n < 80) return n === 71 ? 'soixante et onze' : `soixante-${U[n - 60]}`
  return n === 80 ? (finale ? 'quatre-vingts' : 'quatre-vingt') : `quatre-vingt-${U[n - 80]}`
}
function sous1000(n: number, finale: boolean): string {
  const c = Math.floor(n / 100), r = n % 100
  const cent = c === 0 ? '' : c === 1 ? 'cent' : `${U[c]} cent${r === 0 && finale ? 's' : ''}`
  return [cent, r ? sous100(r, finale) : ''].filter(Boolean).join(' ')
}
/** Entier de 0 à 999 999 en lettres ; chaîne vide hors de cette plage */
export function entierEnLettres(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 999_999) return ''
  if (n === 0) return U[0]
  const m = Math.floor(n / 1000), r = n % 1000
  const mille = m === 0 ? '' : m === 1 ? 'mille' : `${sous1000(m, false)} mille`
  return [mille, r ? sous1000(r, true) : ''].filter(Boolean).join(' ')
}
/** « deux cent cinquante euros et cinquante centimes » ; chaîne vide si le montant est illisible, négatif ou trop grand */
export function montantEnLettres(v: number): string {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return ''
  const cents = Math.round(v * 100)
  const e = Math.floor(cents / 100), c = cents % 100
  const euros = entierEnLettres(e)
  if (!euros) return ''
  return `${euros} euro${e > 1 ? 's' : ''}${c ? ` et ${entierEnLettres(c)} centime${c > 1 ? 's' : ''}` : ''}`
}
