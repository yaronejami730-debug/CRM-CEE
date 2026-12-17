// Logique pure de la fonction apporteur-lead (testée par vitest, sans Deno ni réseau).
import { TOKEN_RE } from '../_shared/token.ts'
export { TOKEN_RE }

export const MAX_JSON_BYTES = 4000
export const MAX_DOC_BYTES = 8 * 1024 * 1024
/** Pièces acceptées : les deux du formulaire apporteur (mêmes emplacements que le portail client). */
export const DOC_SLOTS = ['cl_carte_grise', 'cl_memo_assurance', 'cl_bris_2', 'cl_bris_1', 'cl_bris_3'] as const
export type DocSlot = (typeof DOC_SLOTS)[number]
/** Les trois photos de l'impact (gros plan, plan large, intérieur) : photos seulement, jamais chiffrées, dans le bucket photos comme pour le lien client */
export const PHOTO_SLOTS: readonly DocSlot[] = ['cl_bris_2', 'cl_bris_1', 'cl_bris_3']
/** Un dossier créé par le lien reste complétable (photos) pendant ce délai ; au-delà, seul le CRM le modifie. */
export const UPLOAD_WINDOW_MS = 2 * 60 * 60 * 1000

export const LIMITS = {
  ip: { limit: 60, window: 600 },        // toutes requêtes confondues, par empreinte d'IP
  bad: { limit: 10, window: 900 },       // jetons invalides
  create: { limit: 40, window: 3600 },   // dossiers créés par lien
  doc: { limit: 120, window: 3600 },     // pièces envoyées par lien
} as const

import { emailLayout, esc } from '../_shared/email-layout.ts'
import type { Mail } from '../send-client-link/lib.ts'

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/
const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').slice(0, max) : '')

export interface Client { prenom: string; nom: string; telephone: string; email: string; /** adresse postale d'intervention (dossiers.client_adresse) */ adresse: string
  /** position de l'adresse (autocomplétion BAN) : si présente, elle devient directement le lieu d'intervention du dossier (rdv_*) */ lat: number | null; lon: number | null; insee: string | null; commune: string | null }
export type Req = { action: 'info'; token: string } | { action: 'create'; token: string; client: Client; robot: boolean }

/** Numéro français : 10 chiffres commençant par 0 (ou +33 / 0033 suivi de 9 chiffres). */
export function isFrenchPhone(raw: string): boolean {
  const d = raw.replace(/\D/g, '')
  const n = d.startsWith('0033') ? '0' + d.slice(4) : d.startsWith('33') && d.length === 11 ? '0' + d.slice(2) : d
  return /^0[1-9]\d{8}$/.test(n)
}

export function parseRequest(raw: string): { ok: true; req: Req } | { ok: false; error: string } {
  if (raw.length > MAX_JSON_BYTES) return { ok: false, error: 'Requête trop volumineuse.' }
  let b: unknown
  try { b = JSON.parse(raw) } catch { return { ok: false, error: 'Requête invalide.' } }
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { ok: false, error: 'Requête invalide.' }
  const o = b as Record<string, unknown>
  if (typeof o.token !== 'string' || !TOKEN_RE.test(o.token)) return { ok: false, error: 'Lien invalide.' }
  if (o.action === 'info') return { ok: true, req: { action: 'info', token: o.token } }
  if (o.action !== 'create') return { ok: false, error: 'Requête invalide.' }
  const robot = !!clean(o.website, 50)   // leurre rempli : un robot
  const prenom = clean(o.prenom, 80), nom = clean(o.nom, 80), telephone = clean(o.telephone, 30), email = clean(o.email, 200).toLowerCase(), adresse = clean(o.adresse, 300).replace(/\s+/g, ' ')
  const num = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null)
  const lat0 = num(o.lat, 41, 51.5), lon0 = num(o.lon, -5.5, 9.9), geo = lat0 != null && lon0 != null   // France métropolitaine
  const inseeRaw = clean(o.insee, 5).toUpperCase(), insee = geo && /^[0-9][0-9AB][0-9]{3}$/.test(inseeRaw) ? inseeRaw : null, commune = geo ? clean(o.commune, 120) || null : null
  const client: Client = { prenom, nom, telephone, email, adresse, lat: geo ? lat0 : null, lon: geo ? lon0 : null, insee, commune }
  if (robot) return { ok: true, req: { action: 'create', token: o.token, client, robot } }
  if (prenom.length < 1 || nom.length < 1) return { ok: false, error: 'Indiquez le prénom et le nom du client.' }
  if (!/^[0-9+ .()-]{6,30}$/.test(telephone) || !isFrenchPhone(telephone)) return { ok: false, error: 'Numéro de téléphone invalide.' }
  if (email && !EMAIL.test(email)) return { ok: false, error: 'Adresse e-mail invalide.' }
  if (adresse.length < 8) return { ok: false, error: 'Indiquez l’adresse d’intervention (rue, code postal, ville).' }
  return { ok: true, req: { action: 'create', token: o.token, client, robot } }
}

