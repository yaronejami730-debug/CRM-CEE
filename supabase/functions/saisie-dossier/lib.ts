import { estEtapeBureau, type EtapeBureau } from '../_shared/etapes.ts'
import { validerEnvoi } from '../_shared/messages-programmes.ts'
import { CIRCONSTANCES_MIN, LIEU_ERREUR, lieuOk, verifierCirconstances } from '../_shared/circonstances-regle.ts'
// Formulaire public de saisie d'un dossier (/saisie/<jeton>), logique pure testée par vitest (23/11/2026).
// Pour une personne qui n'utilise pas le CRM : elle remplit le formulaire, le dossier est créé et le client reçoit aussitôt
// le lien de son portail par SMS et par e-mail (même envoi que « Envoyer le lien » du CRM).
import { emailLayout, esc } from '../_shared/email-layout.ts'
import type { Mail } from '../send-client-link/lib.ts'
import { ELEMENTS, vitragePrincipal } from '../_shared/elements.ts'
import { lireQualif, zoneDe, type Qualif, type Zone as ZoneRevenus } from '../_shared/cee.ts'
import { courtGrosPlan, courtPlanLarge, type Zone } from '../_shared/photos-vitrage.ts'

export const OPS_RDV = ['voir', 'lancer', 'ajouter', 'client', 'calib', 'annuler', 'relancer', 'confirmer', 'fixer'] as const
export type OpRdv = typeof OPS_RDV[number]
export const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/
export const MAX_BODY = 6000


export interface Saisie {
  prenom: string; nom: string; telephone: string; email: string
  adresse: string | null; lat: number | null; lon: number | null; insee: string | null; commune: string | null
  /** éléments endommagés cochés (libellés Réseauglass) et vitrage principal qui s'en déduit */
  elements: string[]; vitrage: string | null; date_sinistre: string; date_declaration: string; circonstances: string | null
  /** Lieu du sinistre : « Meaux (77100) », et son code INSEE s'il a été choisi dans les propositions (SQL 88) */
  lieu: string | null; lieu_insee: string | null
  /** 26/11/2026 : plaque (facultative) et lead de pub d'où vient le dossier (onglet Leads) */
  plaque: string | null; lead_id: string | null; cle: string | null
  /** CEE (17/12/2026) : réponses aux questions de qualification, zone (Île-de-France ou non) d'après la commune du logement */
  qualif: Qualif; zone: ZoneRevenus | null
}
export type Requete = { action: 'info'; token: string }
  | { action: 'acces'; code: string }
  | { action: 'login'; token: string; code: string }
  | { action: 'liste'; token: string; session: string }
  | { action: 'conversations'; token: string; session: string }
  | { action: 'pieces_etat'; token: string; session: string }
  | { action: 'config'; token: string; session: string }
  | { action: 'alertes'; token: string; session: string }
  | { action: 'stats'; token: string; session: string }
  | { action: 'test'; token: string; session: string }
  | { action: 'email'; token: string; session: string; email: string }
  | { action: 'abonner'; token: string; session: string; sub: { endpoint: string; p256dh: string; auth: string } }
  | { action: 'fiche'; token: string; session: string; id: string }
  | { action: 'resume'; token: string; session: string; id: string }
  | { action: 'messages'; token: string; session: string; id: string }
  | { action: 'renvoyer'; token: string; session: string; id: string }
  | { action: 'etape'; token: string; session: string; id: string; etape: EtapeBureau }
  | { action: 'circonstances'; token: string; session: string; id: string; texte: string }
  | { action: 'calibrage'; token: string; session: string; id: string; valeur: 'oui' | 'non' }
  | { action: 'rdv'; token: string; session: string; id: string; op: OpRdv; souhaits?: { date: string; moment: string }[]; date?: string; heure?: string; heure_calib?: string; creneau?: string; ok?: boolean | null }
  | { action: 'ecrire'; token: string; session: string; id: string; texte: string; pour?: 'equipe' | 'technicien' | 'calibreur' | 'tous'; /** 10/12/2026 (SQL 155) : message programmé (instant ISO) */ envoyer_at?: string | null }
  | { action: 'annuler_message'; token: string; session: string; id: string; message: number }
  | { action: 'piece'; token: string; session: string; id: string; ref: { type: 'doc' | 'photo'; id: string }; apercu?: boolean }
  | { action: 'rappel'; token: string; session: string; id: string; quand: string; prevenir: boolean }
  | { action: 'rappel_annuler'; token: string; session: string; id: string; rappel: string }
  | { action: 'principe'; token: string; session: string; id: string; quand: string | null }
  /** 12/12/2026 : rappel téléphonique d'une personne qui n'est ni client ni lead (saisie libre) */
  | { action: 'rappel_contact'; token: string; session: string; prenom: string; nom: string; telephone: string; email: string | null; note: string; quand: string; prevenir: boolean }
  | { action: 'cadeau'; token: string; session: string; id: string; cadeau: string | null; fait: boolean | null }
  | { action: 'merci'; token: string; session: string; id: string }
  | { action: 'facturer'; token: string; session: string; id: string }
  /** 15/12/2026 (SQL 158) : cession de créance signée ? (null = lire seulement) ; cadeau réglé / envoyé (false = annuler) */
  | { action: 'cession'; token: string; session: string; id: string; valeur: boolean | null }
  | { action: 'cadeau_regle'; token: string; session: string; id: string; fait: boolean }
  // 15/12/2026 : adresse d'intervention saisie à la main (jamais copiée de l’avis d’impôt) ; vide = effacée
  | { action: 'souhaits'; token: string; session: string; id: string; souhaits: { date: string; moment: string }[] }
  | { action: 'pose_infos'; token: string; session: string; id: string; poseur: string | null; date: string | null }
  | { action: 'pose'; token: string; session: string; id: string; date: string | null; heure: string | null; fin: string | null; poseur: string | null }
  | { action: 'constapp'; token: string; session: string; id: string }
  | { action: 'lien_client'; token: string; session: string; id: string }
  | { action: 'adresse_rdv'; token: string; session: string; id: string; adresse: string | null; lat: number | null; lon: number | null; insee: string | null; commune: string | null }
  | { action: 'pieces'; token: string; session: string; id: string }
  | { action: 'avis'; token: string; session: string; id: string }
  | { action: 'photos_client'; token: string; session: string; id: string; slots: string[]; note: string }
  | { action: 'circonstances_ia'; token: string; session: string; texte: string; lieu: string | null; elements: string[] }
  | { action: 'lieu'; token: string; session: string; id: string; lieu: string; lieu_insee: string | null }
  | { action: 'create'; token: string; session: string; robot: boolean; saisie: Saisie }
  | { action: 'leads'; token: string; session: string }
  | { action: 'candidats'; token: string; session: string }
  | { action: 'candidat'; token: string; session: string; id: string; etat: EtatCandidat | null; commentaire: string | null; entretien_at: string | null }
  | { action: 'candidat_tech'; token: string; session: string; id: string }
  | { action: 'stats_completes'; token: string; session: string; jours: number }
  | { action: 'leads_stats'; token: string; session: string; jours: number }
  | { action: 'leads_jour'; token: string; session: string; jours: number }
  | { action: 'appeler'; token: string; session: string; numero: string }
  | { action: 'agenda'; token: string; session: string; du: string; au: string }
  | { action: 'lead'; token: string; session: string; id: string; quoi: 'appele' | 'nrp' | 'perdu' | 'rouvrir' | 'ouvert' | 'etat' | 'commentaire' | 'brouillon'; etat?: EtatLead; rappel?: string; prevenir?: boolean; texte?: string; brouillon?: Record<string, unknown> | null }

