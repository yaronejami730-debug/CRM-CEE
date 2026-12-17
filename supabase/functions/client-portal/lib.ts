// Logique pure de la fonction client-portal (testée par vitest, sans Deno ni réseau).
import { sha256Hex, TOKEN_RE } from '../_shared/token.ts'
export { TOKEN_RE }

export const MAX_PHOTO_BYTES = 8 * 1024 * 1024
export const MAX_PDF_BYTES = 8 * 1024 * 1024
export const MAX_JSON_BYTES = 16_000
export const MAX_META_BYTES = 2048
// Pièces attendues du client (le serveur de base de données les revalide)
export const SLOT_RE = /^cl_(vin|carte_grise|memo_assurance|identite|bris_[1-6])$/
// CEE (SQL 170) : avis d'impôt, taxe foncière, carte d'identité
export const REQUIRED_SLOTS = ['cl_carte_grise', 'cl_memo_assurance', 'cl_identite'] as const

// Limitation de fréquence : [clé, limite, fenêtre en secondes]. Les clés contiennent une empreinte de l'adresse IP, jamais l'adresse.
export const LIMITS = {
  ip: { limit: 120, window: 600 },        // toutes requêtes confondues
  bad: { limit: 10, window: 900 },        // jetons invalides
  photo: { limit: 30, window: 3600 },     // dépôts de photos par lien
  otpSend: { limit: 8, window: 3600 },    // demandes de code (SMS ou e-mail) par adresse IP
  otpTry: { limit: 30, window: 3600 },    // saisies de code par adresse IP
} as const

export interface PortalForm {
  nom?: string; prenom?: string; email?: string; telephone?: string; adresse?: string
  immatriculation?: string; vin?: string; assureur?: string; n_contrat?: string
  /** Date du sinistre, ISO AAAA-MM-JJ (étape 41) ; contexte_sinistre et vitrage ne sont plus acceptés du client. */
  date_sinistre?: string
  /** Date de déclaration à l'assurance (étape 85) : le client répond « déjà déclaré ? » ; non → le jour même. ≥ date du sinistre (revalidé en base). */
  date_declaration?: string
}
const KEYS: (keyof PortalForm)[] = ['nom', 'prenom', 'email', 'telephone', 'adresse', 'immatriculation', 'vin', 'assureur', 'n_contrat', 'date_sinistre', 'date_declaration']
const MAX: Record<keyof PortalForm, number> = { nom: 120, prenom: 120, email: 254, telephone: 30, adresse: 300, immatriculation: 12, vin: 17, assureur: 120, n_contrat: 60, date_sinistre: 10, date_declaration: 10 }
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/

export const formatPlate = (raw: string) => {
  const c = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7)
  return [c.slice(0, 2), c.slice(2, 5), c.slice(5, 7)].filter(Boolean).join('-')
}

/** Le jour courant à Paris, en ISO (AAAA-MM-JJ) : la date du sinistre s'y compare, pas à l'heure UTC du serveur. */
export const todayParis = (now = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)

/** Date du sinistre : ISO, réelle, pas dans le futur (jour courant à Paris inclus), pas plus de 2 ans. null si valide, sinon le message. */
export function validateDateSinistre(s: string, today = todayParis()): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return 'Entrez une date valide.'
  const [y, m, d] = s.split('-').map(Number) as [number, number, number]
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return 'Entrez une date valide.'
  if (s > today) return 'La date ne peut pas être dans le futur.'
  const [ty, tm, td] = today.split('-').map(Number) as [number, number, number]
  const floor = new Date(Date.UTC(ty - 2, tm - 1, td))
  if (dt < floor) return 'Vérifiez la date.'
  return null
}

