// Web app du technicien (/tech/<jeton>), 25/11/2026, SQL 92. Logique pure, testée par vitest.
export const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const MAX_BODY = 6000
// Photos du technicien (28/11/2026, SQL 128), en deux phases, prises UNIQUEMENT avec l'appareil photo dans l'app (jamais la galerie ni un fichier) :
//  Phase 1 · Constat (sans horodatage) : gros plan de l'impact, compteur, face avant plaque visible. Seulement si le client ne les a pas
//            déjà envoyées par son lien (portail : cl_bris_2 gros plan, cl_bris_3, cl_bris_1 plan large).
//  Phase 2 · La pose (horodatée par le serveur + signature) : avant, pendant, après la pose, plaque visible.
export const PHASES_CONSTAT = ['constat_impact', 'constat_compteur', 'constat_plaque'] as const
export const PHASES_POSE = ['avant', 'pendant', 'apres'] as const
// anciennes photos de repère (SQL 129) : plus demandées depuis le 28/11/2026, gardées pour les photos déjà prises
export const PHASES_REPERE = ['repere_trace', 'repere_pose'] as const
// 09/12/2026 (SQL 147) : photo des pièces reçues (facultative, jamais exigée, non horodatée)
export const PHASE_PIECES = 'pieces' as const
// 15/12/2026 (SQL 159) : défauts DÉJÀ présents sur le véhicule, relevés avant la pose (rayures, impacts, bosses, joints…).
// Facultatif (0 à MAX_DEFAUTS photos), horodaté comme la pose, JAMAIS exigé pour terminer la pose ni pour l'appel à facturation.
export const PHASE_DEFAUTS = 'defauts' as const
export const MAX_DEFAUTS = 6
export const MAX_NOTE_DEFAUTS = 300
export const PHASES = [...PHASES_CONSTAT, ...PHASES_POSE, ...PHASES_REPERE, PHASE_PIECES, PHASE_DEFAUTS] as const
export type Phase = (typeof PHASES)[number]
export const estPhase = (x: unknown): x is Phase => typeof x === 'string' && (PHASES as readonly string[]).includes(x)
export const estHorodatee = (p: Phase) => (PHASES_POSE as readonly string[]).includes(p) || (PHASES_REPERE as readonly string[]).includes(p) || p === PHASE_DEFAUTS
export const NOM_PHASE: Record<Phase, string> = {
  // 09/12/2026 : noms neutres (pare-brise, vitre, custode, lunette…) ; l'app affiche la version adaptée (_shared/photos-vitrage.ts)
  constat_impact: 'Gros plan des dégâts', constat_compteur: 'Compteur (kilométrage)', constat_plaque: 'Vue d’ensemble, plaque visible',
  avant: 'Avant la pose', repere_trace: 'Repère : triangle tracé sur le calque', pendant: 'Pendant la pose', repere_pose: 'Repère : calque reposé sur le nouveau pare-brise', apres: 'Après la pose', pieces: 'Pièces reçues',
  defauts: 'Défaut déjà présent avant la pose',
}
/** Note facultative des défauts (une ligne, 300 caractères au plus) ; vide = null */
export function lireNoteDefauts(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const t = v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE_DEFAUTS)
  return t || null
}
/** Photos demandées pour ce dossier (SQL 130) : le constat seulement si le bureau a répondu « Non » (ou rien) à
 *  « Le client a-t-il envoyé toutes les photos ? » ; puis avant / pendant / après. */
export const phasesRequises = (photosClient: string | null | undefined, demandees?: readonly string[] | null): Phase[] =>
  [...(Array.isArray(demandees) ? PHASES_CONSTAT.filter((p) => demandees.includes(p)) : photosClient === 'oui' ? [] : PHASES_CONSTAT), ...PHASES_POSE]