/** Session ouverte par le code d'accès : « <expiration en ms>.<signature> », valable 2 heures, signée avec le jeton secret du lien.
 *  (11/12/2026 : passage à 12 h proposé par l'audit, en attente de l'accord du propriétaire : le code fait 4 chiffres.) */
export const SESSION_MS = 2 * 3600_000

/** 11/12/2026 : plafond général d'appels par heure et par adresse IP (avant : 60, dépassé en quelques minutes par un seul écran ouvert,
 *  qui relit les alertes et les messages toutes les 10 s, l'agenda toutes les 20 s… ; et le bureau partage souvent une seule adresse).
 *  Il ne sert qu'à freiner une rafale anormale : les essais de code et les liens faux gardent leurs propres plafonds, stricts. */
export const PLAFOND_IP_HEURE = 6000
const b64url = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
async function signe(secret: string, exp: number): Promise<string> {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`saisie-session:${exp}`))))
}
export async function creerSession(secret: string, now = Date.now()): Promise<{ session: string; exp: number }> {
  const exp = now + SESSION_MS
  return { session: `${exp}.${await signe(secret, exp)}`, exp }
}
export async function sessionValide(secret: string, session: string, now = Date.now()): Promise<boolean> {
  const m = /^(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(session)
  if (!m) return false
  const exp = Number(m[1])
  if (!(exp > now && exp <= now + SESSION_MS)) return false
  const attendu = await signe(secret, exp)
  let x = 0; for (let i = 0; i < attendu.length; i++) x |= attendu.charCodeAt(i) ^ m[2]!.charCodeAt(i)
  return x === 0
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/
const chiffres = (t: string) => t.replace(/\D/g, '')
/** Portable ou fixe français (10 chiffres), +33 accepté */
export const telOk = (t: string) => /^0[1-9]\d{8}$/.test(chiffres(t).replace(/^0033/, '0').replace(/^33(?=\d{9}$)/, '0'))
const jourParis = (now: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
const ISO = /^\d{4}-\d{2}-\d{2}$/
export const PUSH_HOTES = /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|android\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Valide la requête du formulaire. Les textes d'erreur sont affichés tels quels à la personne qui saisit. */
export function parseRequete(raw: string, now = new Date()): { ok: true; req: Requete } | { ok: false; error: string } {
  if (raw.length > MAX_BODY) return { ok: false, error: 'Requête trop volumineuse.' }
  let b: unknown
  try { b = JSON.parse(raw) } catch { return { ok: false, error: 'Requête invalide.' } }
  if (!b || typeof b !== 'object') return { ok: false, error: 'Requête invalide.' }
  const o = b as Record<string, unknown>
  // Depuis l'écran de connexion du CRM (« Se connecter avec le code d'accès ») : le code seul, le serveur renvoie le lien
  if (o.action === 'acces') return typeof o.code === 'string' && /^\d{4,8}$/.test(o.code.trim()) ? { ok: true, req: { action: 'acces', code: o.code.trim() } } : { ok: false, error: 'Code incorrect.' }
  if (typeof o.token !== 'string' || !TOKEN_RE.test(o.token)) return { ok: false, error: 'Lien invalide.' }
  if (o.action === 'info') return { ok: true, req: { action: 'info', token: o.token } }
  if (o.action === 'login') return typeof o.code === 'string' && /^\d{4,8}$/.test(o.code.trim()) ? { ok: true, req: { action: 'login', token: o.token, code: o.code.trim() } } : { ok: false, error: 'Code incorrect.' }
  const session = typeof o.session === 'string' ? o.session.slice(0, 80) : ''
  if (o.action === 'email') {
    const e = typeof o.email === 'string' ? o.email.trim().toLowerCase() : ''
    return e === '' || (e.length <= 254 && EMAIL.test(e)) ? { ok: true, req: { action: 'email', token: o.token, session, email: e } } : { ok: false, error: 'Adresse e-mail invalide.' }
  }
  if (o.action === 'liste' || o.action === 'conversations' || o.action === 'pieces_etat' || o.action === 'config' || o.action === 'alertes' || o.action === 'stats' || o.action === 'test' || o.action === 'leads' || o.action === 'candidats') return { ok: true, req: { action: o.action, token: o.token, session } }
  // 10/12/2026 (SQL 150) : leads de recrutement (candidats), séparés des leads clients
  if (o.action === 'candidat' || o.action === 'candidat_tech') {
    const id = typeof o.id === 'string' && UUID.test(o.id) ? o.id.toLowerCase() : ''
    if (!id) return { ok: false, error: 'Requête invalide.' }
    if (o.action === 'candidat_tech') return { ok: true, req: { action: 'candidat_tech', token: o.token, session, id } }
    const etat = typeof o.etat === 'string' && (ETATS_CANDIDAT as readonly string[]).includes(o.etat) ? o.etat as EtatCandidat : null
    const commentaire = typeof o.commentaire === 'string' ? o.commentaire.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, 1000) : null
    const ea = typeof o.entretien_at === 'string' && Number.isFinite(Date.parse(o.entretien_at)) ? new Date(o.entretien_at).toISOString() : null
    return { ok: true, req: { action: 'candidat', token: o.token, session, id, etat, commentaire, entretien_at: ea } }
  }
  if (o.action === 'appeler') return typeof o.numero === 'string' && o.numero.replace(/\D/g, '').length >= 9 ? { ok: true, req: { action: 'appeler', token: o.token, session, numero: o.numero.slice(0, 30) } } : { ok: false, error: 'Numéro invalide.' }
  if (o.action === 'leads_jour') { const j = typeof o.jours === 'number' && Number.isInteger(o.jours) ? Math.min(365, Math.max(1, o.jours)) : 14; return { ok: true, req: { action: 'leads_jour', token: o.token, session, jours: j } } }
  if (o.action === 'leads_stats') { const j = typeof o.jours === 'number' && Number.isInteger(o.jours) ? Math.min(365, Math.max(1, o.jours)) : 30; return { ok: true, req: { action: 'leads_stats', token: o.token, session, jours: j } } }
  if (o.action === 'stats_completes') { const j = typeof o.jours === 'number' && Number.isInteger(o.jours) ? Math.min(365, Math.max(1, o.jours)) : 30; return { ok: true, req: { action: 'stats_completes', token: o.token, session, jours: j } } }
  if (o.action === 'agenda') {
    const du = typeof o.du === 'string' ? o.du : '', au = typeof o.au === 'string' ? o.au : ''
    if (!ISO.test(du) || !ISO.test(au) || au < du || (Date.parse(au) - Date.parse(du)) > 62 * 86400_000) return { ok: false, error: 'Période invalide.' }
    return { ok: true, req: { action: 'agenda', token: o.token, session, du, au } }
  }
  if (o.action === 'rappel_contact') {
    const txt = (x: unknown, max: number) => (typeof x === 'string' ? x.replace(/[\u0000-\u001F]/g, ' ').trim().slice(0, max) : '')
    const prenom = txt(o.prenom, 120), nom = txt(o.nom, 200), telephone = txt(o.telephone, 30), note = txt(o.note, 2000), email = txt(o.email, 200).toLowerCase()
    if (telephone.replace(/\D/g, '').length < 6) return { ok: false, error: 'Indiquez le numéro de téléphone à rappeler.' }
    if (!prenom && !nom) return { ok: false, error: 'Indiquez le nom de la personne à rappeler.' }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: 'Adresse e-mail invalide.' }
    const v = verifierRappelLead(o.quand)
    if (!v.ok) return { ok: false, error: v.error }
    return { ok: true, req: { action: 'rappel_contact', token: o.token, session, prenom, nom, telephone, email: email || null, note, quand: v.iso, prevenir: o.prevenir === true && !!email } }
  }
  if (o.action === 'lead') {
    if (typeof o.id !== 'string' || !UUID.test(o.id)) return { ok: false, error: 'Lead introuvable.' }
    if (o.quoi === 'etat') {
      if (typeof o.etat !== 'string' || !(ETATS_LEAD as readonly string[]).includes(o.etat) || o.etat === 'dossier') return { ok: false, error: 'Statut inconnu.' }
      // 02/12/2026 : « À rappeler » = une date et une heure de rappel (notification à cette heure-là)
      if (o.etat === 'rappeler') { const v = verifierRappelLead(o.rappel); if (!v.ok) return { ok: false, error: v.error }; return { ok: true, req: { action: 'lead', token: o.token, session, id: o.id.toLowerCase(), quoi: 'etat', etat: 'rappeler', rappel: v.iso, prevenir: o.prevenir === true } } }
      return { ok: true, req: { action: 'lead', token: o.token, session, id: o.id.toLowerCase(), quoi: 'etat', etat: o.etat as EtatLead } }
    }
    // 07/12/2026 : commentaire du bureau sur le lead ; brouillon du formulaire gardé quand on programme un rappel
    if (o.quoi === 'commentaire') return typeof o.texte === 'string' && o.texte.length <= 2000 ? { ok: true, req: { action: 'lead', token: o.token, session, id: o.id.toLowerCase(), quoi: 'commentaire', texte: o.texte.trim() } } : { ok: false, error: 'Commentaire trop long (2 000 caractères au plus).' }
    if (o.quoi === 'brouillon') {
      const b = o.brouillon
      if (b !== null && (typeof b !== 'object' || Array.isArray(b) || JSON.stringify(b).length > 7000)) return { ok: false, error: 'Brouillon invalide.' }
      return { ok: true, req: { action: 'lead', token: o.token, session, id: o.id.toLowerCase(), quoi: 'brouillon', brouillon: (b as Record<string, unknown> | null) } }
    }
    return o.quoi === 'appele' || o.quoi === 'nrp' || o.quoi === 'perdu' || o.quoi === 'rouvrir' || o.quoi === 'ouvert' ? { ok: true, req: { action: 'lead', token: o.token, session, id: o.id.toLowerCase(), quoi: o.quoi } } : { ok: false, error: 'Action inconnue.' }
  }
  if (o.action === 'abonner') {
    const sub = (o.sub && typeof o.sub === 'object' ? o.sub : {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
    const endpoint = typeof sub.endpoint === 'string' ? sub.endpoint : '', p256dh = sub.keys?.p256dh, auth = sub.keys?.auth
    let hote = ''
    try { const u = new URL(endpoint); hote = u.protocol === 'https:' ? u.hostname : '' } catch { /* invalide */ }
    const b64u = (v: unknown, min: number, max: number) => typeof v === 'string' && v.length >= min && v.length <= max && /^[A-Za-z0-9_-]+=*$/.test(v)
    // Services de notification des navigateurs uniquement (Apple, Google, Mozilla, Microsoft) : la fonction n'appelle jamais une adresse quelconque
    if (!hote || endpoint.length > 1000 || !PUSH_HOTES.test(hote) || !b64u(p256dh, 40, 200) || !b64u(auth, 10, 100)) return { ok: false, error: 'Abonnement invalide.' }
    return { ok: true, req: { action: 'abonner', token: o.token, session, sub: { endpoint, p256dh: p256dh as string, auth: auth as string } } }
  }
  if (o.action === 'lien_client' || o.action === 'pose_infos' || o.action === 'pose' || o.action === 'constapp' || o.action === 'fiche' || o.action === 'resume' || o.action === 'messages' || o.action === 'ecrire' || o.action === 'annuler_message' || o.action === 'piece' || o.action === 'renvoyer' || o.action === 'etape' || o.action === 'circonstances' || o.action === 'calibrage' || o.action === 'rdv' || o.action === 'rappel' || o.action === 'rappel_annuler' || o.action === 'principe' || o.action === 'cadeau' || o.action === 'merci' || o.action === 'facturer' || o.action === 'cession' || o.action === 'cadeau_regle' || o.action === 'adresse_rdv' || o.action === 'souhaits' || o.action === 'lieu' || o.action === 'photos_client' || o.action === 'pieces' || o.action === 'avis') {
    if (typeof o.id !== 'string' || !UUID.test(o.id)) return { ok: false, error: 'Dossier introuvable.' }
    const id = o.id.toLowerCase()
    if (o.action === 'circonstances') { if (typeof o.texte === 'string') { const v = verifierCirconstances(o.texte); if (!v.ok) return { ok: false, error: `Circonstances : ${v.raison}` } } }
    // 10/12/2026 : moteur de rendez-vous piloté par la saisie (c'est elle qui s'en occupe ; le CRM peut aussi), « Confirmer » compris
    if (o.action === 'rdv') {
      const op = OPS_RDV.find((x) => x === o.op)
      if (!op) return { ok: false, error: 'Action inconnue.' }
      const jour = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '')
      const moment = (v: unknown) => (typeof v === 'string' && /^(matin|apres_midi|([01]\d|2[0-3]):[0-5]\d)$/.test(v) ? v : '')
      const base = { action: 'rdv' as const, token: o.token, session, id, op }
      if (op === 'lancer') {
        const souhaits = (Array.isArray(o.souhaits) ? o.souhaits : []).slice(0, 5).map((x) => ({ date: jour((x as Record<string, unknown>)?.date), moment: moment((x as Record<string, unknown>)?.moment) })).filter((x) => x.date && x.moment)
        return souhaits.length ? { ok: true, req: { ...base, souhaits } } : { ok: false, error: 'Notez au moins un souhait de la cliente (jour et moment).' }
      }
      // 15/12/2026 : « heure_calib » = l'horaire donné par le calibreur sur WhatsApp (la pose est calculée à rebours)
      const hCal = typeof o.heure_calib === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(o.heure_calib) ? o.heure_calib : ''
      if (op === 'ajouter') return jour(o.date) && (hCal || moment(o.heure)) ? { ok: true, req: { ...base, date: jour(o.date), ...(hCal ? { heure_calib: hCal } : { heure: moment(o.heure) }), ok: true } } : { ok: false, error: 'Choisissez un jour et une heure.' }
      // 15/12/2026 : « Horaire fixe » : la cliente impose jour et heure → rendez-vous définitif
      if (op === 'fixer') return jour(o.date) && /^([01]\d|2[0-3]):[0-5]\d$/.test(String(o.heure ?? '')) ? { ok: true, req: { ...base, date: jour(o.date), heure: String(o.heure) } } : { ok: false, error: 'Choisissez un jour et une heure.' }
      if (op === 'client' || op === 'calib' || op === 'annuler' || op === 'confirmer') return typeof o.creneau === 'string' && UUID.test(o.creneau) ? { ok: true, req: { ...base, creneau: o.creneau.toLowerCase(), ok: o.ok === true ? true : o.ok === false ? false : null } } : { ok: false, error: 'Créneau introuvable.' }
      return { ok: true, req: base }
    }
    if (o.action === 'calibrage') return o.valeur === 'oui' || o.valeur === 'non' ? { ok: true, req: { action: 'calibrage', token: o.token, session, id, valeur: o.valeur } } : { ok: false, error: 'Répondez oui ou non.' }
    if (o.action === 'circonstances') return typeof o.texte === 'string' ? { ok: true, req: { action: 'circonstances', token: o.token, session, id, texte: o.texte.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, 2000) } } : { ok: false, error: 'Texte invalide.' }
    if (o.action === 'etape') return estEtapeBureau(o.etape) ? { ok: true, req: { action: 'etape', token: o.token, session, id, etape: o.etape } } : { ok: false, error: 'Étape inconnue.' }
    // Rappel du client (SQL 86) : instant ISO, contrôlé à nouveau par validerQuand dans la fonction
    if (o.action === 'rappel') return typeof o.quand === 'string' && o.quand.length <= 40 && Number.isFinite(Date.parse(o.quand)) ? { ok: true, req: { action: 'rappel', token: o.token, session, id, quand: o.quand, prevenir: o.prevenir !== false } } : { ok: false, error: 'Choisissez un jour et une heure.' }
    if (o.action === 'lieu') { const l = typeof o.lieu === 'string' ? o.lieu.replace(/[\u0000-\u001F]/g, '').trim().slice(0, 120) : ''; const ins = typeof o.lieu_insee === 'string' && /^\d[\dAB]\d{3}$/.test(o.lieu_insee) ? o.lieu_insee : null; return !l ? { ok: false, error: 'Indiquez le lieu du sinistre.' } : !lieuOk(l, ins) ? { ok: false, error: LIEU_ERREUR } : { ok: true, req: { action: 'lieu', token: o.token, session, id, lieu: l, lieu_insee: ins } } }
    if (o.action === 'photos_client') {
      const slots = Array.isArray(o.slots) ? [...new Set((o.slots as unknown[]).filter((x): x is string => typeof x === 'string' && x in PHOTOS_DEMANDABLES))] : []
      const note = typeof o.note === 'string' ? o.note.replace(/[\u0000-\u001F]/g, ' ').trim().slice(0, 200) : ''
      return slots.length ? { ok: true, req: { action: 'photos_client', token: o.token, session, id, slots, note } } : { ok: false, error: 'Choisissez au moins une photo à demander.' }
    }
    if (o.action === 'avis') return { ok: true, req: { action: 'avis', token: o.token, session, id } }
    if (o.action === 'pieces') return { ok: true, req: { action: 'pieces', token: o.token, session, id } }
    if (o.action === 'merci') return { ok: true, req: { action: 'merci', token: o.token, session, id } }
    if (o.action === 'facturer') return { ok: true, req: { action: 'facturer', token: o.token, session, id } }
    if (o.action === 'cession') return { ok: true, req: { action: 'cession', token: o.token, session, id, valeur: typeof o.valeur === 'boolean' ? o.valeur : null } }
    // 16/12/2026 : dates souhaitées par la cliente, enregistrées sur le dossier
    if (o.action === 'souhaits') {
      const l = Array.isArray(o.souhaits) ? o.souhaits : []
      const ok = l.slice(0, 12).filter((x): x is { date: string; moment: string } => !!x && typeof x === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(String((x as { date?: unknown }).date)) && /^\d{2}:\d{2}$/.test(String((x as { moment?: unknown }).moment)))
        .map((x) => ({ date: x.date, moment: x.moment }))
      return { ok: true, req: { action: 'souhaits', token: o.token, session, id, souhaits: ok } }
    }
    // 17/12/2026 (Eco Habitat) : pose fixée depuis le CRM (date, heure, poseur ; confirmée d'office) et lien ConstApp
    if (o.action === 'constapp') return { ok: true, req: { action: 'constapp', token: o.token, session, id } }
    if (o.action === 'lien_client') return { ok: true, req: { action: 'lien_client', token: o.token, session, id } }
    if (o.action === 'pose_infos' || o.action === 'pose') {
      const D = (x: unknown) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : null
      const T = (x: unknown) => typeof x === 'string' && /^\d{2}:\d{2}$/.test(x) ? x : null
      const U = (x: unknown) => typeof x === 'string' && UUID.test(x) ? x.toLowerCase() : null
      if (o.action === 'pose_infos') return { ok: true, req: { action: 'pose_infos', token: o.token, session, id, poseur: U(o.poseur), date: D(o.date) } }
      const date = D(o.date), poseur = U(o.poseur)
      if (o.date != null && !date) return { ok: false, error: 'Date de pose invalide.' }
      if (date && !poseur) return { ok: false, error: 'Choisissez le poseur.' }
      return { ok: true, req: { action: 'pose', token: o.token, session, id, date, heure: date ? T(o.heure) : null, fin: date ? T(o.fin) : null, poseur } }
    }
    if (o.action === 'adresse_rdv') {
      const a = typeof o.adresse === 'string' ? o.adresse.replace(/[\u0000-\u001F]/g, ' ').trim().slice(0, 200) : ''
      const n = (x: unknown, m: number) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= m ? x : null
      const lat = n(o.lat, 90), lon = n(o.lon, 180)
      const insee = typeof o.insee === 'string' && /^\d[\dAB]\d{3}$/.test(o.insee) ? o.insee : null
      const commune = typeof o.commune === 'string' ? o.commune.replace(/[\u0000-\u001F]/g, '').trim().slice(0, 80) || null : null
      if (a && a.length < 5) return { ok: false, error: 'Adresse trop courte.' }
      return { ok: true, req: { action: 'adresse_rdv', token: o.token, session, id, adresse: a || null, lat: a ? lat : null, lon: a ? lon : null, insee: a ? insee : null, commune: a ? commune : null } }
    }
    if (o.action === 'cadeau_regle') return typeof o.fait === 'boolean' ? { ok: true, req: { action: 'cadeau_regle', token: o.token, session, id, fait: o.fait } } : { ok: false, error: 'Requête invalide.' }
    if (o.action === 'cadeau') { const fait = typeof o.fait === 'boolean' ? o.fait : null; return o.cadeau === null || o.cadeau === '' ? { ok: true, req: { action: 'cadeau', token: o.token, session, id, cadeau: null, fait } } : typeof o.cadeau === 'string' && /^[a-z0-9_]{2,40}$/.test(o.cadeau) ? { ok: true, req: { action: 'cadeau', token: o.token, session, id, cadeau: o.cadeau, fait } } : { ok: false, error: 'Cadeau inconnu.' } }
    // 09/12/2026 (SQL 143) : rendez-vous de principe (interne) : un instant entre hier et dans 120 jours, ou null pour l'effacer
    if (o.action === 'principe') {
      if (o.quand === null) return { ok: true, req: { action: 'principe', token: o.token, session, id, quand: null } }
      const t = typeof o.quand === 'string' && o.quand.length <= 40 ? Date.parse(o.quand) : NaN
      return Number.isFinite(t) && t > Date.now() - 86400_000 && t < Date.now() + 120 * 86400_000 ? { ok: true, req: { action: 'principe', token: o.token, session, id, quand: new Date(t).toISOString() } } : { ok: false, error: 'Choisissez un jour et une heure.' }
    }
    if (o.action === 'rappel_annuler') return typeof o.rappel === 'string' && UUID.test(o.rappel) ? { ok: true, req: { action: 'rappel_annuler', token: o.token, session, id, rappel: o.rappel.toLowerCase() } } : { ok: false, error: 'Rappel introuvable.' }
    if (o.action === 'fiche' || o.action === 'resume' || o.action === 'messages' || o.action === 'renvoyer') return { ok: true, req: { action: o.action, token: o.token, session, id } }
    if (o.action === 'ecrire') {
      const texte = typeof o.texte === 'string' ? o.texte.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim() : ''
      const pour = o.pour === 'technicien' || o.pour === 'calibreur' || o.pour === 'tous' ? o.pour : 'equipe'
      if (!texte || texte.length > 2000) return { ok: false, error: 'Message vide ou trop long (2 000 caractères).' }
      // 10/12/2026 (SQL 155) : « Programmer » : jour + heure de Paris, contrôlés ici (dans le futur, 90 jours au plus) ; rien = tout de suite
      if (o.envoyer_jour == null && o.envoyer_heure == null) return { ok: true, req: { action: 'ecrire', token: o.token, session, id, texte, pour, envoyer_at: null } }
      const v = validerEnvoi(o.envoyer_jour, o.envoyer_heure)
      return v.ok ? { ok: true, req: { action: 'ecrire', token: o.token, session, id, texte, pour, envoyer_at: v.iso } } : { ok: false, error: v.error }
    }
    if (o.action === 'annuler_message') return typeof o.message === 'number' && Number.isSafeInteger(o.message) && o.message > 0 ? { ok: true, req: { action: 'annuler_message', token: o.token, session, id, message: o.message } } : { ok: false, error: 'Message introuvable.' }
    const m = typeof o.ref === 'string' ? /^(doc|photo):([0-9a-f-]{36})$/i.exec(o.ref) : null
    return m && UUID.test(m[2]!) ? { ok: true, req: { action: 'piece', token: o.token, session, id, ref: { type: m[1]!.toLowerCase() as 'doc' | 'photo', id: m[2]!.toLowerCase() }, apercu: o.apercu === true } } : { ok: false, error: 'Pièce introuvable.' }
  }
  // 01/12/2026 : avis « expert d'assurance » (IA) sur les circonstances, sans dossier (aussi pendant la création)
  if (o.action === 'circonstances_ia') {
    const texte = typeof o.texte === 'string' ? o.texte.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, 1000) : ''
    if (texte.length < CIRCONSTANCES_MIN) return { ok: false, error: 'Écrivez d’abord les circonstances (un mot suffit).' }
    const lieu = typeof o.lieu === 'string' ? o.lieu.trim().slice(0, 120) || null : null
    const elements = Array.isArray(o.elements) ? (o.elements as unknown[]).filter((e): e is string => typeof e === 'string' && ELEMENTS.includes(e)).slice(0, 20) : []
    return { ok: true, req: { action: 'circonstances_ia', token: o.token, session, texte, lieu, elements } }
  }
  if (o.action !== 'create') return { ok: false, error: 'Requête invalide.' }
  const s = (o.saisie && typeof o.saisie === 'object' ? o.saisie : {}) as Record<string, unknown>
  const txt = (k: string, max: number) => (typeof s[k] === 'string' ? (s[k] as string).trim().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').slice(0, max) : '')
  const prenom = txt('prenom', 120), nom = txt('nom', 120), telephone = txt('telephone', 30), email = txt('email', 254).toLowerCase()
  const adresse = txt('adresse', 300), circonstances = txt('circonstances', 1000)
  const elements = Array.isArray(s.elements) ? [...new Set((s.elements as unknown[]).filter((e): e is string => typeof e === 'string' && ELEMENTS.includes(e)))].slice(0, 20) : []
  const dateSin = txt('date_sinistre', 10), dateDecl = txt('date_declaration', 10) || jourParis(now)
  if (!prenom || !nom) return { ok: false, error: 'Indiquez le prénom et le nom du client.' }
  if (!telOk(telephone)) return { ok: false, error: 'Numéro de téléphone invalide (10 chiffres).' }
  if (!EMAIL.test(email)) return { ok: false, error: 'Adresse e-mail invalide.' }
  // CEE (17/12/2026) : commune du logement obligatoire (elle donne la zone du barème) ; plus de date ni de circonstances de sinistre.
  // Les questions de qualification ne bloquent pas : le télépro peut créer le dossier et compléter ensuite.
  if (!txt('lieu', 120)) return { ok: false, error: 'Indiquez la commune du logement.' }
  if (!lieuOk(txt('lieu', 120), txt('lieu_insee', 5))) return { ok: false, error: LIEU_ERREUR }
  const qualif = lireQualif(s.qualif)
  void dateSin; void dateDecl; void ISO; void verifierCirconstances
  const num = (k: string) => (typeof s[k] === 'number' && Number.isFinite(s[k]) ? (s[k] as number) : null)
  const lat = num('lat'), lon = num('lon')
  const geo = adresse && lat != null && lon != null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
  return { ok: true, req: { action: 'create', token: o.token, session, robot: typeof o.site === 'string' && o.site.trim() !== '', saisie: {
    prenom, nom, telephone, email, adresse: adresse || null, lat: geo ? lat : null, lon: geo ? lon : null,
    insee: geo && /^\d[\dAB]\d{3}$/.test(txt('insee', 5)) ? txt('insee', 5) : null, commune: geo ? txt('commune', 120) || null : null,
    elements, vitrage: vitragePrincipal(elements), date_sinistre: '', date_declaration: '', circonstances: circonstances || null,
    lieu: txt('lieu', 120) || null, lieu_insee: /^\d[\dAB]\d{3}$/.test(txt('lieu_insee', 5)) && txt('lieu', 120) ? txt('lieu_insee', 5) : null,
    plaque: plaqueSaisie(txt('plaque', 20)), lead_id: UUID.test(txt('lead_id', 36)) ? txt('lead_id', 36).toLowerCase() : null,
    cle: typeof o.cle === 'string' && UUID.test(o.cle) ? o.cle.toLowerCase() : null,
    qualif, zone: zoneDe(txt('lieu_insee', 5)),
  } } }
}

/** 02/12/2026 : ce que la saisie peut redemander au client (même nom que dans son espace) */
export const PHOTOS_DEMANDABLES: Record<string, string> = {
  cl_carte_grise: 'l’avis d’impôt',
  cl_memo_assurance: 'la taxe foncière',
  cl_identite: 'la carte d’identité',
  cl_bris_1: 'une photo de vos radiateurs',
  cl_bris_2: 'une photo de votre chauffage actuel',
  cl_bris_3: 'une photo de votre ballon d’eau chaude',
}

/** 17/12/2026 (Eco Habitat) : plus de photos du véhicule, seulement les 3 documents */
export const photosDemandables = (_zn: Zone): Record<string, string> => ({ ...PHOTOS_DEMANDABLES })

/** 01/12/2026 : longueur minimale des circonstances (une vraie phrase, pas « bris ») */
// 02/12/2026 : règles partagées (vraies circonstances, lieu = ville ou code postal)
export { CIRCONSTANCES_MIN } from '../_shared/circonstances-regle.ts'

/** 10/12/2026 (SQL 150) : étapes d'un candidat (lead de recrutement) */
export const ETATS_CANDIDAT = ['nouveau', 'appele', 'nrp1', 'nrp2', 'nrp3', 'entretien', 'retenu', 'pas_retenu'] as const
export type EtatCandidat = typeof ETATS_CANDIDAT[number]

/** Statuts d'un lead (SQL 124), même liste que l'app de saisie */
export const ETATS_LEAD = ['nouveau', 'appele', 'nrp1', 'nrp2', 'nrp3', 'nrp4', 'nrp5', 'rappeler', 'reflechit', 'pas_assure', 'deja_fait', 'hors_zone', 'faux_numero', 'pas_interesse', 'dossier'] as const
export type EtatLead = typeof ETATS_LEAD[number]
/** NRP suivant : nouveau → NRP 1 → … → NRP 5 (reste à 5) */
export const nrpSuivant = (e: string): EtatLead => { const m = /^nrp(\d)$/.exec(e); return `nrp${Math.min(5, m ? Number(m[1]) + 1 : 1)}` as EtatLead }

/** Plaque saisie : « ab123cd » → « AB-123-CD » ; autre format gardé en majuscules (12 caractères max) ; vide → null */
export function plaqueSaisie(p: string): string | null {
  const x = p.toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (!x) return null
  const m = /^([A-Z]{2})(\d{3})([A-Z]{2})$/.exec(x)
  return m ? `${m[1]}-${m[2]}-${m[3]}` : x.slice(0, 12)
}

/** Un même client (même téléphone ou même e-mail) peut avoir plusieurs voitures : nombre de dossiers en cours autorisés. Miroir : src/lib/contactTest.ts */
export const MAX_DOSSIERS_CLIENT = 4
/** Contact de test du propriétaire : jamais bloqué comme doublon (même règle que « Nouveau client » du CRM) */
export const contactTest = (tel: string, email: string) => chiffres(tel).replace(/^0/, '33').endsWith('783259157') || /^yaron[e]?[._-]?jami/i.test(email.trim())

/** E-mail au bureau : un dossier vient d'être saisi par le formulaire */
export function mailBureau(o: { numero: string; client: string; telephone: string; email: string; elements: string; dateSinistre: string; envoi: string; crmUrl: string; baseUrl: string }): Mail {
  const rows: [string, string][] = [['Dossier', o.numero], ['Client', o.client], ['Téléphone', o.telephone], ['E-mail', o.email], ['Catégorie de revenus', o.dateSinistre], ['Lien du portail', o.envoi]]
  const text = `Nouveau dossier saisi par le formulaire.\n\n${rows.map(([k, v]) => `${k} : ${v}`).join('\n')}\n\nOuvrir le dossier : ${o.crmUrl}`
  const html = emailLayout({
    baseUrl: o.baseUrl, title: 'Nouveau dossier saisi par le formulaire', preheader: `${o.client} · ${o.numero}`,
    body: `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:15px">${rows.map(([k, v]) => `<tr><td style="padding:6px 0;color:#6b6b72;width:40%">${esc(k)}</td><td style="padding:6px 0;font-weight:600">${esc(v)}</td></tr>`).join('')}</table>`,
    cta: { label: 'Ouvrir le dossier', url: o.crmUrl },
  })
  return { subject: `Nouveau dossier ${o.numero} · ${o.client}`, html, text }
}

/** Date de rappel d'un lead : dans le futur (5 min de marge), au plus 90 jours */
export function verifierRappelLead(x: unknown, now = Date.now()): { ok: true; iso: string } | { ok: false; error: string } {
  const t = typeof x === 'string' && x.length <= 40 ? Date.parse(x) : NaN
  if (!Number.isFinite(t)) return { ok: false, error: 'Choisissez la date et l’heure du rappel.' }
  if (t < now - 5 * 60_000) return { ok: false, error: 'La date du rappel est déjà passée.' }
  if (t > now + 90 * 86400_000) return { ok: false, error: 'Rappel trop lointain (90 jours au plus).' }
  return { ok: true, iso: new Date(t).toISOString() }
}
