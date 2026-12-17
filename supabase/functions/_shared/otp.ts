// Code de vérification du suivi (6 chiffres) : génération, empreinte, masquage des coordonnées. Logique pure, sans Deno ni réseau : testée par vitest.
import { sha256Hex } from './token.ts'
import { STOP_MENTION } from './sms.ts'

export const OTP_DIGITS = 6
export const OTP_RE = /^\d{6}$/

/** Code à 6 chiffres, tirage uniforme (rejet des valeurs qui fausseraient le modulo) */
export function generateCode(rnd: () => number = () => crypto.getRandomValues(new Uint32Array(1))[0]): string {
  const LIMIT = 4_294_000_000   // plus grand multiple de 10^6 inférieur à 2^32
  let n = rnd()
  while (n >= LIMIT) n = rnd()
  return String(n % 1_000_000).padStart(OTP_DIGITS, '0')
}

/** Empreinte du code, liée au lien et à un sel serveur : le code seul ne suffit pas à la rejouer ailleurs */
export const codeHash = (code: string, tokenHash: string, salt: string) => sha256Hex(`${code}:${tokenHash}:${salt}`)

/** « 33612345678 » ou « 06 12 34 56 78 » → « 06 •• •• •• 78 » */
export function maskPhone(national: string): string {
  const d = national.replace(/\D/g, '')
  const local = d.startsWith('33') && d.length === 11 ? '0' + d.slice(2) : d
  if (local.length < 6) return '•• •• •• ••'
  return `${local.slice(0, 2)} •• •• •• ${local.slice(-2)}`
}

/** « yarone@gmail.com » → « y•••@gmail.com » */
export function maskEmail(email: string): string {
  const [u, dom] = email.trim().split('@')
  if (!u || !dom) return '•••'
  return `${u[0]}•••@${dom}`
}

export type Channel = 'sms' | 'email'
export interface OtpChoice { channel: Channel; to: string }

/** Moyens proposés au client : SMS seulement si un numéro mobile valide existe ET que l'envoi de SMS est configuré ; e-mail s'il y en a un. */
export function availableChannels(o: { telephone: string | null; email: string | null; smsEnabled: boolean }, normalizePhone: (s: string | null | undefined) => string | null): OtpChoice[] {
  const out: OtpChoice[] = []
  const tel = normalizePhone(o.telephone)
  if (o.smsEnabled && tel) out.push({ channel: 'sms', to: maskPhone(tel) })
  if (o.email && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(o.email.trim())) out.push({ channel: 'email', to: maskEmail(o.email) })
  return out
}

export const smsText = (code: string) => `Eco Habitat : votre code de vérification est ${code}. Il est valable 10 minutes. Ne le communiquez à personne. ${STOP_MENTION}`