/** Photos du constat que le bureau a choisi de (re)demander au technicien (SQL 132) ; null = automatique */
export function lireDemandees(v: unknown): ((typeof PHASES_CONSTAT)[number])[] | null {
  if (!Array.isArray(v)) return null
  return PHASES_CONSTAT.filter((p) => v.includes(p))
}
/** Photo du client (portail) qui remplace la photo du constat */
export const SLOT_CLIENT: Record<(typeof PHASES_CONSTAT)[number], string> = { constat_impact: 'cl_bris_2', constat_compteur: 'cl_bris_3', constat_plaque: 'cl_bris_1' }
/** Phases faites : photos du technicien + photos du client qui remplacent le constat */
export function phasesFaites(tech: string[], slotsClient: string[], demandees?: readonly string[] | null): Set<Phase> {
  const f = new Set<Phase>(tech.filter(estPhase))
  // une photo redemandée par le bureau (SQL 132) doit être prise par le technicien, même si le client en a envoyé une
  for (const p of PHASES_CONSTAT) if (slotsClient.includes(SLOT_CLIENT[p]) && !demandees?.includes(p)) f.add(p)
  return f
}
/** Statut atteint quand la photo de cette phase arrive */
export const STATUT_PHASE: Partial<Record<Phase, string>> = { avant: 'Avant pose', pendant: 'Pendant pose', apres: 'Posé' }
/** Horodatage : fenêtre entre le jeton du serveur et l'envoi de la photo */
export const HORO_MAX_MS = 20 * 60_000
/** 10/12/2026 (audit) : délai d'ENVOI après le jeton. La photo doit être PRISE dans les 20 min du jeton (HORO_MAX_MS) ; l'envoi peut
 *  attendre le retour du réseau (parking souterrain, zone blanche) jusqu'à 6 h : sinon la photo « avant » était perdue pour de bon
 *  (l'ancien pare-brise déjà déposé, impossible à reprendre). */
export const HORO_ENVOI_MAX_MS = 6 * 3600_000
/** Référence lisible imprimée sur la photo (8 caractères, sans 0/O/1/I) */
export function refLisible(hex: string): string {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let n = BigInt(`0x${hex.slice(0, 16)}`), out = ''
  for (let i = 0; i < 8; i++) { out += A[Number(n % 32n)]; n /= 32n }
  return `${out.slice(0, 4)}-${out.slice(4)}`
}
export const MIN_CRENEAUX = 1   // 1 date obligatoire, 3 au plus (demande du 25/11/2026)
export const MAX_CRENEAUX = 3
/** Le technicien installe l'app : la session dure 30 jours (le code est redemandé ensuite) */
export const SESSION_MS = 30 * 86400_000

export type Requete =
  | { action: 'info'; token: string }
  | { action: 'login'; token: string; code: string }
  | { action: 'liste' | 'config' | 'test'; token: string; session: string }
  | { action: 'abonner'; token: string; session: string; sub: { endpoint: string; p256dh: string; auth: string } }
  | { action: 'fiche'; token: string; session: string; id: string }
  | { action: 'creneaux'; token: string; session: string; id: string; creneaux: string[] }
  | { action: 'photo'; token: string; session: string; id: string; photo: string }
  | { action: 'message'; token: string; session: string; id: string; texte: string }
  | { action: 'prendre'; token: string; session: string; id: string; nom: string }
  | { action: 'lacher'; token: string; session: string; id: string }
  | { action: 'carte_grise'; token: string; session: string; id: string }
  | { action: 'guide'; token: string; session: string; page: number }
  | { action: 'conseil'; token: string; session: string; id: string }
  | { action: 'pieces'; token: string; session: string; id: string }
  | { action: 'defauts'; token: string; session: string; id: string; note: string | null }
  | { action: 'rdv_repondre'; token: string; session: string; id: string; creneau: string; ok: boolean }
  | { action: 'rdv_proposer'; token: string; session: string; id: string; date: string; heure: string }
  | { action: 'colle'; token: string; session: string; id: string; colle: string | null; autre: string | null; pourquoi: string | null; fin: string; delai: number | null }