/** Garde uniquement les champs connus, nettoie et valide. Une valeur vide est ignorée (elle n'efface jamais une donnée). */
export function parseForm(input: unknown, today = todayParis()): { ok: true; form: PortalForm } | { ok: false; error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'Formulaire invalide.' }
  const o = input as Record<string, unknown>
  const form: PortalForm = {}
  for (const k of KEYS) {
    const v = o[k]
    if (v === undefined || v === null || v === '') continue
    if (typeof v !== 'string') return { ok: false, error: 'Formulaire invalide.' }
    let s = v.trim().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    if (!s) continue
    if (k === 'immatriculation') s = formatPlate(s)
    if (k === 'vin') s = s.toUpperCase().replace(/\s+/g, '')
    if (k === 'email') s = s.toLowerCase()
    if (s.length > MAX[k]) return { ok: false, error: k === 'date_sinistre' || k === 'date_declaration' ? 'Entrez une date valide.' : `Champ trop long : ${LABEL[k]}.` }
    if (k === 'email' && !EMAIL.test(s)) return { ok: false, error: 'Adresse e-mail invalide.' }
    if (k === 'telephone' && !/^[0-9+ .()-]{6,30}$/.test(s)) return { ok: false, error: 'Numéro de téléphone invalide.' }
    if (k === 'immatriculation' && !/^[A-Z]{2}-\d{3}-[A-Z]{2}$/.test(s)) return { ok: false, error: 'Immatriculation invalide (format AA-123-AA).' }
    if (k === 'vin' && !/^[A-HJ-NPR-Z0-9]{17}$/.test(s)) return { ok: false, error: 'VIN invalide : 17 caractères, sans I, O ni Q.' }
    if (k === 'date_sinistre' || k === 'date_declaration') { const e = validateDateSinistre(s, today); if (e) return { ok: false, error: e } }
    form[k] = s
  }
  if (form.date_sinistre && form.date_declaration && form.date_declaration < form.date_sinistre) return { ok: false, error: 'La déclaration ne peut pas précéder le sinistre.' }
  return { ok: true, form }
}
const LABEL: Record<keyof PortalForm, string> = { nom: 'nom', prenom: 'prénom', email: 'e-mail', telephone: 'téléphone', adresse: 'adresse', immatriculation: 'immatriculation', vin: 'VIN', assureur: 'assureur', n_contrat: 'n° de contrat', date_sinistre: 'date du sinistre', date_declaration: 'date de déclaration' }

/** Corps JSON du portail : { action: 'state' | 'ping' | 'declare' | 'suivi' | 'doc' | 'save', token, form?, slot? } */
export type PortalRequest = { action: 'state'; token: string } | { action: 'ping'; token: string } | { action: 'declare'; token: string } | { action: 'suivi'; token: string; session?: string } | { action: 'suivi_info'; token: string; session?: string } | { action: 'suivi_send'; token: string; channel: 'sms' | 'email' } | { action: 'suivi_verify'; token: string; code: string } | { action: 'doc'; token: string; slot: string } | { action: 'save'; token: string; form: PortalForm } | { action: 'event'; token: string; kind: EventKind; detail: string }
/** Suivi du lien (étape 74) : étape vue, étape passée, choix WhatsApp. `detail` = un identifiant d'étape connu, jamais du texte libre. */
export type EventKind = 'etape' | 'passe' | 'whatsapp'
export const EVENT_STEPS = ['date', 'carte_grise', 'assurance', 'photo_plan_large', 'photo_gros_plan', 'photo_interieur', 'adresse', 'recap', 'done'] as const
export function parseRequest(raw: string): { ok: true; req: PortalRequest } | { ok: false; error: string } {
  if (raw.length > MAX_JSON_BYTES) return { ok: false, error: 'Requête trop volumineuse.' }
  let b: unknown
  try { b = JSON.parse(raw) } catch { return { ok: false, error: 'Requête invalide.' } }
  if (!b || typeof b !== 'object') return { ok: false, error: 'Requête invalide.' }
  const o = b as Record<string, unknown>
  if (typeof o.token !== 'string' || !TOKEN_RE.test(o.token)) return { ok: false, error: 'Lien invalide.' }
  if (o.action === 'state') return { ok: true, req: { action: 'state', token: o.token } }
  if (o.action === 'ping') return { ok: true, req: { action: 'ping', token: o.token } }   // battement : « le client est sur la page »
  if (o.action === 'declare') return { ok: true, req: { action: 'declare', token: o.token } }   // « Enregistrer ma déclaration »
  // Session de l'appareil (ouverte après un code juste) : même forme qu'un jeton, absente tant que le client n'a pas saisi de code
  const session = typeof o.session === 'string' && TOKEN_RE.test(o.session) ? o.session : undefined
  if (o.action === 'suivi') return { ok: true, req: { action: 'suivi', token: o.token, session } }       // page de suivi (jeton de suivi)
  if (o.action === 'suivi_info') return { ok: true, req: { action: 'suivi_info', token: o.token, session } }   // moyens de recevoir un code, masqués
  if (o.action === 'suivi_send') {
    if (o.channel !== 'sms' && o.channel !== 'email') return { ok: false, error: 'Choisissez SMS ou e-mail.' }
    return { ok: true, req: { action: 'suivi_send', token: o.token, channel: o.channel } }
  }
  if (o.action === 'suivi_verify') {
    if (typeof o.code !== 'string' || !/^\d{6}$/.test(o.code.replace(/\s/g, ''))) return { ok: false, error: 'Le code comporte 6 chiffres.' }
    return { ok: true, req: { action: 'suivi_verify', token: o.token, code: o.code.replace(/\s/g, '') } }
  }
  if (o.action === 'doc') {   // le client revoit la pièce qu'il a envoyée
    if (typeof o.slot !== 'string' || !SLOT_RE.test(o.slot)) return { ok: false, error: 'Pièce inconnue.' }
    return { ok: true, req: { action: 'doc', token: o.token, slot: o.slot } }
  }
  if (o.action === 'event') {
    if (o.kind !== 'etape' && o.kind !== 'passe' && o.kind !== 'whatsapp') return { ok: false, error: 'Requête invalide.' }
    if (typeof o.detail !== 'string' || !(EVENT_STEPS as readonly string[]).includes(o.detail)) return { ok: false, error: 'Requête invalide.' }
    return { ok: true, req: { action: 'event', token: o.token, kind: o.kind, detail: o.detail } }
  }
  if (o.action === 'save') {
    const p = parseForm(o.form)
    return p.ok ? { ok: true, req: { action: 'save', token: o.token, form: p.form } } : p
  }
  return { ok: false, error: 'Requête invalide.' }
}