/** Nom affiché de l'apporteur (société d'abord, sinon prénom + nom). */
export const apporteurNom = (c: { prenom?: string | null; nom?: string | null; entreprise?: string | null }): string =>
  (c.entreprise ?? '').trim() || `${c.prenom ?? ''} ${c.nom ?? ''}`.trim()

/** La pièce peut encore être ajoutée : dossier créé par CE lien, il y a moins de deux heures. */
export const uploadAllowed = (d: { apporteur_contact_id: string | null; created_at: string }, contactId: string, now = Date.now()): boolean =>
  d.apporteur_contact_id === contactId && now - new Date(d.created_at).getTime() <= UPLOAD_WINDOW_MS

export const isJpeg = (b: Uint8Array) => b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
export const isPdf = (b: Uint8Array) => b.length > 8 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d

/** Les deux mails envoyés quand un apporteur enregistre un client : à l'équipe (ce n'est PAS une demande de rappel : un dossier complet vient d'arriver)
 *  et à l'apporteur (confirmation avec le numéro du dossier et le bouton vers ses dossiers apportés). */
export function buildApporteurMails(o: { apporteur: string; client: string; telephone: string; adresse: string; numero: string; crmUrl: string; apportsUrl: string; baseUrl: string }): { interne: Mail; apporteur: Mail } {
  const rows: [string, string][] = [['Apporteur d’affaires', o.apporteur], ['Client', o.client || '—'], ['Téléphone', o.telephone], ['Adresse d’intervention', o.adresse || '—'], ['Dossier', o.numero || '—']]
  const table = `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 14px">${rows.map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#5B6B82">${esc(k)}</td><td style="padding:4px 0"><b>${esc(v)}</b></td></tr>`).join('')}</table>`
  const interne: Mail = {
    subject: `Apporteur d’affaires : ${o.apporteur} vient d’ajouter un dossier${o.numero ? ` (${o.numero})` : ''}`,
    text: `Un apporteur d’affaires vient d’ajouter un dossier.\n\n${rows.map(([k, v]) => `${k} : ${v}`).join('\n')}\n\nAvis d’impôt, taxe foncière et photos de l’impact sont déjà jointes : il reste à rappeler le client.\n\nOuvrir le dossier : ${o.crmUrl}`,
    html: emailLayout({ baseUrl: o.baseUrl, title: 'Un apporteur d’affaires vient d’ajouter un dossier', preheader: `${o.apporteur} · ${o.client} · ${o.numero}`,
      body: `<p style="margin:0 0 14px">Ce n’est pas une demande de rappel : <b>${esc(o.apporteur)}</b> a enregistré lui-même le client avec son avis d’impôt, sa taxe foncière et les photos de l’impact. Le dossier est prêt : il reste à rappeler le client.</p>${table}`,
      cta: { label: 'Ouvrir le dossier', url: o.crmUrl } }),
  }
  const apporteur: Mail = {
    subject: `Votre nouveau dossier ${o.numero} est bien enregistré`,
    text: `Bonjour ${o.apporteur},\n\nVotre nouveau dossier ${o.numero} (${o.client}) a bien été enregistré. Notre équipe rappelle le client et prend le relais : assurance, rendez-vous, intervention.\n\nAccéder à tous mes dossiers : ${o.apportsUrl}`,
    html: emailLayout({ baseUrl: o.baseUrl, title: 'Votre nouveau dossier est bien enregistré', preheader: `Dossier ${o.numero} · ${o.client}`,
      body: `<p style="margin:0 0 14px">Bonjour ${esc(o.apporteur)},</p><p style="margin:0 0 14px">Votre nouveau dossier <b>${esc(o.numero)}</b> pour <b>${esc(o.client)}</b> a bien été enregistré. Notre équipe rappelle le client et prend le relais : assurance, rendez-vous, intervention.</p>`,
      cta: { label: 'Accéder à tous mes dossiers', url: o.apportsUrl }, note: 'Ce bouton ouvre votre espace Eco Habitat (connexion avec votre compte) : vous y suivez tous les dossiers que vous avez apportés.' }),
  }
  return { interne, apporteur }
}