const PUSH_HOTES = /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|android\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/
const b64u = (v: unknown, min: number, max: number) => typeof v === 'string' && v.length >= min && v.length <= max && /^[A-Za-z0-9_-]+=*$/.test(v)

/** Créneaux proposés : 1 à 3, tous dans le futur (≥ maintenant + 30 min), moins de 60 jours, sans doublon. Renvoie les dates triées. */
export function validerCreneaux(liste: unknown, now = new Date()): { ok: true; creneaux: Date[] } | { ok: false; error: string } {
  if (!Array.isArray(liste)) return { ok: false, error: 'Choisissez vos créneaux.' }
  const vus = new Set<number>(), out: Date[] = []
  for (const x of liste.slice(0, 20)) {
    if (typeof x !== 'string' || x.length > 40) return { ok: false, error: 'Créneau invalide.' }
    const t = Date.parse(x)
    if (!Number.isFinite(t)) return { ok: false, error: 'Créneau invalide.' }
    if (t < now.getTime() + 30 * 60_000) return { ok: false, error: 'Un créneau est déjà passé : choisissez une date à venir.' }
    if (t > now.getTime() + 60 * 86400_000) return { ok: false, error: 'Créneau trop lointain (60 jours au plus).' }
    if (!vus.has(t)) { vus.add(t); out.push(new Date(t)) }
  }
  if (out.length < MIN_CRENEAUX) return { ok: false, error: 'Proposez au moins une date.' }
  if (out.length > MAX_CRENEAUX) return { ok: false, error: `${MAX_CRENEAUX} créneaux au plus.` }
  return { ok: true, creneaux: out.sort((a, b) => a.getTime() - b.getTime()) }
}