/** Contrôles qualité faits sur le téléphone, transmis avec la photo (en-tête x-portal-meta). Jamais bloquant : une métadonnée
 *  absente ou mal formée est simplement ignorée. Clés en liste blanche, nombres bornés, 2 Ko maximum ; la base refiltre. */
export const META_ALERTES = ['flou', 'sombre', 'reflets', 'petite'] as const
export type MetaAlerte = (typeof META_ALERTES)[number]
export interface PhotoMeta { w?: number; h?: number; mode?: 'camera' | 'galerie'; nettete?: number; lumi?: number; crames?: number; alertes?: MetaAlerte[]; quand_meme?: boolean; source_px?: [number, number]; prise?: string }
export function parseMeta(raw: string | null | undefined): PhotoMeta | null {
  if (!raw || raw.length > MAX_META_BYTES) return null
  let b: unknown
  try { b = JSON.parse(raw) } catch { return null }
  if (!b || typeof b !== 'object' || Array.isArray(b)) return null
  const o = b as Record<string, unknown>, m: PhotoMeta = {}
  const num = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined)
  const int = (v: unknown, lo: number, hi: number) => { const n = num(v, lo, hi); return n === undefined ? undefined : Math.round(n) }
  const w = int(o.w, 1, 20000), h = int(o.h, 1, 20000)
  if (w !== undefined) m.w = w
  if (h !== undefined) m.h = h
  if (o.mode === 'camera' || o.mode === 'galerie') m.mode = o.mode
  const nettete = num(o.nettete, 0, 10), lumi = num(o.lumi, 0, 255), crames = num(o.crames, 0, 1)
  if (nettete !== undefined) m.nettete = Math.round(nettete * 1000) / 1000
  if (lumi !== undefined) m.lumi = Math.round(lumi)
  if (crames !== undefined) m.crames = Math.round(crames * 1000) / 1000
  if (Array.isArray(o.alertes)) {
    const a = o.alertes.filter((x): x is MetaAlerte => typeof x === 'string' && (META_ALERTES as readonly string[]).includes(x)).slice(0, 8)
    if (a.length) m.alertes = [...new Set(a)]
  }
  if (typeof o.quand_meme === 'boolean') m.quand_meme = o.quand_meme
  // 02/12/2026 : date de prise de la photo (date du fichier), plausible seulement (5 ans en arrière, 1 jour en avance au plus)
  if (typeof o.prise === 'string') { const t = Date.parse(o.prise); if (Number.isFinite(t) && t > Date.now() - 5 * 365 * 86400_000 && t < Date.now() + 86400_000) m.prise = new Date(t).toISOString() }
  if (Array.isArray(o.source_px) && o.source_px.length === 2) {
    const a = int(o.source_px[0], 0, 100000), b2 = int(o.source_px[1], 0, 100000)
    if (a !== undefined && b2 !== undefined) m.source_px = [a, b2]
  }
  return Object.keys(m).length ? m : null
}

/** Un JPEG commence par FF D8 FF. Le navigateur du client ré-encode toujours en JPEG ; tout le reste est refusé. */
export function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
}

/** Un PDF commence par « %PDF- ». */
export function isPdf(bytes: Uint8Array): boolean {
  return bytes.length > 8 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d
}

/** Empreinte de l'adresse IP (avec un sel secret) : permet de limiter la fréquence sans conserver l'adresse.
 *  x-forwarded-for : on prend la DERNIÈRE adresse, celle ajoutée par le proxy de la plate-forme ; les précédentes sont fournies par le client. */
export async function ipKey(ip: string | null | undefined, salt: string): Promise<string> {
  const parts = (ip ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  return (await sha256Hex(`${salt}|${parts.length ? parts[parts.length - 1] : 'inconnue'}`)).slice(0, 32)
}

export const tokenHash = sha256Hex
