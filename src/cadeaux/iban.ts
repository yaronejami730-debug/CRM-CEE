/** 16/12/2026 : contrôle d'un IBAN saisi pour un virement d'avantage commercial (jamais enregistré en clair : voir la fonction cadeau-iban).
 *  Contrôle = forme, longueur du pays quand elle est connue, clé modulo 97 (ISO 13616). Rien n'est envoyé nulle part ici. */
const LONGUEURS: Record<string, number> = {
  FR: 27, MC: 27, BE: 16, LU: 20, DE: 22, ES: 24, IT: 27, PT: 25, NL: 18, CH: 21, GB: 22, IE: 22, AT: 20, PL: 28, RO: 24, GR: 27, SE: 24, DK: 18, FI: 18, NO: 15,
}
/** Sans espaces ni tirets, en majuscules */
export const ibanCompact = (s: string): string => (s ?? '').replace(/[\s  .-]/g, '').toUpperCase()

export function ibanValide(s: string): boolean {
  const i = ibanCompact(s)
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(i)) return false
  const l = LONGUEURS[i.slice(0, 2)]
  if (l && i.length !== l) return false
  // les 4 premiers caractères passent à la fin, les lettres deviennent 10…35, puis reste de la division par 97 (calculé par morceaux)
  let reste = 0
  for (const ch of i.slice(4) + i.slice(0, 4)) {
    const v = ch >= 'A' ? String(ch.charCodeAt(0) - 55) : ch
    for (const c of v) reste = (reste * 10 + Number(c)) % 97
  }
  return reste === 1
}
/** Les 4 derniers caractères, seuls écrits sur l'attestation et gardés en clair */
export const ibanFin = (s: string): string => ibanCompact(s).slice(-4)
/** Par groupes de 4 pour la relecture à l'écran */
export const ibanLisible = (s: string): string => ibanCompact(s).replace(/(.{4})(?=.)/g, '$1 ')

const norme = (s: string) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]+/g, ' ').trim()
/** Le titulaire du compte n'est visiblement pas le client du dossier (le nom de famille du client n'y figure pas).
 *  Sert seulement à afficher une alerte : un compte joint ou un nom d'usage différent restent possibles. */
export function titulaireDiffere(titulaire: string, nomClient: string): boolean {
  const t = ` ${norme(titulaire)} `, n = norme(nomClient)
  if (!t.trim() || !n) return false
  return !t.includes(` ${n} `)
}