export function parseRequete(raw: string, now = new Date()): { ok: true; req: Requete } | { ok: false; error: string } {
  if (raw.length > MAX_BODY) return { ok: false, error: 'Requête trop volumineuse.' }
  let o: Record<string, unknown>
  try { o = JSON.parse(raw) as Record<string, unknown> } catch { return { ok: false, error: 'Requête invalide.' } }
  if (!o || typeof o !== 'object' || typeof o.token !== 'string' || !TOKEN_RE.test(o.token)) return { ok: false, error: 'Lien invalide.' }
  const token = o.token
  if (o.action === 'info') return { ok: true, req: { action: 'info', token } }
  if (o.action === 'login') return typeof o.code === 'string' && /^\d{4}$/.test(o.code.trim()) ? { ok: true, req: { action: 'login', token, code: o.code.trim() } } : { ok: false, error: 'Code incorrect.' }
  const session = typeof o.session === 'string' ? o.session : ''
  if (!session) return { ok: false, error: 'Entrez votre code.' }
  if (o.action === 'liste' || o.action === 'config' || o.action === 'test') return { ok: true, req: { action: o.action, token, session } }
  if (o.action === 'abonner') {
    const s = (o.sub ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
    const endpoint = typeof s.endpoint === 'string' ? s.endpoint : ''
    let hote = ''; try { const u = new URL(endpoint); hote = u.protocol === 'https:' ? u.hostname : '' } catch { /* invalide */ }
    if (!hote || endpoint.length > 1000 || !PUSH_HOTES.test(hote) || !b64u(s.keys?.p256dh, 40, 200) || !b64u(s.keys?.auth, 10, 100)) return { ok: false, error: 'Abonnement invalide.' }
    return { ok: true, req: { action: 'abonner', token, session, sub: { endpoint, p256dh: s.keys!.p256dh as string, auth: s.keys!.auth as string } } }
  }
  // 29/11/2026 : guide d'intervention, une page (1, 2…) à la fois, jamais le PDF
  if (o.action === 'guide') return Number.isInteger(o.page) && (o.page as number) >= 1 && (o.page as number) <= 20 ? { ok: true, req: { action: 'guide', token, session, page: o.page as number } } : { ok: false, error: 'Page introuvable.' }
  if (typeof o.id !== 'string' || !UUID.test(o.id)) return { ok: false, error: 'Intervention introuvable.' }
  const id = o.id.toLowerCase()
  if (o.action === 'fiche') return { ok: true, req: { action: 'fiche', token, session, id } }
  if (o.action === 'conseil') return { ok: true, req: { action: 'conseil', token, session, id } }
  if (o.action === 'pieces') return { ok: true, req: { action: 'pieces', token, session, id } }
  // SQL 159 : fin de l'étape « défauts » (photos prises ou « Aucun défaut / Passer »), avec la note facultative
  if (o.action === 'defauts') return { ok: true, req: { action: 'defauts', token, session, id, note: lireNoteDefauts(o.note) } }
  // SQL 148 : moteur de rendez-vous. id = le dossier (technicien) ou la mission (calibreur)
  if (o.action === 'rdv_repondre') return typeof o.creneau === 'string' && UUID.test(o.creneau) && typeof o.ok === 'boolean' ? { ok: true, req: { action: 'rdv_repondre', token, session, id, creneau: o.creneau.toLowerCase(), ok: o.ok } } : { ok: false, error: 'Requête invalide.' }
  if (o.action === 'rdv_proposer') return typeof o.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.date) && typeof o.heure === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(o.heure) ? { ok: true, req: { action: 'rdv_proposer', token, session, id, date: o.date, heure: o.heure } } : { ok: false, error: 'Choisissez un jour et une heure.' }   // SQL 147 : « J'ai bien reçu les pièces »
  if (o.action === 'colle') {   // SQL 146 : colle réellement utilisée (libre), heure de fin de pose (HH:MM, Paris)
    const colle = typeof o.colle === 'string' && UUID.test(o.colle) ? o.colle.toLowerCase() : null
    const txt = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null)
    const fin = typeof o.fin === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(o.fin) ? o.fin : ''
    const delai = Number.isInteger(o.delai) && (o.delai as number) >= 0 && (o.delai as number) <= 2880 ? (o.delai as number) : null
    if (!fin) return { ok: false, error: 'Indiquez l’heure de fin de pose.' }
    return { ok: true, req: { action: 'colle', token, session, id, colle, autre: colle ? null : txt(o.autre, 120), pourquoi: txt(o.pourquoi, 300), fin, delai } }
  }
  if (o.action === 'photo') return typeof o.photo === 'string' && UUID.test(o.photo) ? { ok: true, req: { action: 'photo', token, session, id, photo: o.photo.toLowerCase() } } : { ok: false, error: 'Photo introuvable.' }
  if (o.action === 'prendre') {   // calibreur : « Je la prends » (id = la mission), avec son prénom
    const nom = typeof o.nom === 'string' ? o.nom.replace(/\s+/g, ' ').trim().slice(0, 40) : ''
    return nom ? { ok: true, req: { action: 'prendre', token, session, id, nom } } : { ok: false, error: 'Indiquez votre prénom.' }
  }
  if (o.action === 'lacher') return { ok: true, req: { action: 'lacher', token, session, id } }
  if (o.action === 'carte_grise') return { ok: true, req: { action: 'carte_grise', token, session, id } }   // calibreur : l’avis d’impôt du véhicule (id = la mission)
  if (o.action === 'message') {
    const texte = typeof o.texte === 'string' ? o.texte.trim() : ''
    return texte && texte.length <= 2000 ? { ok: true, req: { action: 'message', token, session, id, texte } } : { ok: false, error: 'Message vide ou trop long.' }
  }
  if (o.action === 'creneaux') {
    const v = validerCreneaux(o.creneaux, now)
    return v.ok ? { ok: true, req: { action: 'creneaux', token, session, id, creneaux: v.creneaux.map((d) => d.toISOString()) } } : v
  }
  return { ok: false, error: 'Requête invalide.' }
}

