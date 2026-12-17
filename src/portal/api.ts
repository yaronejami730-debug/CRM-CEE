// Appels du portail client (Edge Function client-portal, sans compte : le jeton du lien fait foi, il n'est jamais mis dans l'URL de l'appel).
export const FN_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/client-portal`

export type SlotStatus = 'manquante' | 'recue' | 'validee' | 'a_refaire'
export interface SlotState { slot: string; photos: number; statut: SlotStatus; message?: string }
/** Ce que le serveur renvoie au portail (supabase/41) : l'assureur, la date du sinistre, le vitrage (saisi par l'équipe, lecture seule). Rien d'autre. */
export interface PortalForm { assureur?: string | null; date_sinistre?: string | null; date_declaration?: string | null; vitrage?: string | null; elements?: string[] | null }
export interface PortalState { form: PortalForm; /** Champs déjà renseignés côté serveur (portal_state, 41) */ renseigne?: { nom?: boolean; adresse?: boolean; immatriculation?: boolean; n_contrat?: boolean }; completude: { recus: number; attendus: number; form_ok: boolean; date_ok?: boolean; slots: SlotState[] }; expires_at: string; /** Déclaration validée par le client (serveur) */ declared_at?: string | null; /** n° du dossier (étape 74), pour le message WhatsApp */ numero?: string }

export class PortalError extends Error { constructor(public status: number, message: string, public otp = false, public locked = false) { super(message) } }

async function parse(r: Response): Promise<PortalState> {
  const j = (await r.json().catch(() => ({}))) as PortalState & { error?: string }
  if (!r.ok) throw new PortalError(r.status, j.error ?? 'Une erreur est survenue. Réessayez.')
  return j
}
const net = (e: unknown) => (e instanceof PortalError ? e : new PortalError(0, 'Connexion impossible. Vérifiez votre réseau puis réessayez.'))

export async function loadState(token: string): Promise<PortalState> {
  try { return await parse(await fetch(FN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'state', token }), cache: 'no-store', referrerPolicy: 'no-referrer' })) } catch (e) { throw net(e) }
}
/** Suivi du lien (étape 74) : étape vue, étape passée, choix WhatsApp. Jamais bloquant, jamais d'erreur affichée. */
export function logEvent(token: string, kind: 'etape' | 'passe' | 'whatsapp', detail: string): void {
  try { void fetch(FN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'event', token, kind, detail }), cache: 'no-store', referrerPolicy: 'no-referrer', keepalive: true }).catch(() => undefined) } catch { /* facultatif */ }
}
export async function saveForm(token: string, form: Record<string, string>): Promise<PortalState> {
  try { return await parse(await fetch(FN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'save', token, form }), cache: 'no-store', referrerPolicy: 'no-referrer' })) } catch (e) { throw net(e) }
}
/** Envoi d'une photo JPEG ou d'un PDF (attestation). Réessaie 3 fois en cas de réseau faible (pas d'erreur de validation : celles-ci sont définitives).
 *  `meta` : contrôles qualité faits sur le téléphone (photos du vitrage), transmis pour l'équipe ; jamais bloquants. */
export async function uploadPhoto(token: string, slot: string, jpeg: Blob, meta?: Record<string, unknown> | null): Promise<PortalState> {
  let last: PortalError = new PortalError(0, 'Connexion impossible.')
  const headers: Record<string, string> = { 'Content-Type': jpeg.type === 'application/pdf' ? 'application/pdf' : 'image/jpeg', 'x-portal-token': token, 'x-portal-slot': slot }
  if (meta) { const m = JSON.stringify(meta); if (m.length <= 2000) headers['x-portal-meta'] = m }
  for (let i = 0; i < 3; i++) {
    try {
      return await parse(await fetch(FN_URL, { method: 'POST', headers, body: jpeg, cache: 'no-store', referrerPolicy: 'no-referrer' }))
    } catch (e) {
      last = net(e)
      if (last.status !== 0 && last.status < 500) throw last
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)))
    }
  }
  throw last
}

/** Battement de présence : l'équipe voit que le client est sur la page. Silencieux en cas d'échec. */
export function ping(token: string): void {
  fetch(FN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'ping', token }), cache: 'no-store', referrerPolicy: 'no-referrer' }).catch(() => undefined)
}

export interface SuiviEtape { key: 'declaration' | 'intervention' | 'calibrage' | 'cloture'; label: string; etat: 'fait' | 'en_cours' | 'a_venir' | 'non_requis'; date?: string | null; creneau?: string | null; realisee?: boolean; en_cours?: boolean }
export interface Suivi { numero: string; prenom: string | null; annule: boolean; expires_at: string; etapes: SuiviEtape[] }
/** « Enregistrer ma déclaration » : date la déclaration ; la première fois, envoie l'e-mail de confirmation avec le lien de suivi. */
export async function declare(token: string): Promise<PortalState & { declared_at: string; suivi_link: string | null }> {
  try { return (await parse(await fetch(FN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'declare', token }), cache: 'no-store', referrerPolicy: 'no-referrer' }))) as PortalState & { declared_at: string; suivi_link: string | null } } catch (e) { throw net(e) }
}
/** Page de suivi. `session` : preuve qu'un code a été saisi sur cet appareil (voir suiviVerify). Sans elle, le serveur répond « vérification requise » (otp) si elle est activée. */
export async function loadSuivi(token: string, session?: string): Promise<Suivi> {
  try {
    const r = await fetch(FN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'suivi', token, session }), cache: 'no-store', referrerPolicy: 'no-referrer' })
    const j = (await r.json().catch(() => ({}))) as Suivi & { error?: string; otp?: boolean }
    if (!r.ok) throw new PortalError(r.status, j.error ?? 'Une erreur est survenue. Réessayez.', !!j.otp)
    return j
  } catch (e) { throw net(e) }
}

// ===== Vérification par code (SMS ou e-mail) avant d'afficher le suivi =====
export interface OtpChannel { channel: 'sms' | 'email'; to: string }
export interface SuiviInfo { required: boolean; verified: boolean; channels: OtpChannel[] }
async function post<T>(body: Record<string, unknown>): Promise<T> {
  try {
    const r = await fetch(FN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store', referrerPolicy: 'no-referrer' })
    const j = (await r.json().catch(() => ({}))) as T & { error?: string; locked?: boolean }
    if (!r.ok) throw new PortalError(r.status, j.error ?? 'Une erreur est survenue. Réessayez.', false, !!j.locked)
    return j
  } catch (e) { throw net(e) }
}
export const suiviInfo = (token: string, session?: string) => post<SuiviInfo>({ action: 'suivi_info', token, session })
export const suiviSend = (token: string, channel: 'sms' | 'email') => post<{ ok: true; to: string; channel: string }>({ action: 'suivi_send', token, channel })
export const suiviVerify = (token: string, code: string) => post<{ session: string; expires_at: string }>({ action: 'suivi_verify', token, code })

/** La session reste sur l'appareil (12 h) : pas de nouveau code à chaque ouverture. Stockage indisponible (navigation privée…) : on redemande simplement un code. */
const SKEY = (token: string) => `suivi.session.${token.slice(0, 12)}`
export function getSession(token: string): string | undefined {
  try {
    const v = JSON.parse(localStorage.getItem(SKEY(token)) ?? 'null') as { s: string; exp: string } | null
    return v && new Date(v.exp).getTime() > Date.now() ? v.s : undefined
  } catch { return undefined }
}
export function saveSession(token: string, session: string, exp: string) { try { localStorage.setItem(SKEY(token), JSON.stringify({ s: session, exp })) } catch { /* sans stockage */ } }
export function clearSession(token: string) { try { localStorage.removeItem(SKEY(token)) } catch { /* sans stockage */ } }

/** La pièce envoyée par le client, pour qu'il la revoie (dernière version, déchiffrée à la volée côté serveur). URL locale à révoquer après usage. */
/** Dernière version d'une pièce du client (déchiffrée à la volée côté serveur). `low` : priorité réseau basse (préchargement). */
export async function fetchMyDoc(token: string, slot: string, low = false): Promise<{ blob: Blob; mime: string }> {
  try {
    const init: RequestInit & { priority?: 'low' | 'auto' } = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'doc', token, slot }), cache: 'no-store', referrerPolicy: 'no-referrer' }
    if (low) init.priority = 'low'
    const r = await fetch(FN_URL, init)
    if (!r.ok) { const j = (await r.json().catch(() => ({}))) as { error?: string }; throw new PortalError(r.status, j.error ?? 'Pièce indisponible.') }
    const blob = await r.blob()
    return { blob, mime: r.headers.get('content-type') ?? blob.type }
  } catch (e) { throw net(e) }
}