// ===== Session : « <contact>.<expiration ms>.<signature> », signée avec le secret du serveur ET l'empreinte du lien :
// renvoyer un nouveau lien au technicien ferme toutes les sessions de l'ancien. =====
const b64url = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export async function signe(secret: string, msg: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg))))
}
export async function creerSession(secret: string, contact: string, tokenHash: string, now = Date.now()): Promise<{ session: string; exp: number }> {
  const exp = now + SESSION_MS
  return { session: `${exp}.${await signe(secret, `tech:${contact}:${tokenHash}:${exp}`)}`, exp }
}
export async function sessionValide(secret: string, contact: string, tokenHash: string, session: string, now = Date.now()): Promise<boolean> {
  const m = /^(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(session)
  if (!m) return false
  const exp = Number(m[1])
  if (!(exp > now && exp <= now + SESSION_MS)) return false
  const attendu = await signe(secret, `tech:${contact}:${tokenHash}:${exp}`)
  let x = 0; for (let i = 0; i < attendu.length; i++) x |= attendu.charCodeAt(i) ^ m[2]!.charCodeAt(i)
  return x === 0
}

// ===== Textes =====
const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', ...o })
/** « mardi 2 décembre à 9 h 30 » (heure de Paris) */
export function quandFr(d: Date): string {
  const j = fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(d)
  const [h, m] = fmt({ hour: '2-digit', minute: '2-digit', hour12: false }).format(d).split(':')
  return `${j} à ${Number(h)} h${m === '00' ? '' : ` ${m}`}`
}
export interface Resume { ville: string | null; vitrage: string | null; client: string | null }
const VITRAGE: Record<string, string> = { pare_brise: 'pare-brise', lunette_arriere: 'lunette arrière', vitre_laterale: 'vitre latérale', toit: 'toit vitré',
  vitre_avant_gauche: 'vitre avant gauche', vitre_avant_droite: 'vitre avant droite', vitre_arriere_gauche: 'vitre arrière gauche', vitre_arriere_droite: 'vitre arrière droite' }
export const nomVitrage = (v: string | null | undefined) => (v ? VITRAGE[v] ?? v.replace(/_/g, ' ') : '')
const morceaux = (r: Resume) => [r.client, r.ville, nomVitrage(r.vitrage)].filter(Boolean).join(' · ')
export function texteNouvelle(r: Resume): { titre: string; corps: string } {
  return { titre: 'Nouvelle intervention', corps: `${morceaux(r) || 'Un nouveau client'}\nProposez vos disponibilités (jusqu’à 3 dates).` }
}
export function texteConfirmee(r: Resume, debut: Date): { titre: string; corps: string } {
  return { titre: 'Intervention confirmée', corps: `Le ${quandFr(debut)}\n${morceaux(r)}` }
}
export function texteRedemande(r: Resume, note: string): { titre: string; corps: string } {
  return { titre: 'Autres dates demandées', corps: `${morceaux(r) || 'Votre client'}\n${note}` }
}
export function smsCalibreur(quoi: 'lien' | 'nouvelle', o: { lien: string; code?: string; quand?: string | null; plaque?: string | null; client?: string | null }): string {
  if (quoi === 'lien') return `Eco Habitat : votre application calibreur est prete. ${o.lien} - code ${o.code}. iPhone : ouvrez avec Safari, Partager > Sur l'ecran d'accueil. Android : menu > Installer l'application. Puis Activer les notifications. Details par e-mail.`
  // 09/12/2026 (demande du propriétaire) : alerte claire, la confirmation se fait depuis l'e-mail (bouton) ou l'app
  return `Eco Habitat : ATTENTION, nouvelle intervention, calibrage a faire${o.quand ? ` le ${o.quand}` : ''}${o.plaque ? ` (${o.plaque})` : ''}. ${o.quand ? 'Details' : 'Indiquez vos disponibilites'} dans votre boite mail ou votre app : ${o.lien}`
}
export function smsTechnicien(quoi: 'nouvelle' | 'confirmee' | 'lien' | 'redemande', o: { lien: string; code?: string; resume?: Resume; debut?: Date }): string {
  if (quoi === 'lien') return `Eco Habitat : votre app technicien ${o.lien} - code ${o.code}. Ajoutez-la sur l'ecran d'accueil pour recevoir les interventions.`
  const r = o.resume ? morceaux(o.resume) : ''
  if (quoi === 'nouvelle') return `Eco Habitat : nouvelle intervention${r ? ` (${r})` : ''}. Proposez vos dates : ${o.lien}`
  if (quoi === 'redemande') return `Eco Habitat : le client n'est pas disponible${r ? ` (${r})` : ''}. Proposez d'autres dates : ${o.lien}`
  return `Eco Habitat : intervention confirmee le ${o.debut ? quandFr(o.debut) : ''}${r ? ` (${r})` : ''}. ${o.lien}`
}

/** Jeton d'horodatage donné par le serveur juste avant la photo (phase 2) : heure du serveur + signature */
export async function jetonHorodatage(secret: string, dossier: string, phase: Phase, t: string): Promise<string> {
  return await signe(secret, `horo:${dossier}:${phase}:${t}`)
}
/** Vérifie le jeton et l'heure de prise : prise après le jeton, dans les 20 minutes, jamais dans le futur */
export async function horodatageValide(secret: string, dossier: string, phase: Phase, t: string, sig: string, pris: string, now = Date.now()): Promise<boolean> {
  const ti = Date.parse(t), pi = Date.parse(pris)
  if (!Number.isFinite(ti) || !Number.isFinite(pi)) return false
  // 10/12/2026 (audit) : l'heure de PRISE (pris) doit suivre le jeton de 20 min au plus ; l'envoi, lui, peut venir plus tard (réseau revenu)
  if (pi < ti - 1000 || pi > now + 60_000 || pi - ti > HORO_MAX_MS || now - ti > HORO_ENVOI_MAX_MS) return false
  const attendu = await jetonHorodatage(secret, dossier, phase, t)
  if (attendu.length !== sig.length) return false
  let x = 0; for (let i = 0; i < attendu.length; i++) x |= attendu.charCodeAt(i) ^ sig.charCodeAt(i)
  return x === 0
}

// ===== 30/11/2026 : après la pose (ou dossier annulé), plus d'envoi au technicien, de planification ni de relance de pose =====
export const STATUTS_APRES_POSE = ['Posé', 'Clos', 'Facturé', 'Payé'] as const
export const ETAPES_APRES_POSE = ['intervention_terminee', 'attente_facturation', 'termine_paye'] as const
export interface EtatPose { statut?: string | null; etape_bureau?: string | null; tech_done_at?: string | null }
/** L'intervention est faite : statut Posé (ou après), étape « terminée » / « attente facturation », ou toutes les photos de pose reçues */
export const poseFaite = (d: EtatPose): boolean =>
  !!d.tech_done_at || (STATUTS_APRES_POSE as readonly string[]).includes(d.statut ?? '') || (ETAPES_APRES_POSE as readonly string[]).includes(d.etape_bureau ?? '')
// ===== 01/12/2026 (SQL 133) : pose suspendue par le bureau, avec la raison ; le technicien est prévenu =====
export const RAISONS_SUSPENSION = {
  client_refuse: 'Le client ne veut pas / refuse',
  client_absent: 'Client absent',
  rupture_piece: 'Pièce en rupture / pas livrée',
  meteo: 'Météo',
  autre: 'Autre raison',
} as const
export type RaisonSuspension = keyof typeof RAISONS_SUSPENSION
export const estRaisonSuspension = (x: unknown): x is RaisonSuspension => typeof x === 'string' && Object.prototype.hasOwnProperty.call(RAISONS_SUSPENSION, x)

/** Raison du blocage des actions technicien (envoi, créneaux, date, retrait, photos du constat), ou null si autorisé */
export function blocageTech(d: EtatPose): string | null {
  if (d.statut === 'Annulé') return 'Dossier annulé : aucune action technicien.'
  if (poseFaite(d)) return 'Intervention déjà faite : plus d’envoi au technicien ni de planification.'
  return null
}
