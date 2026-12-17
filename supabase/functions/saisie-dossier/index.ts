// Formulaire public de saisie d'un dossier (/saisie/<jeton>), 23/11/2026. Sans compte : le jeton secret SAISIE_TOKEN fait foi.
// À l'envoi : contrôle du doublon (même téléphone ou e-mail qu'un dossier en cours), création du dossier, puis envoi automatique du lien
// du portail au client par e-mail ET SMS (même lien unique, gardé chiffré, que l'envoi du CRM), et un e-mail au bureau.
// Protections : origine limitée au site, limitation de fréquence (empreinte d'IP, global), champ leurre anti-robot, validation stricte.
// Accès : le lien secret PUIS le code SAISIE_CODE (session signée de 2 heures). Avec la session : créer un dossier, chercher parmi
// tous les dossiers, ouvrir la fiche d'un client.
// Secrets : SAISIE_TOKEN, SAISIE_CODE, VAPID_PUBLIC_KEY, PORTAL_BASE_URL, PORTAL_RATE_SALT, DOC_ENCRYPTION_KEYS, BREVO_*, ALLMYSMS_*, LEAD_NOTIFY_EMAIL.
// Aucune donnée personnelle dans les journaux.
import { CATEGORIE_LABEL, resume as resumeCee } from '../_shared/cee.ts'
import { AVIS_GOOGLE, mailAvis } from '../_shared/cadeau-client.ts'
import { lireAvis, requeteAvis } from '../_shared/circonstances-ia.ts'
import { LIEU_ERREUR, lieuOk, verifierCirconstances } from '../_shared/circonstances-regle.ts'
import { ipKey } from '../client-portal/lib.ts'
import { brevoEmailPayload, buildEmail, buildSms, normalizePhone, portalLink } from '../send-client-link/lib.ts'
import { sendAllMySms, smsConfig, STOP_MENTION } from '../_shared/sms.ts'
import { appelRingover } from '../_shared/ringover-appel.ts'
import { decryptBytes, encryptBytes, parseKeyRing } from '../_shared/crypto.ts'
import { generateToken, sha256Hex } from '../_shared/token.ts'
import { alerteTest, pousserBureau } from '../_shared/alerte-saisie.ts'
import { dossiersEnAttente } from '../_shared/notifs-saisie.ts'
import { complet, precomplet } from '../_shared/notifs-saisie-texte.ts'
import { versLigneCalibrage, versLigneSuspendue } from '../_shared/agenda-suspendue.ts'
import { annulerRappel, confirmerRappelLead, listerRappels, programmerRappel } from '../_shared/rappel.ts'
import { validerQuand } from '../_shared/rappel-temps.ts'
import { deposerPiece, estSlotDepot, lireCorps, lirePieceDeposee } from '../_shared/depot-piece.ts'
import { habiller, type TypeAlerte } from '../_shared/alerte-texte.ts'
import { contactTest, creerSession, mailBureau, MAX_DOSSIERS_CLIENT, parseRequete, PLAFOND_IP_HEURE, PHOTOS_DEMANDABLES, photosDemandables, sessionValide, nrpSuivant } from './lib.ts'
import { zoneDossier } from '../_shared/photos-vitrage.ts'
import { destinataires } from '../_shared/messages-programmes.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const origin = () => { try { return new URL(env('PORTAL_BASE_URL')).origin } catch { return '' } }
const allowed = (): string[] => {
  const o = origin(); if (!o) return []
  const u = new URL(o), h = u.hostname
  // + l'aperçu local du propriétaire (26/11/2026 : ouvrir l'app de saisie en localhost ; le lien secret et le code restent exigés)
  return [o, `${u.protocol}//${h.startsWith('www.') ? h.slice(4) : 'www.' + h}${u.port ? ':' + u.port : ''}`, 'http://localhost:5391', 'http://127.0.0.1:5391']
}
const cors = (req: Request): Record<string, string> => {
  const o = req.headers.get('origin') ?? ''
  const base: Record<string, string> = { 'Access-Control-Allow-Headers': 'content-type, x-saisie-jeton, x-saisie-session', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Max-Age': '86400', Vary: 'Origin' }
  return o && allowed().includes(o) ? { ...base, 'Access-Control-Allow-Origin': o } : base
}
const json = (req: Request, status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })
/** Comparaison à temps constant (le jeton ne se devine pas caractère par caractère) */
// 16/12/2026 (SQL 167) : liens de saisie nominatifs (table saisie_acces) : mêmes droits que le lien principal, même code SAISIE_CODE,
// seul le menu change (vues). La session est signée avec le jeton du lien : couper un lien (actif = false) ferme ses sessions.
type LienSaisie = { nom: string | null; vues: string[] | null; code: string | null }   // code null = SAISIE_CODE
const liensCache = new Map<string, { l: LienSaisie | null; t: number }>()
async function lireLien(tok: string, secret: string, url: string, H: Record<string, string>): Promise<LienSaisie | null> {
  if (egal(tok, secret)) return { nom: null, vues: null, code: null }
  if (!/^[A-Za-z0-9_-]{24,64}$/.test(tok)) return null
  const c = liensCache.get(tok)
  if (c && Date.now() - c.t < 60_000) return c.l
  const r = await fetch(`${url}/rest/v1/saisie_acces?jeton=eq.${tok}&actif=eq.true&select=nom,vues,code&limit=1`, { headers: H }).catch(() => null)
  const l = r?.ok ? (((await r.json()) as LienSaisie[])[0] ?? null) : null
  liensCache.set(tok, { l, t: Date.now() })
  return l
}
const egal = (a: string, b: string) => { if (a.length !== b.length) return false; let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0 }
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u))
const unb64 = (x: string) => Uint8Array.from(atob(x), (c) => c.charCodeAt(0))
const TTL_JOURS = 90
/** Suite du travail APRÈS la réponse (envois d'e-mails et de SMS) : l'écran n'attend pas. Sans EdgeRuntime (tests), la promesse court quand même. */
const apres = (p: Promise<unknown>) => { const q = p.catch(() => console.log(JSON.stringify({ erreur: 'saisie-apres' }))); (globalThis as unknown as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(q) }

// 15/12/2026 (latence) : actions de lecture (session exigée), sans plafond par IP
const LECTURES = new Set(['fiche', 'pieces', 'piece', 'messages', 'alertes', 'conversations', 'liste', 'leads', 'agenda', 'stats', 'stats_completes', 'leads_jour', 'leads_stats', 'pieces_etat', 'cession', 'config', 'info'])

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) })
  if (req.method !== 'POST') return json(req, 405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), svc = env('SUPABASE_SERVICE_ROLE_KEY'), salt = env('PORTAL_RATE_SALT'), secret = env('SAISIE_TOKEN')
  if (!url || !svc || !salt || !secret || !origin()) return json(req, 503, { error: 'Service non configuré.' })
  const o = req.headers.get('origin')
  if (o && !allowed().includes(o)) return json(req, 403, { error: 'Origine non autorisée.' })
  const H = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
  const rpc = async <T,>(fn: string, args: Record<string, unknown>): Promise<T> => {
    const r = await fetch(`${url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: H, body: JSON.stringify(args) })
    if (!r.ok) throw new Error(`rpc ${fn} ${r.status}`)
    const t = await r.text(); return (t ? JSON.parse(t) : null) as T
  }
  const hit = (bucket: string, limit: number, window: number) => rpc<boolean>('portal_hit', { p_bucket: bucket, p_limit: limit, p_window_s: window })

  /** Le lien du portail (UN seul par dossier, gardé chiffré) envoyé au client par e-mail ET SMS. Réutilise le lien actif (prolongé de 90 jours),
   *  sinon en crée un. Renvoie le canal (« email+sms », « email », « sms » ou « non envoyé »). Un échec d'envoi ne lève jamais d'erreur. */
  // 17/12/2026 (Eco Habitat) : le lien du client, créé (ou repris s'il est encore valable) SANS l'envoyer : à copier dans WhatsApp / SMS
  async function lienClient(dossierId: string): Promise<string> {
    const base = env('PORTAL_BASE_URL').replace(/\/+$/, '')
    const ring = parseKeyRing(env('DOC_ENCRYPTION_KEYS'), env('DOC_ENCRYPTION_KEY'))
    const expires = new Date(Date.now() + TTL_JOURS * 86400_000)
    let token = '', tokId = ''
    const act = ring ? await fetch(`${url}/rest/v1/client_tokens?dossier_id=eq.${dossierId}&kind=eq.portail&revoked_at=is.null&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&token_chiffre=not.is.null&select=id,token_chiffre&order=created_at.desc&limit=1`, { headers: H }) : null
    const row = act?.ok ? ((await act.json()) as { id: string; token_chiffre: string }[])[0] : undefined
    if (row && ring) {
      try { token = new TextDecoder().decode(await decryptBytes(ring, unb64(row.token_chiffre), `portail:${row.id}`)); tokId = row.id } catch { /* illisible : nouveau lien */ }
    }
    if (tokId) await fetch(`${url}/rest/v1/client_tokens?id=eq.${tokId}`, { method: 'PATCH', headers: H, body: JSON.stringify({ expires_at: expires.toISOString() }) })
    else {
      token = generateToken()
      const tr = await fetch(`${url}/rest/v1/client_tokens`, { method: 'POST', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify({ dossier_id: dossierId, token_hash: await sha256Hex(token), expires_at: expires.toISOString(), kind: 'portail' }) })
      const tok = tr.ok ? ((await tr.json()) as { id: string }[])[0] : undefined
      if (!tok) throw new Error('jeton')
      tokId = tok.id
      if (ring) await fetch(`${url}/rest/v1/client_tokens?id=eq.${tokId}`, { method: 'PATCH', headers: H, body: JSON.stringify({ token_chiffre: b64(await encryptBytes(ring, new TextEncoder().encode(token), `portail:${tokId}`)) }) })
    }
    const link = portalLink(base, token)
    return link
  }
  async function envoyerLien(dossierId: string, prenom: string, email: string | null, telephone: string | null, demande?: { message: string; sms: string }): Promise<string> {
    const base = env('PORTAL_BASE_URL').replace(/\/+$/, ''), bkey = env('BREVO_API_KEY'), sender = env('BREVO_SENDER_EMAIL'), senderName = env('BREVO_SENDER_NAME') || 'Eco Habitat'
    const ring = parseKeyRing(env('DOC_ENCRYPTION_KEYS'), env('DOC_ENCRYPTION_KEY'))
    try {
      const expires = new Date(Date.now() + TTL_JOURS * 86400_000)
      let token = '', tokId = ''
      const act = ring ? await fetch(`${url}/rest/v1/client_tokens?dossier_id=eq.${dossierId}&kind=eq.portail&revoked_at=is.null&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&token_chiffre=not.is.null&select=id,token_chiffre&order=created_at.desc&limit=1`, { headers: H }) : null
      const row = act?.ok ? ((await act.json()) as { id: string; token_chiffre: string }[])[0] : undefined
      if (row && ring) {
        try { token = new TextDecoder().decode(await decryptBytes(ring, unb64(row.token_chiffre), `portail:${row.id}`)); tokId = row.id } catch { /* illisible : nouveau lien */ }
      }
      if (tokId) await fetch(`${url}/rest/v1/client_tokens?id=eq.${tokId}`, { method: 'PATCH', headers: H, body: JSON.stringify({ expires_at: expires.toISOString() }) })
      else {
        token = generateToken()
        const tr = await fetch(`${url}/rest/v1/client_tokens`, { method: 'POST', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify({ dossier_id: dossierId, token_hash: await sha256Hex(token), expires_at: expires.toISOString(), kind: 'portail' }) })
        const tok = tr.ok ? ((await tr.json()) as { id: string }[])[0] : undefined
        if (!tok) throw new Error('jeton')
        tokId = tok.id
        if (ring) await fetch(`${url}/rest/v1/client_tokens?id=eq.${tokId}`, { method: 'PATCH', headers: H, body: JSON.stringify({ token_chiffre: b64(await encryptBytes(ring, new TextEncoder().encode(token), `portail:${tokId}`)) }) })
      }
      const link = portalLink(base, token)
      // 09/12/2026 : « une photo de … en entier » suit les éléments cochés
      const zr = demande ? null : await fetch(`${url}/rest/v1/dossiers?id=eq.${dossierId}&select=vitrage,elements_endommages`, { headers: H }).catch(() => null)
      const zone = zoneDossier((zr?.ok ? ((await zr.json()) as { vitrage: string | null; elements_endommages: string[] | null }[])[0] : undefined) ?? {})
      const smsCfg = smsConfig(env), tel = telephone ? normalizePhone(telephone) : null
      // e-mail et SMS partent EN MÊME TEMPS
      const [mailOk, smsOk] = await Promise.all([
        bkey && sender && email
          ? fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': bkey, 'Content-Type': 'application/json', accept: 'application/json' },
              body: JSON.stringify(brevoEmailPayload({ senderName, senderEmail: sender, to: email, toName: prenom, mail: buildEmail({ prenom, link, expires, baseUrl: base, zone, ...(demande ? { motif: 'refaire' as const, message: demande.message } : {}) }) })) })
              .then((m) => { if (!m.ok) console.log(JSON.stringify({ erreur: 'saisie-brevo', status: m.status })); return m.ok }).catch(() => false)
          : false,
        smsCfg && tel ? sendAllMySms(smsCfg, tel, demande ? `${demande.sms} ${link} ${STOP_MENTION}` : buildSms({ link })).catch(() => false) : false,
      ])
      if (!mailOk && !smsOk) return 'non envoyé'
      const canal = mailOk && smsOk ? 'email+sms' : mailOk ? 'email' : 'sms'
      await fetch(`${url}/rest/v1/client_tokens?id=eq.${tokId}`, { method: 'PATCH', headers: H, body: JSON.stringify({ sent_at: new Date().toISOString(), sent_channel: canal }) })
      return canal
    } catch { console.log(JSON.stringify({ erreur: 'saisie-lien' })); return 'non envoyé' }
  }

  try {
    const ip = await ipKey(req.headers.get('x-forwarded-for'), salt)
    // 11/12/2026 : 60 → PLAFOND_IP_HEURE (lib.ts) : 60 par heure était dépassé en usage normal (« Trop de demandes », app figée)
    // 15/12/2026 (latence) : le plafond par adresse IP (une écriture en base, sur la même ligne pour tout le bureau) n'est plus attendu
    // avant les LECTURES (fiche, pièces, messages, alertes, listes…) : elles exigent déjà une session valide. Il reste pour le reste.
    const plafondIp = async () => (await hit(`saisie-ip:${ip}`, PLAFOND_IP_HEURE, 3600)) ? null : json(req, 429, { error: 'Trop de demandes. Réessayez dans quelques minutes.' })
    const sp = new URL(req.url).searchParams
    if (sp.has('depot') || sp.has('doc')) { const r = await plafondIp(); if (r) return r }
    // Dépôt d'une pièce par le bureau (POST binaire, ?depot=<pièce>&id=<dossier>) : jeton et session dans les en-têtes, jamais dans l'adresse
    const depot = new URL(req.url).searchParams
    if (depot.has('depot')) {
      const slot = depot.get('depot') ?? '', id = depot.get('id') ?? '', type = req.headers.get('content-type') ?? ''
      const jetD = req.headers.get('x-saisie-jeton') ?? '', lienD = await lireLien(jetD, secret, url, H)
      if (!lienD) {
        if (!(await hit(`saisie-bad:${ip}`, 10, 3600))) return json(req, 429, { error: 'Trop de demandes. Réessayez dans quelques minutes.' })
        return json(req, 404, { error: 'Ce lien n’est plus valable.' })
      }
      const codeD = lienD.code || env('SAISIE_CODE')
      if (!codeD) return json(req, 503, { error: 'Service non configuré.' })
      if (!(await sessionValide(`${jetD}:${codeD}`, req.headers.get('x-saisie-session') ?? ''))) return json(req, 401, { error: 'Entrez le code d’accès.', session: false })
      if (!estSlotDepot(slot) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return json(req, 400, { error: 'Requête invalide.' })
      if (!(await hit(`saisie-depot:${ip}`, 60, 3600))) return json(req, 429, { error: 'Trop de fichiers envoyés. Réessayez plus tard.' })
      const a = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}&purged_at=is.null&select=id&limit=1`, { headers: H })
      if (!a.ok || ((await a.json()) as unknown[]).length !== 1) return json(req, 404, { error: 'Dossier introuvable.' })
      const bytes = await lireCorps(req)
      if (!bytes) return json(req, 413, { error: 'Fichier trop volumineux (8 Mo maximum).' })
      const c = { url, H, ring: parseKeyRing(env('DOC_ENCRYPTION_KEYS'), env('DOC_ENCRYPTION_KEY')) }
      const r = await deposerPiece(c, id, slot, type, bytes)
      if (!r.ok) return json(req, r.status, { error: r.error })
      ;(globalThis as unknown as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(lirePieceDeposee(c, env('OPENAI_API_KEY'), env('OPENAI_MODEL'), id, slot, type, bytes))
      return json(req, 200, { ok: true })
    }
    // 15/12/2026 : document déposé par la saisie (POST binaire, ?doc=cession|cadeau&id=<dossier>) : cession de créance signée, facture du cadeau.
    // PDF / JPEG / PNG, rangé dans les documents du dossier (dossier-docs, en clair comme ceux du CRM).
    if (depot.has('doc')) {
      const quoi = depot.get('doc') ?? '', id = (depot.get('id') ?? '').toLowerCase()
      const jetD = req.headers.get('x-saisie-jeton') ?? '', lienD = await lireLien(jetD, secret, url, H)
      if (!lienD) return json(req, 404, { error: 'Ce lien n’est plus valable.' })
      const codeD = lienD.code || env('SAISIE_CODE')
      if (!codeD || !(await sessionValide(`${jetD}:${codeD}`, req.headers.get('x-saisie-session') ?? ''))) return json(req, 401, { error: 'Entrez le code d’accès.', session: false })
      if ((quoi !== 'cession' && quoi !== 'cadeau') || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) return json(req, 400, { error: 'Requête invalide.' })
      if (!(await hit(`saisie-doc:${ip}`, 30, 3600))) return json(req, 429, { error: 'Trop de fichiers envoyés. Réessayez plus tard.' })
      const a = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}&purged_at=is.null&select=id&limit=1`, { headers: H })
      if (!a.ok || ((await a.json()) as unknown[]).length !== 1) return json(req, 404, { error: 'Dossier introuvable.' })
      const bytes = await lireCorps(req)
      if (!bytes) return json(req, 413, { error: 'Fichier trop volumineux (8 Mo maximum).' })
      const pdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46
      const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
      const jpg = bytes[0] === 0xff && bytes[1] === 0xd8
      if (!pdf && !png && !jpg) return json(req, 415, { error: 'Envoyez un PDF ou une photo (JPEG, PNG).' })
      const ext = pdf ? 'pdf' : png ? 'png' : 'jpg', mime = pdf ? 'application/pdf' : png ? 'image/png' : 'image/jpeg'
      const did = crypto.randomUUID(), path = `${id}/${did}.${ext}`
      const up = await fetch(`${url}/storage/v1/object/dossier-docs/${path}`, { method: 'POST', headers: { ...H, 'Content-Type': mime, 'x-upsert': 'false' }, body: new Uint8Array(bytes).buffer as ArrayBuffer })
      if (!up.ok) return json(req, 502, { error: 'Envoi impossible. Réessayez.' })
      const empreinte = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes).buffer as ArrayBuffer))).map((b) => b.toString(16).padStart(2, '0')).join('')
      const ins = await fetch(`${url}/rest/v1/dossier_documents`, { method: 'POST', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ id: did, dossier_id: id, kind: quoi === 'cession' ? 'cession' : 'autre', source: 'autre',
        label: quoi === 'cession' ? 'Cession de créance signée (saisie)' : 'Facture du cadeau (saisie)', path, sha256: empreinte, mime, size: bytes.length }) })
      if (!ins.ok) { await fetch(`${url}/storage/v1/object/dossier-docs/${path}`, { method: 'DELETE', headers: H }).catch(() => undefined); return json(req, 502, { error: 'Envoi impossible. Réessayez.' }) }
      if (quoi === 'cession') await fetch(`${url}/rest/v1/dossiers?id=eq.${id}&or=(cession_signee.is.null,cession_signee.eq.false)`, { method: 'PATCH', headers: H, body: JSON.stringify({ cession_signee: true, cession_signee_at: new Date().toISOString(), cession_signee_par: 'Saisie' }) }).catch(() => undefined)
      return json(req, 200, { ok: true })
    }
    const p = parseRequete(await req.text())
    if (!p.ok) return json(req, 400, { error: p.error })
    if (!(LECTURES.has(p.req.action) && typeof (p.req as { session?: unknown }).session === 'string' && (p.req as { session: string }).session)) { const r = await plafondIp(); if (r) return r }
    if (p.req.action === 'acces') {
      // Le code est alors la seule protection : 5 essais par appareil et par quart d'heure, 20 par appareil et par jour.
      // 10/12/2026 (audit) : plus de plafond COMMUN à tous (100 par jour) : une seule adresse pouvait le remplir en ~5 h et bloquer la
      // connexion de tout le bureau jusqu'à minuit. À la place : au-delà de 30 codes faux dans la journée (tous appareils confondus),
      // le propriétaire est alerté (une fois par jour) ; un code plus long (6 à 8 chiffres, secret SAISIE_CODE) rend la devinette inutile.
      if (!(await hit(`saisie-acces:${ip}`, 5, 900)) || !(await hit(`saisie-acces-jour:${ip}`, 20, 86400))) return json(req, 429, { error: 'Trop d’essais. Réessayez plus tard.' })
      const code = env('SAISIE_CODE')
      if (!code) return json(req, 503, { error: 'Service non configuré.' })
      // 16/12/2026 (SQL 168) : chaque lien nominatif a son code ; le code tapé ouvre le lien qui lui correspond
      if (!egal(p.req.code, code) && /^\d{4,8}$/.test(p.req.code)) {
        const r = await fetch(`${url}/rest/v1/saisie_acces?code=eq.${p.req.code}&actif=eq.true&select=jeton&limit=1`, { headers: H }).catch(() => null)
        const j = r?.ok ? ((await r.json()) as { jeton: string }[])[0]?.jeton : undefined
        if (j) return json(req, 200, { jeton: j, ...(await creerSession(`${j}:${p.req.code}`)) })
      }
      if (!egal(p.req.code, code)) {
        if (!(await hit('saisie-acces-echecs', 30, 86400)) && (await hit('saisie-acces-alerte', 1, 86400)))
          await pousserBureau(env, url, H, { titre: '⚠️ Code d’accès de la saisie : essais suspects', corps: 'Plus de 30 codes faux aujourd’hui sur le lien de saisie. Changez le code (6 à 8 chiffres) si ce n’est pas vous.', tag: 'saisie-acces-alerte', crm: '/crm' }).catch(() => 0)
        return json(req, 401, { error: 'Code incorrect.' })
      }
      return json(req, 200, { jeton: secret, ...(await creerSession(`${secret}:${code}`)) })
    }
    const lien = await lireLien(p.req.token, secret, url, H)
    const lienAcces = lien   // 17/12/2026 : nom distinct (un « let lien » local plus bas masque celui-ci)
    if (!lien) {
      if (!(await hit(`saisie-bad:${ip}`, 10, 3600))) return json(req, 429, { error: 'Trop de demandes. Réessayez dans quelques minutes.' })
      return json(req, 404, { error: 'Ce lien n’est plus valable.' })
    }
    // 11/12/2026 : n = nombre de chiffres du code, pour que l'app envoie le code tout seul à la bonne longueur (4 à 8), pas « au 4e chiffre »
    if (p.req.action === 'info') { const n = (lien.code || env('SAISIE_CODE')).length; return json(req, 200, { ok: true, ...(n >= 4 && n <= 8 ? { n } : {}), nom: lien.nom, vues: lien.vues }) }
    const code = lien.code || env('SAISIE_CODE')
    if (!code) return json(req, 503, { error: 'Service non configuré.' })
    const cle = `${p.req.token}:${code}`   // changer le code ferme toutes les sessions ouvertes (une session par lien, SQL 167)
    if (p.req.action === 'login') {
      if (!(await hit(`saisie-code:${ip}`, 10, 900)) || !(await hit('saisie-code', 120, 3600))) return json(req, 429, { error: 'Trop d’essais. Réessayez dans 15 minutes.' })
      if (!egal(p.req.code, code)) return json(req, 401, { error: 'Code incorrect.' })
      return json(req, 200, await creerSession(cle))
    }
    if (!(await sessionValide(cle, p.req.session))) return json(req, 401, { error: 'Entrez le code d’accès.', session: false })

    // Web app : canal temps réel (WebSocket Realtime) et clé publique des notifications
    if (p.req.action === 'config') {
      const r = await fetch(`${url}/rest/v1/saisie_reglage?select=*&limit=1`, { headers: H })
      const rg = r.ok ? ((await r.json()) as { canal?: string; alerte_email?: string | null }[])[0] : undefined
      return json(req, 200, { canal: rg?.canal ? `saisie-${rg.canal}` : '', vapid: env('VAPID_PUBLIC_KEY'), email: rg?.alerte_email ?? '' })
    }
    // Adresse qui reçoit chaque alerte par e-mail (en plus de la notification du téléphone) ; vide = pas d'e-mail
    if (p.req.action === 'email') {
      const r = await fetch(`${url}/rest/v1/saisie_reglage?id=eq.true`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ alerte_email: p.req.email || null }) })
      return r.ok ? json(req, 200, { ok: true, email: p.req.email }) : json(req, 502, { error: 'Enregistrement impossible.' })
    }
    if (p.req.action === 'test') {
      if (!(await hit('saisie-test', 10, 3600))) return json(req, 429, { error: 'Trop de tests. Réessayez dans une heure.' })
      return json(req, 200, await alerteTest(env, url, H))
    }
    // Liste « À faire » : les alertes pas encore vues (une ligne par dossier, la plus récente), avec le nom du client
    // 01/12/2026 : avis « expert d'assurance » (IA) sur les circonstances : à la demande (bouton), aucune donnée personnelle envoyée
    if (p.req.action === 'circonstances_ia') {
      const key = env('OPENAI_API_KEY')
      if (!key) return json(req, 503, { error: 'Avis IA non configuré.' })
      if (!(await hit(`saisie-ia:${ip}`, 40, 3600))) return json(req, 429, { error: 'Trop de demandes cette heure-ci. Réessayez plus tard.' })
      const r = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(requeteAvis(env('OPENAI_MODEL') || 'gpt-6.1-terra', { texte: p.req.texte, lieu: p.req.lieu, elements: p.req.elements })) }).catch(() => null)
      if (!r?.ok) { console.log(JSON.stringify({ erreur: 'openai-circonstances', status: r?.status ?? 'reseau' })); return json(req, 503, { error: 'Avis indisponible pour le moment. Réessayez.' }) }
      const avis = lireAvis(await r.json().catch(() => null))
      return avis ? json(req, 200, { avis }) : json(req, 503, { error: 'Avis indisponible pour le moment. Réessayez.' })
    }
    if (p.req.action === 'stats') {   // petit tableau de bord (SQL 108)
      const r = await fetch(`${url}/rest/v1/rpc/saisie_stats`, { method: 'POST', headers: H, body: '{}' })
      return json(req, 200, { stats: r.ok ? await r.json() : null })
    }
    if (p.req.action === 'appeler') {   // appel Ringover en deux temps depuis l'ordinateur (28/11/2026)
      const r = await appelRingover(env, p.req.numero)
      return json(req, r.status, r.body)
    }
    if (p.req.action === 'leads_jour') {   // jour par jour, du lead à la pose (SQL 125)
      const r = await fetch(`${url}/rest/v1/rpc/leads_jour_par_jour`, { method: 'POST', headers: H, body: JSON.stringify({ p_jours: p.req.jours }) })
      return r.ok ? json(req, 200, { stats: await r.json() }) : json(req, 502, { error: 'Statistiques indisponibles.' })
    }
    if (p.req.action === 'leads_stats') {   // leads par plateforme (SQL 121), sans argent : p_argent = false
      const r = await fetch(`${url}/rest/v1/rpc/leads_pub_stats`, { method: 'POST', headers: H, body: JSON.stringify({ p_jours: p.req.jours, p_argent: false }) })
      return r.ok ? json(req, 200, { stats: await r.json() }) : json(req, 502, { error: 'Statistiques indisponibles.' })
    }
    if (p.req.action === 'stats_completes') {   // les mêmes statistiques que le CRM (SQL 120)
      const r = await fetch(`${url}/rest/v1/rpc/stats_completes`, { method: 'POST', headers: H, body: JSON.stringify({ p_jours: p.req.jours }) })
      return r.ok ? json(req, 200, { stats: await r.json() }) : json(req, 502, { error: 'Statistiques indisponibles.' })
    }
    if (p.req.action === 'alertes') {
      const r = await fetch(`${url}/rest/v1/saisie_alertes?vu_at=is.null&select=dossier_id,type,texte,created_at&order=created_at.desc&limit=300`, { headers: H })
      if (!r.ok) return json(req, 200, { alertes: [] })   // SQL 81 pas encore appliqué
      const l = (await r.json()) as { dossier_id: string; type: string; texte: string; created_at: string }[]
      const parDossier = new Map<string, { dossier_id: string; type: string; texte: string; le: string; n: number }>()
      for (const x of l) { const d = parDossier.get(x.dossier_id); if (d) d.n++; else parDossier.set(x.dossier_id, { dossier_id: x.dossier_id, type: x.type, texte: x.texte, le: x.created_at, n: 1 }) }
      const ids = [...parDossier.keys()].slice(0, 100)
      const noms = new Map<string, string>()
      if (ids.length) {
        const d = await fetch(`${url}/rest/v1/dossiers?id=in.(${ids.join(',')})&select=id,numero,client_prenom,client_nom`, { headers: H })
        if (d.ok) for (const x of (await d.json()) as { id: string; numero: string | null; client_prenom: string | null; client_nom: string | null }[]) noms.set(x.id, [x.client_prenom, x.client_nom].filter(Boolean).join(' ') || x.numero || 'Client')
      }
      // Centre de notifications de la cloche (26/11/2026) : les mêmes notifications que sur le téléphone (titre + texte), 3 derniers jours.
      // Une notification traitée (fiche ouverte depuis la cloche ou ailleurs) DISPARAÎT de la liste : la cloche = ce qu'il reste à voir.
      const depuis = new Date(Date.now() - 3 * 86400_000).toISOString()
      // 15/12/2026 : la liste s'arrête à 150, mais le COMPTEUR de la cloche est le vrai total (avant : bloqué à 80, la taille de la liste)
      const hr = await fetch(`${url}/rest/v1/saisie_alertes?created_at=gte.${depuis}&vu_at=is.null&select=id,dossier_id,type,texte,created_at,vu_at&order=created_at.desc&limit=150`, { headers: { ...H, Prefer: 'count=exact' } })
      const notifsTotal = Number((hr.headers.get('content-range') ?? '').split('/')[1]) || null
      const hist = hr.ok ? ((await hr.json()) as { id: number; dossier_id: string; type: TypeAlerte; texte: string; created_at: string; vu_at: string | null }[]) : []
      const autres = [...new Set(hist.map((x) => x.dossier_id))].filter((i) => !noms.has(i))
      const numeros = new Map<string, string>(), prenoms = new Map<string, string>(), vehic = new Map<string, { plaque: string | null; vehicule: string }>()
      const tous = [...new Set([...ids, ...autres])].slice(0, 120)
      if (tous.length) {
        // 16/12/2026 (propriétaire) : la cloche dit tout de suite de quel dossier il s'agit : plaque, nom, marque et modèle
        const d = await fetch(`${url}/rest/v1/dossiers?id=in.(${tous.join(',')})&select=id,numero,client_prenom,client_nom,plaque,marque,modele`, { headers: H })
        if (d.ok) for (const x of (await d.json()) as { id: string; numero: string | null; client_prenom: string | null; client_nom: string | null; plaque: string | null; marque: string | null; modele: string | null }[]) {
          numeros.set(x.id, x.numero ?? ''); prenoms.set(x.id, [x.client_prenom, x.client_nom].filter(Boolean).join(' '))
          vehic.set(x.id, { plaque: x.plaque, vehicule: [x.marque, x.modele].filter(Boolean).join(' ') })
        }
      }
      const notifs = hist.map((x) => { const h = habiller(x.type, x.texte, prenoms.get(x.dossier_id) ?? '', numeros.get(x.dossier_id) ?? '', new Date(x.created_at)); return { client: prenoms.get(x.dossier_id) ?? '', numero: numeros.get(x.dossier_id) ?? '', plaque: vehic.get(x.dossier_id)?.plaque ?? null, vehicule: vehic.get(x.dossier_id)?.vehicule ?? '', id: x.id, dossier_id: x.dossier_id, type: x.type, titre: h.titre, corps: h.corps, le: x.created_at, lu: !!x.vu_at } })
      return json(req, 200, { alertes: ids.map((i) => ({ ...parDossier.get(i)!, client: noms.get(i) ?? 'Client' })), notifs, notifs_total: notifsTotal })
    }
    if (p.req.action === 'abonner') {
      if (!(await hit(`saisie-abo:${ip}`, 20, 3600))) return json(req, 429, { error: 'Trop de demandes.' })
      const s2 = p.req.sub
      const r = await fetch(`${url}/rest/v1/saisie_push?on_conflict=endpoint`, { method: 'POST', headers: { ...H, Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ endpoint: s2.endpoint, p256dh: s2.p256dh, auth: s2.auth, origine: 'saisie', updated_at: new Date().toISOString() }) })
      if (!r.ok) console.log(JSON.stringify({ erreur: 'saisie-abonner', status: r.status, detail: (await r.text()).slice(0, 300).replace(/https:\/\/[^\s"]+/g, '<url>') }))
      return r.ok ? json(req, 200, { ok: true }) : json(req, 502, { error: 'Notifications indisponibles.' })
    }
    // Onglet « Leads » (26/11/2026) : contacts venus des pubs Meta / Google (fonction leads-pub), pas encore transformés en dossier
    // 10/12/2026 (SQL 150) : RECRUTEMENT, séparé des leads clients. Jamais de mail ni de relance client pour un candidat.
    if (p.req.action === 'candidats') {
      const r = await fetch(`${url}/rest/v1/leads?kind=eq.recrutement&do_not_contact=eq.false&select=id,contact_prenom,contact_nom,telephone,email,ville,code_postal,source,campagne,dommage,notes,etat,etat_at,commentaire,entretien_at,candidat_contact_id,demande_at,created_at&order=created_at.desc&limit=300`, { headers: H })
      if (!r.ok) return json(req, 502, { error: 'Candidats indisponibles. Réessayez.' })
      return json(req, 200, { candidats: await r.json() })
    }
    if (p.req.action === 'candidat') {
      const q = p.req
      const maj: Record<string, unknown> = { ouvert_at: new Date().toISOString() }
      if (q.etat) Object.assign(maj, { etat: q.etat, etat_at: new Date().toISOString() })
      if (q.commentaire !== null) maj.commentaire = q.commentaire || null
      if (q.entretien_at !== null) maj.entretien_at = q.entretien_at
      if (q.etat === 'entretien' && q.entretien_at === null) { /* entretien sans date : gardé tel quel */ }
      const w = await fetch(`${url}/rest/v1/leads?id=eq.${q.id}&kind=eq.recrutement`, { method: 'PATCH', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify(maj) })
      if (!w.ok || !((await w.json()) as unknown[]).length) return json(req, 404, { error: 'Candidat introuvable.' })
      return json(req, 200, { ok: true })
    }
    if (p.req.action === 'candidat_tech') {   // candidat retenu → sa fiche technicien dans Équipe (« En attente ») ; le lien de l'app part depuis le CRM
      const l = (await (await fetch(`${url}/rest/v1/leads?id=eq.${p.req.id}&kind=eq.recrutement&select=id,contact_prenom,contact_nom,telephone,email,ville,candidat_contact_id`, { headers: H })).json() as { id: string; contact_prenom: string | null; contact_nom: string | null; telephone: string | null; email: string | null; ville: string | null; candidat_contact_id: string | null }[])[0]
      if (!l) return json(req, 404, { error: 'Candidat introuvable.' })
      if (l.candidat_contact_id) return json(req, 200, { ok: true, deja: true, contact: l.candidat_contact_id })
      const c = await fetch(`${url}/rest/v1/contacts`, { method: 'POST', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify({ type: 'Partenaire technicien', statut: 'En attente', prenom: (l.contact_prenom ?? '').slice(0, 80), nom: (l.contact_nom ?? l.contact_prenom ?? 'Candidat').slice(0, 80), telephone: l.telephone, email: l.email, ville: l.ville, notes: 'Recruté via un lead de recrutement (saisie).' }) })
      const ct = c.ok ? ((await c.json()) as { id: string }[])[0] : undefined
      if (!ct) return json(req, 502, { error: 'Fiche technicien non créée. Réessayez.' })
      await fetch(`${url}/rest/v1/leads?id=eq.${l.id}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ candidat_contact_id: ct.id, etat: 'retenu', etat_at: new Date().toISOString() }) })
      return json(req, 200, { ok: true, contact: ct.id })
    }
    if (p.req.action === 'leads') {
      const lireL = (plus: string) => fetch(`${url}/rest/v1/leads?kind=eq.client&do_not_contact=eq.false&source=not.in.(%22Rappel%20manuel%22,%22Retour%20terrain%20du%20technicien%22)&select=dossier_id,id,contact_prenom,contact_nom,telephone,email,plaque,ville,code_postal,source,campagne,annonce,formulaire,plateforme,vehicule,dommage,notes,statut,etat,next_callback_at,call_count,last_call_at,demande_at,created_at${plus}&order=demande_at.desc.nullslast,created_at.desc&limit=1000`, { headers: H })
      let r = await lireL(',commentaire,brouillon,fiche_estimee')   // SQL 141, 176
      if (!r.ok) r = await lireL(',commentaire,brouillon')
      if (!r.ok) r = await lireL('')
      if (!r.ok) return json(req, 502, { error: 'Leads indisponibles. Réessayez.' })
      // leads LeadGold seulement (28/11/2026 : plus les landings), du plus récent au plus ancien d'après leur date d'arrivée
      const arrive = (x: { demande_at: string | null; created_at: string }) => Date.parse(x.demande_at ?? x.created_at) || 0
      const leads = ((await r.json()) as { dossier_id: string | null; demande_at: string | null; created_at: string }[]).sort((a, b) => arrive(b) - arrive(a))
      // 02/12/2026 : l'état réel du dossier créé (étape), pour l'onglet « Dossiers créés »
      const ids = [...new Set(leads.map((x) => x.dossier_id).filter((x): x is string => !!x))]
      const etapes = new Map<string, { etape_bureau: string | null; numero: string | null }>()
      for (let i = 0; i < ids.length; i += 150) {
        const d = await fetch(`${url}/rest/v1/dossiers?id=in.(${ids.slice(i, i + 150).join(',')})&select=id,etape_bureau,numero`, { headers: H }).catch(() => null)
        if (d?.ok) for (const x of (await d.json()) as { id: string; etape_bureau: string | null; numero: string | null }[]) etapes.set(x.id, x)
      }
      return json(req, 200, { leads: leads.map((x) => (x.dossier_id && etapes.has(x.dossier_id) ? { ...x, dossier_etape: etapes.get(x.dossier_id)!.etape_bureau ?? 'nouveau', dossier_numero: etapes.get(x.dossier_id)!.numero } : x)) })
    }
    // Agenda (26/11/2026) : le même que celui du CRM, sans les prix des partenaires
    if (p.req.action === 'agenda') {
      const [d, su, c, pr] = await Promise.all([
        fetch(`${url}/rest/v1/dossiers?purged_at=is.null&date_intervention=gte.${p.req.du}&date_intervention=lte.${p.req.au}&select=id,numero,statut,technicien_id,tech_contact_id,client_nom,client_prenom,date_intervention,heure_intervention,heure_fin_intervention,rdv_commune,rdv_adresse,rdv_code_insee,rdv_lat,rdv_lon,client_adresse,plaque,marque,modele,sent_to_tech_at,etape_bureau&order=heure_intervention&limit=500`, { headers: H }),
        // 02/12/2026 (SQL 138) : poses prévues mais suspendues, affichées à leur date d'origine
        fetch(`${url}/rest/v1/dossiers?purged_at=is.null&pose_suspendue_at=not.is.null&pose_suspendue_date=gte.${p.req.du}&pose_suspendue_date=lte.${p.req.au}&select=id,numero,statut,technicien_id,tech_contact_id,client_nom,client_prenom,pose_suspendue_date,pose_suspendue_heure,pose_suspendue_raison,pose_suspendue_note,rdv_commune,rdv_adresse,rdv_code_insee,client_adresse,plaque,marque,modele,etape_bureau&limit=200`, { headers: H }).catch(() => null),
        fetch(`${url}/rest/v1/contacts?type=in.(Technicien,Partenaire%20technicien)&select=id,prenom,nom,entreprise&limit=500`, { headers: H }),
        fetch(`${url}/rest/v1/profiles?role=eq.technicien&select=id,nom&limit=200`, { headers: H }),
      ])
      if (!d.ok) return json(req, 502, { error: 'Agenda indisponible. Réessayez.' })
      const noms = Object.fromEntries((c.ok ? ((await c.json()) as { id: string; prenom: string | null; nom: string | null; entreprise: string | null }[]) : []).map((x) => [x.id, x.entreprise || [x.prenom, x.nom].filter(Boolean).join(' ')]))
      const suspendues = su?.ok ? ((await su.json()) as Record<string, unknown>[]).map(versLigneSuspendue) : []
      // 02/12/2026 : sous l'agenda, les rappels à faire par la saisie : leads « À rappeler » (en retard compris) et rappels clients des dossiers
      // 11/12/2026 : décalage de Paris du jour (+01:00 l'hiver, +02:00 l'été), plus de +01:00 écrit en dur
      const dec = (j: string) => { try { const t = new Intl.DateTimeFormat('en', { timeZone: 'Europe/Paris', timeZoneName: 'longOffset' }).formatToParts(new Date(`${j}T12:00:00Z`)).find((x) => x.type === 'timeZoneName')?.value ?? ''; const m = /([+-]\d{2}:\d{2})/.exec(t); return m ? m[1] : '+01:00' } catch { return '+01:00' } }
      const fin = `${p.req.au}T23:59:59${dec(p.req.au)}`, debut = `${p.req.du}T00:00:00${dec(p.req.du)}`
      const [rl, rd, rp] = await Promise.all([
        fetch(`${url}/rest/v1/leads?kind=eq.client&etat=eq.rappeler&dossier_id=is.null&do_not_contact=eq.false&next_callback_at=lte.${encodeURIComponent(fin)}&select=id,contact_prenom,contact_nom,telephone,vehicule,dommage,next_callback_at,call_count&order=next_callback_at&limit=200`, { headers: H }).catch(() => null),
        fetch(`${url}/rest/v1/rappels?annule_at=is.null&quand=gte.${encodeURIComponent(debut)}&quand=lte.${encodeURIComponent(fin)}&select=id,quand,dossier_id,cree_par_nom&order=quand&limit=200`, { headers: H }).catch(() => null),
        // 09/12/2026 (SQL 143) : rendez-vous de principe (absent tant que le SQL n'est pas collé : la requête échoue, on l'ignore)
        fetch(`${url}/rest/v1/dossiers?purged_at=is.null&rdv_principe_at=gte.${encodeURIComponent(debut)}&rdv_principe_at=lte.${encodeURIComponent(fin)}&select=id,numero,client_prenom,client_nom,client_telephone,marque,modele,rdv_principe_at&order=rdv_principe_at&limit=200`, { headers: H }).catch(() => null),
      ])
      type RP = { id: string; numero: string | null; client_prenom: string | null; client_nom: string | null; client_telephone: string | null; marque: string | null; modele: string | null; rdv_principe_at: string }
      const principes = rp?.ok ? ((await rp.json()) as RP[]) : []
      type RL = { id: string; contact_prenom: string | null; contact_nom: string | null; telephone: string | null; vehicule: string | null; dommage: string | null; next_callback_at: string; call_count: number }
      type RD = { id: string; quand: string; dossier_id: string; cree_par_nom: string | null }
      const leadsR = rl?.ok ? ((await rl.json()) as RL[]) : [], dosR = rd?.ok ? ((await rd.json()) as RD[]) : []
      const infos = new Map<string, { numero: string | null; client_prenom: string | null; client_nom: string | null; client_telephone: string | null; marque: string | null; modele: string | null }>()
      if (dosR.length) {
        const r2 = await fetch(`${url}/rest/v1/dossiers?id=in.(${[...new Set(dosR.map((x) => x.dossier_id))].join(',')})&purged_at=is.null&select=id,numero,client_prenom,client_nom,client_telephone,marque,modele`, { headers: H }).catch(() => null)
        if (r2?.ok) for (const x of (await r2.json()) as { id: string; numero: string | null; client_prenom: string | null; client_nom: string | null; client_telephone: string | null; marque: string | null; modele: string | null }[]) infos.set(x.id, x)
      }
      const rappels = [
        ...leadsR.map((x) => ({ id: `l-${x.id}`, type: 'lead', quand: x.next_callback_at, nom: [x.contact_prenom, x.contact_nom].filter(Boolean).join(' ') || x.telephone || 'Lead', telephone: x.telephone, detail: [x.vehicule, x.dommage].filter(Boolean).join(' · ') || (x.call_count ? `${x.call_count} appel${x.call_count > 1 ? 's' : ''}` : 'Lead de pub'), lead_id: x.id })),
        ...dosR.filter((x) => infos.has(x.dossier_id)).map((x) => { const d = infos.get(x.dossier_id)!; return { id: `d-${x.id}`, type: 'dossier', quand: x.quand, nom: [d.client_prenom, d.client_nom].filter(Boolean).join(' ') || d.numero || 'Client', telephone: d.client_telephone, detail: [d.numero, [d.marque, d.modele].filter(Boolean).join(' '), x.cree_par_nom ? `programmé par ${x.cree_par_nom}` : ''].filter(Boolean).join(' · '), dossier_id: x.dossier_id } }),
        ...principes.map((x) => ({ id: `p-${x.id}`, type: 'principe', quand: x.rdv_principe_at, nom: [x.client_prenom, x.client_nom].filter(Boolean).join(' ') || x.numero || 'Client', telephone: x.client_telephone, detail: [x.numero, [x.marque, x.modele].filter(Boolean).join(' ')].filter(Boolean).join(' · '), dossier_id: x.id })),
      ].sort((a, b) => a.quand.localeCompare(b.quand))
      // 02/12/2026 : rendez-vous de calibrage (date fixée par le bureau, peut différer de la pose)
      let calibrages: unknown[] = []
      const cm = await fetch(`${url}/rest/v1/cal_missions?annule_at=is.null&prevu_at=gte.${encodeURIComponent(debut)}&prevu_at=lte.${encodeURIComponent(fin)}&select=dossier_id,contact_id,prevu_at,rapport_at&limit=200`, { headers: H }).catch(() => null)
      const ms = cm?.ok ? ((await cm.json()) as { dossier_id: string; contact_id: string; prevu_at: string; rapport_at: string | null }[]) : []
      if (ms.length) {
        const [dd, cc] = await Promise.all([
          fetch(`${url}/rest/v1/dossiers?id=in.(${[...new Set(ms.map((m) => m.dossier_id))].join(',')})&purged_at=is.null&select=id,numero,statut,client_nom,client_prenom,rdv_commune,rdv_adresse,rdv_code_insee,client_adresse,plaque,marque,modele`, { headers: H }).catch(() => null),
          fetch(`${url}/rest/v1/contacts?id=in.(${[...new Set(ms.map((m) => m.contact_id))].join(',')})&select=id,prenom,nom,entreprise`, { headers: H }).catch(() => null),
        ])
        const dl = dd?.ok ? ((await dd.json()) as Record<string, unknown>[]) : [], cl = cc?.ok ? ((await cc.json()) as { id: string; prenom: string | null; nom: string | null; entreprise: string | null }[]) : []
        calibrages = ms.flatMap((m) => { const x = dl.find((y) => y.id === m.dossier_id); const c = cl.find((y) => y.id === m.contact_id); return x ? [versLigneCalibrage(x, m.prevu_at, c ? c.entreprise || [c.prenom, c.nom].filter(Boolean).join(' ') : 'Calibreur', !!m.rapport_at)] : [] })
      }
      return json(req, 200, { lignes: [...((await d.json()) as unknown[]), ...suspendues, ...calibrages], noms, profils: pr.ok ? await pr.json() : [], rappels })
    }
    // 12/12/2026 : rappel téléphonique d'une personne qui n'est ni client ni lead. Rangé comme un lead « Rappel manuel »
    // (sans e-mail automatique : prep_mail_due_at reste vide) pour apparaître dans l'agenda et déclencher la notification.
    // Numéro déjà connu : le lead existant reçoit le rappel ; numéro d'un dossier : le rappel va sur le dossier.
    if (p.req.action === 'rappel_contact') {
      const q = p.req
      const d0 = q.telephone.replace(/\D/g, ''), norm = d0.startsWith('00') ? d0.slice(2) : d0.startsWith('0') && d0.length === 10 ? `33${d0.slice(1)}` : d0
      const tel9 = norm.slice(-9)
      const dos = await fetch(`${url}/rest/v1/dossiers?purged_at=is.null&client_telephone=like.*${tel9.slice(0, 1)}*${tel9.slice(1, 3)}*${tel9.slice(3, 5)}*${tel9.slice(5, 7)}*${tel9.slice(7, 9)}&select=id,client_telephone&order=created_at.desc&limit=5`, { headers: H }).catch(() => null)
      const dossier = dos?.ok ? ((await dos.json()) as { id: string; client_telephone: string | null }[]).find((x) => (x.client_telephone ?? '').replace(/\D/g, '').endsWith(tel9)) : undefined
      if (dossier) {
        const r = await programmerRappel(env, url, H, { dossierId: dossier.id, quand: new Date(q.quand), source: 'saisie', parId: null, parNom: 'Lien de saisie', prevenir: q.prevenir })
        return r.ok ? json(req, 200, { ok: true, dossier: dossier.id, email: r.email, sansEmail: r.sansEmail, silencieux: r.silencieux }) : json(req, r.status, { error: r.error })
      }
      const ex = await fetch(`${url}/rest/v1/leads?kind=eq.client&phone_norm=eq.${encodeURIComponent(norm)}&select=id,do_not_contact,email,contact_prenom`, { headers: H }).catch(() => null)
      const lead = ex?.ok ? ((await ex.json()) as { id: string; do_not_contact: boolean; email: string | null; contact_prenom: string | null }[])[0] : undefined
      if (lead?.do_not_contact) return json(req, 409, { error: 'Ce numéro a demandé à ne plus être contacté.' })
      let id = lead?.id
      if (id) {
        const r = await fetch(`${url}/rest/v1/leads?id=eq.${id}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ etat: 'rappeler', next_callback_at: q.quand, ...(q.email && !lead!.email ? { email: q.email } : {}) }) })
        if (!r.ok) return json(req, 502, { error: 'Enregistrement impossible. Réessayez.' })
      } else {
        const r = await fetch(`${url}/rest/v1/leads?select=id,do_not_contact`, { method: 'POST', headers: { ...H, Prefer: 'return=representation' },
          body: JSON.stringify({ kind: 'client', source: 'Rappel manuel', contact_prenom: q.prenom || null, contact_nom: q.nom || null, telephone: q.telephone, email: q.email, etat: 'rappeler', next_callback_at: q.quand, commentaire: q.note || null }) })
        if (!r.ok) { console.log(JSON.stringify({ erreur: 'rappel-contact', status: r.status })); return json(req, 502, { error: 'Enregistrement impossible. Réessayez.' }) }
        const row = ((await r.json()) as { id: string; do_not_contact: boolean }[])[0]
        if (row?.do_not_contact) return json(req, 409, { error: 'Ce numéro a demandé à ne plus être contacté.' })
        id = row?.id
      }
      const e = q.prevenir ? await confirmerRappelLead(env, { email: q.email ?? lead?.email ?? null, prenom: q.prenom || lead?.contact_prenom || null, telephone: q.telephone, quand: new Date(q.quand) }) : { email: false, sansEmail: !q.email }
      return json(req, 200, { ok: true, lead: id, ...e, silencieux: !q.prevenir })
    }
    if (p.req.action === 'lead') {
      const r0 = await fetch(`${url}/rest/v1/leads?id=eq.${p.req.id}&kind=eq.client&select=call_count,etat`, { headers: H })
      const l = r0.ok ? ((await r0.json()) as { call_count: number; etat: string }[])[0] : undefined
      if (!l) return json(req, 404, { error: 'Lead introuvable.' })
      const maintenant = new Date().toISOString()
      // le lead est « ouvert » : plus de notification « pas encore ouvert »
      await fetch(`${url}/rest/v1/leads?id=eq.${p.req.id}&ouvert_at=is.null`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ ouvert_at: maintenant }) }).catch(() => undefined)
      if (p.req.quoi === 'ouvert') return json(req, 200, { ok: true })
      if (p.req.quoi === 'commentaire' || p.req.quoi === 'brouillon') {
        const corps = p.req.quoi === 'commentaire' ? { commentaire: p.req.texte || null } : { brouillon: p.req.brouillon ?? null }
        const rc = await fetch(`${url}/rest/v1/leads?id=eq.${p.req.id}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify(corps) })
        return rc.ok ? json(req, 200, { ok: true }) : json(req, 502, { error: 'Enregistrement impossible (mise à jour de la base en attente). Réessayez plus tard.' })
      }
      // 28/11/2026 : liste de statuts (SQL 124) ; le statut ancien suit tout seul (déclencheur)
      // 09/12/2026 (SQL 142) : « Appeler » / le numéro = appel compté et « À appeler » → « Appelé » ; NRP ne compte plus d'appel
      const maj: Record<string, unknown> = p.req.quoi === 'appele' ? { call_count: l.call_count + 1, last_call_at: maintenant, ...(l.etat === 'nouveau' ? { etat: 'appele' } : {}) }
        : p.req.quoi === 'nrp' ? { etat: nrpSuivant(l.etat) }
        : p.req.quoi === 'perdu' ? { etat: 'pas_interesse' }
        : p.req.quoi === 'etat' ? { etat: p.req.etat, next_callback_at: p.req.etat === 'rappeler' ? p.req.rappel ?? null : null }
        : { etat: 'nouveau' }
      const r = await fetch(`${url}/rest/v1/leads?id=eq.${p.req.id}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify(maj) })
      if (!r.ok) return json(req, 502, { error: 'Enregistrement impossible. Réessayez.' })
      // 12/12/2026 : « Prévenir le client » coché → e-mail de confirmation du rappel au lead (sinon rien ne part, rappel interne)
      if (p.req.quoi === 'etat' && p.req.etat === 'rappeler' && p.req.prevenir && p.req.rappel) {
        const c = await fetch(`${url}/rest/v1/leads?id=eq.${p.req.id}&select=email,contact_prenom,telephone`, { headers: H }).catch(() => null)
        const x = c?.ok ? ((await c.json()) as { email: string | null; contact_prenom: string | null; telephone: string | null }[])[0] : undefined
        const e = x ? await confirmerRappelLead(env, { email: x.email, prenom: x.contact_prenom, telephone: x.telephone, quand: new Date(p.req.rappel) }) : { email: false, sansEmail: true }
        return json(req, 200, { ok: true, ...e })
      }
      return json(req, 200, { ok: true })
    }
    // Recherche : tous les dossiers du CRM (demande du 23/11/2026), sauf ceux purgés
    // 09/12/2026 : filtres de la liste des dossiers (demande du propriétaire : des filtres, pas des notifications) —
    // dossiers dont le lien est parti (30 derniers jours, avant la pose) : rien reçu / pas pré-complet / pré-complet / complet, lien ouvert ou non
    if (p.req.action === 'pieces_etat') {
      const now = new Date()
      const ds = await dossiersEnAttente(url, H, now).catch(() => [])
      const ids = ds.map((d) => d.id)
      const ev = ids.length ? await fetch(`${url}/rest/v1/portal_events?kind=eq.ouverture&dossier_id=in.(${ids.join(',')})&select=dossier_id&limit=5000`, { headers: H }).catch(() => null) : null
      const ouverts = new Set(ev?.ok ? ((await ev.json()) as { dossier_id: string }[]).map((x) => x.dossier_id) : [])
      return json(req, 200, { etats: ds.map((d) => ({ id: d.id, pieces: complet(d.recues) ? 'complet' : precomplet(d.recues) ? 'precomplet' : d.recues.size ? 'partiel' : 'rien', ouvert: ouverts.has(d.id) })) })
    }
    if (p.req.action === 'liste') {
      const lire = (plus: string) => fetch(`${url}/rest/v1/dossiers?purged_at=is.null&select=id,numero,client_prenom,client_nom,client_telephone,client_email,client_adresse,plaque,marque,modele,assureur,statut,created_at${plus}&order=created_at.desc&limit=1000`, { headers: H })
      let d = await lire(',etape_bureau,rg_dossier,date_intervention,heure_intervention,rdv_principe_at,alerte_plaque,cession_signee,verif_bdg')
      if (!d.ok) d = await lire(',etape_bureau,rg_dossier,date_intervention,heure_intervention,rdv_principe_at')   // SQL 158 pas encore appliqué
      if (!d.ok) d = await lire(',etape_bureau,rg_dossier,date_intervention,heure_intervention')
      if (!d.ok) d = await lire(',etape_bureau')
      if (!d.ok) d = await lire('')   // SQL 82 pas encore appliqué
      if (!d.ok) return json(req, 502, { error: 'Liste indisponible. Réessayez.' })
      const dossiers = (await d.json()) as Record<string, unknown>[]
      return json(req, 200, { dossiers })
    }
    // 12/12/2026 : messagerie « comme WhatsApp » : une ligne par dossier qui a des messages, la plus récente en haut.
    // Dernier message + heures des messages reçus récents (le téléphone compte lui-même les non-lus depuis sa dernière lecture).
    if (p.req.action === 'conversations') {
      const m = await fetch(`${url}/rest/v1/dossier_messages?select=dossier_id,author_nom,author_role,body,created_at&author_role=neq.appel&order=created_at.desc&limit=2000`, { headers: H })
      if (!m.ok) return json(req, 502, { error: 'Messages indisponibles.' })
      const l = (await m.json()) as { dossier_id: string; author_nom: string | null; author_role: string | null; body: string; created_at: string }[]
      const par = new Map<string, { dernier: typeof l[number]; recus: string[] }>()
      for (const x of l) {
        const c = par.get(x.dossier_id)
        if (!c) { if (par.size < 200) par.set(x.dossier_id, { dernier: x, recus: x.author_role === 'saisie' ? [] : [x.created_at] }) }
        else if (x.author_role !== 'saisie' && c.recus.length < 30) c.recus.push(x.created_at)
      }
      const ids = [...par.keys()]
      const ds = ids.length ? ((await fetch(`${url}/rest/v1/dossiers?id=in.(${ids.join(',')})&purged_at=is.null&select=id,numero,client_prenom,client_nom,plaque`, { headers: H }).then((r) => (r.ok ? r.json() : [])).catch(() => [])) as { id: string; numero: string | null; client_prenom: string | null; client_nom: string | null; plaque: string | null }[]) : []
      const parId = new Map(ds.map((d) => [d.id, d]))
      const conversations = ids.filter((i) => parId.has(i)).map((i) => {
        const d = parId.get(i)!, c = par.get(i)!
        return { id: i, nom: [d.client_prenom, d.client_nom].filter(Boolean).join(' ') || d.numero || 'Dossier', plaque: d.plaque, numero: d.numero,
          dernier: { texte: c.dernier.body.slice(0, 160), qui: c.dernier.author_role === 'saisie' ? 'Moi' : c.dernier.author_nom ?? 'Eco Habitat', moi: c.dernier.author_role === 'saisie', le: c.dernier.created_at },
          recus: c.recus }
      })
      return json(req, 200, { conversations })
    }
    // Fiche, messages, pièces : tout dossier du CRM non purgé
    if (p.req.action === 'lien_client' || p.req.action === 'pose_infos' || p.req.action === 'pose' || p.req.action === 'constapp' || p.req.action === 'fiche' || p.req.action === 'resume' || p.req.action === 'messages' || p.req.action === 'ecrire' || p.req.action === 'annuler_message' || p.req.action === 'piece' || p.req.action === 'renvoyer' || p.req.action === 'etape' || p.req.action === 'circonstances' || p.req.action === 'calibrage' || p.req.action === 'rdv' || p.req.action === 'rappel' || p.req.action === 'rappel_annuler' || p.req.action === 'principe' || p.req.action === 'cadeau' || p.req.action === 'merci' || p.req.action === 'facturer' || p.req.action === 'cession' || p.req.action === 'cadeau_regle' || p.req.action === 'adresse_rdv' || p.req.action === 'souhaits' || p.req.action === 'lieu' || p.req.action === 'photos_client' || p.req.action === 'pieces' || p.req.action === 'avis') {
      const id = p.req.id
      if (p.req.action !== 'fiche' && p.req.action !== 'piece') {   // la fiche lit le dossier elle-même ; une pièce est lue avec son dossier_id (02/12/2026 : un aller-retour de moins)
        const a = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}&purged_at=is.null&select=id&limit=1`, { headers: H })
        if (!a.ok || ((await a.json()) as unknown[]).length === 0) return json(req, 404, { error: 'Dossier introuvable.' })
      }

      // 02/12/2026 : les pièces du client (documents + photos du bris, toutes les versions) et les demandes en cours (« à refaire »)
      type Piece = { ref: string; quoi: 'carte_grise' | 'attestation' | 'identite' | 'photo'; mime: string; slot?: string; recu?: string; prise?: string | null; mode?: string | null }
      const lirePieces = async () => {
        const [ph, docs, rv] = await Promise.all([
          fetch(`${url}/rest/v1/photos?dossier_id=eq.${id}&origine=eq.client&select=id,step_key,server_time,device_time,capture_mode&order=server_time`, { headers: H }),
          fetch(`${url}/rest/v1/dossier_documents?dossier_id=eq.${id}&kind=in.(attestation_client,carte_grise_client,identite_client)&select=id,kind,mime,created_at&order=created_at`, { headers: H }),
          fetch(`${url}/rest/v1/client_photo_reviews?dossier_id=eq.${id}&created_at=gt.${encodeURIComponent(new Date(Date.now() - 30 * 86400_000).toISOString())}&select=slot,decision,message,created_at&order=created_at`, { headers: H }),
        ])
        const photos = ph.ok ? ((await ph.json()) as { id: string; step_key: string; server_time: string; device_time: string | null; capture_mode: string | null }[]) : []
        const docsL = docs.ok ? ((await docs.json()) as { id: string; kind: string; mime: string; created_at: string }[]) : []
        const revues = rv.ok ? ((await rv.json()) as { slot: string; decision: string; message: string | null; created_at: string }[]) : []
        const derniere = (kind: string, step: string): Piece[] => {
          const doc = docsL.filter((x) => x.kind === kind).slice(-1)[0], ph1 = photos.filter((x) => x.step_key === step).slice(-1)[0]
          const quoi = kind === 'carte_grise_client' ? 'carte_grise' : kind === 'identite_client' ? 'identite' : 'attestation'
          if (doc && (!ph1 || doc.created_at >= ph1.server_time)) return [{ ref: `doc:${doc.id}`, quoi, mime: doc.mime === 'application/pdf' ? 'application/pdf' : 'image/jpeg', slot: step, recu: doc.created_at }]
          return ph1 ? [{ ref: `photo:${ph1.id}`, quoi, mime: 'image/jpeg', slot: step, recu: ph1.server_time, prise: ph1.device_time }] : []
        }
        const pieces: Piece[] = [...derniere('carte_grise_client', 'cl_carte_grise'), ...derniere('attestation_client', 'cl_memo_assurance'), ...derniere('identite_client', 'cl_identite'),
          ...photos.filter((x) => x.step_key.startsWith('cl_bris')).map((x): Piece => ({ ref: `photo:${x.id}`, quoi: 'photo', mime: 'image/jpeg', slot: x.step_key, recu: x.server_time, prise: x.device_time, mode: x.capture_mode }))]
        // dernière demande « à refaire » par pièce, et si le client a renvoyé quelque chose depuis
        const dern = new Map<string, { slot: string; decision: string; message: string | null; created_at: string }>()
        for (const r of revues) dern.set(r.slot, r)
        const recuApres = (slot: string, t: string) => {
          const kind = slot === 'cl_carte_grise' ? 'carte_grise_client' : slot === 'cl_memo_assurance' ? 'attestation_client' : slot === 'cl_identite' ? 'identite_client' : ''
          return [...photos.filter((x) => x.step_key === slot && x.server_time > t).map((x) => x.server_time), ...docsL.filter((x) => kind && x.kind === kind && x.created_at > t).map((x) => x.created_at)].sort()[0] ?? null
        }
        const demandes = [...dern.values()].filter((r) => r.decision === 'a_refaire').map((r) => ({ slot: r.slot, le: r.created_at, message: r.message, recu: recuApres(r.slot, r.created_at) }))
        // 17/12/2026 : photos de l'intervention (ConstApp / Fidealis : PDF horodaté et ZIP des photos), rangées par la fonction fidealis
        const iv = await fetch(`${url}/rest/v1/dossier_documents?dossier_id=eq.${id}&path=like.*%2Fconstapp%2F*&select=id,label,mime,size,created_at&order=created_at.desc`, { headers: H }).catch(() => null)
        const intervention = iv?.ok ? ((await iv.json()) as { id: string; label: string; mime: string; size: number | null; created_at: string }[]).map((x) => ({ ref: `doc:${x.id}`, label: x.label, mime: x.mime, taille: x.size, recu: x.created_at })) : []
        return { pieces, demandes, intervention }
      }
      if (p.req.action === 'pieces') return json(req, 200, await lirePieces())
      // 02/12/2026 : « Laisser un avis Google » : e-mail seulement, envoyé pendant l'appel au client (dossier en attente de facturation)
      if (p.req.action === 'avis') {
        if (!(await hit(`saisie-avis:${id}`, 3, 86400))) return json(req, 429, { error: 'Déjà envoyé plusieurs fois aujourd’hui.' })
        const r = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}&select=client_prenom,client_email`, { headers: H })
        const c = r.ok ? ((await r.json()) as { client_prenom: string | null; client_email: string | null }[])[0] : undefined
        if (!c?.client_email) return json(req, 400, { error: 'Pas d’e-mail pour ce client : ajoutez-le d’abord.' })
        const bkey = env('BREVO_API_KEY'), sender = env('BREVO_SENDER_EMAIL')
        if (!bkey || !sender) return json(req, 503, { error: 'Envoi d’e-mails non configuré.' })
        const mail = mailAvis({ baseUrl: env('PORTAL_BASE_URL').replace(/\/+$/, ''), prenom: c.client_prenom, avis: env('GOOGLE_AVIS_URL').trim() || AVIS_GOOGLE })
        const m = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': bkey, 'Content-Type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ ...brevoEmailPayload({ senderName: env('BREVO_SENDER_NAME') || 'Eco Habitat', senderEmail: sender, to: c.client_email, toName: c.client_prenom, mail }), tags: ['avis-google'] }) }).catch(() => null)
        if (!m?.ok) return json(req, 502, { error: 'E-mail non envoyé. Réessayez.' })
        await fetch(`${url}/rest/v1/audit_log`, { method: 'POST', headers: H, body: JSON.stringify({ dossier_id: id, action: 'avis_google_envoye', details: { par: 'saisie' } }) }).catch(() => undefined)
        return json(req, 200, { ok: true, le: new Date().toISOString() })
      }

      if (p.req.action === 'resume') {   // 26/11/2026 : « Résumer le dossier » (même résumé IA que le CRM, payé à la demande seulement)
        const r = await fetch(`${url}/functions/v1/analyse-dossier`, { method: 'POST', headers: { Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ dossier: id, forcer: true }) })
        const j = (await r.json().catch(() => ({}))) as { resume?: string; points?: string[]; le?: string; error?: string }
        return r.ok && j.resume ? json(req, 200, { resume: j.resume, points: j.points ?? [], le: j.le }) : json(req, 503, { error: 'Résumé indisponible pour le moment.' })
      }
      if (p.req.action === 'messages') {
        // audio : enregistrement d'un appel Ringover (SQL 86) ; sans la colonne (SQL pas encore appliqué), on relit sans
        // 10/12/2026 (SQL 155) : + messages programmés (envoyer_at, envoye_at, annule_at) ; sans les colonnes (SQL 155 pas encore appliqué), on relit sans
        let m = await fetch(`${url}/rest/v1/dossier_messages?dossier_id=eq.${id}&select=id,author_nom,author_role,body,created_at,audio,pour,vocal,envoyer_at,envoye_at,annule_at,annule_par,dest_prevenu_at&order=created_at&limit=500`, { headers: H })
        if (!m.ok) m = await fetch(`${url}/rest/v1/dossier_messages?dossier_id=eq.${id}&select=id,author_nom,author_role,body,created_at,audio,pour,vocal&order=created_at&limit=500`, { headers: H })
        if (!m.ok) m = await fetch(`${url}/rest/v1/dossier_messages?dossier_id=eq.${id}&select=id,author_nom,author_role,body,created_at&order=created_at&limit=500`, { headers: H })
        if (!m.ok) return json(req, 502, { error: 'Messages indisponibles.' })
        const l = (await m.json()) as { id: number; author_nom: string | null; author_role: string | null; body: string; created_at: string; audio?: string | null; pour?: string | null; vocal?: string | null; envoyer_at?: string | null; envoye_at?: string | null; annule_at?: string | null; annule_par?: string | null }[]
        // 10/12/2026 : on peut écrire au technicien dès qu'il est sur le dossier (sa conversation s'ouvre au message), et au calibreur dès qu'il a le véhicule
        const [dz, cm] = await Promise.all([
          fetch(`${url}/rest/v1/dossiers?id=eq.${id}&select=tech_messagerie_at,tech_contact_id,date_intervention`, { headers: H }).then((r) => (r.ok ? r.json() : [])).catch(() => []) as Promise<{ tech_messagerie_at: string | null; tech_contact_id?: string | null; date_intervention?: string | null }[]>,
          fetch(`${url}/rest/v1/cal_missions?dossier_id=eq.${id}&annule_at=is.null&select=id&limit=1`, { headers: H }).then((r) => (r.ok ? r.json() : [])).catch(() => []) as Promise<{ id: string }[]>,
        ])
        const presents = [...(dz[0]?.tech_contact_id || dz[0]?.tech_messagerie_at ? ['technicien'] : []), ...(cm.length ? ['calibreur'] : [])]
        // messages vocaux (SQL 98) : lien d'écoute signé 1 h, lu dans le lecteur comme les appels
        const signe = async (path: string) => { const r = await fetch(`${url}/storage/v1/object/sign/dossier-docs/${path}`, { method: 'POST', headers: H, body: JSON.stringify({ expiresIn: 3600 }) }).catch(() => null); const j = r?.ok ? ((await r.json()) as { signedURL?: string }) : null; return j?.signedURL ? `${url}/storage/v1${j.signedURL}` : null }
        const vocaux = new Map(await Promise.all(l.filter((x) => x.vocal).map(async (x) => [x.id, await signe(x.vocal!)] as const)))
        // 16/12/2026 : coches comme WhatsApp sur les messages de la saisie : ✓ envoyé, ✓✓ reçu (bureau prévenu), ✓✓ bleu vu (conversation ouverte au CRM après le message)
        const lus = await fetch(`${url}/rest/v1/dossier_messages_lus?dossier_id=eq.${id}&select=lu_at&order=lu_at.desc&limit=1`, { headers: H }).then((r) => (r.ok ? r.json() : [])).catch(() => []) as { lu_at: string }[]
        const vuJusqua = lus[0]?.lu_at ?? null
        return json(req, 200, { presents, rdv: dz[0]?.date_intervention ?? null, vu_jusqua: vuJusqua, messages: l.map((x) => ({ recu: !!(x as { dest_prevenu_at?: string | null }).dest_prevenu_at, id: x.id, moi: x.author_role === 'saisie', appel: x.author_role === 'appel', qui: x.author_role === 'saisie' ? 'Moi' : x.author_role === 'appel' ? 'Appel' : x.author_nom ?? 'Eco Habitat', texte: x.body, le: x.created_at, audio: x.audio ?? vocaux.get(x.id) ?? null, vocal: !!x.vocal, pour: x.pour ?? null,
          envoyer_at: x.envoyer_at ?? null, envoye_at: x.envoye_at ?? null, annule_at: x.annule_at ?? null, annule_par: x.annule_par ?? null })) })
      }
      // Rappel du client : jour et heure choisis, confirmation par e-mail tout de suite, e-mail 15 minutes avant (SQL 86)
      if (p.req.action === 'rappel') {
        const e = validerQuand(p.req.quand)
        if (e) return json(req, 400, { error: e })
        if (!(await hit(`saisie-rappel:${id}`, 10, 3600))) return json(req, 429, { error: 'Trop de rappels programmés cette heure-ci. Réessayez plus tard.' })
        const r = await programmerRappel(env, url, H, { dossierId: id, quand: new Date(p.req.quand), source: 'saisie', parId: null, parNom: 'Lien de saisie', prevenir: p.req.prevenir })
        return r.ok ? json(req, 200, { ...r, rappels: await listerRappels(url, H, id) }) : json(req, r.status, { error: r.error })
      }
      // 09/12/2026 (SQL 143) : rendez-vous de principe, interne (rien n'est envoyé au client ni au technicien)
      if (p.req.action === 'principe') {
        const corps = p.req.quand ? { rdv_principe_at: p.req.quand, rdv_principe_le: new Date().toISOString(), rdv_principe_par: 'Saisie' } : { rdv_principe_at: null, rdv_principe_le: null, rdv_principe_par: null }
        const r = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify(corps) })
        return r.ok ? json(req, 200, { ok: true }) : json(req, 502, { error: 'Enregistrement impossible (mise à jour de la base en attente). Réessayez plus tard.' })
      }
      if (p.req.action === 'rappel_annuler') {
        return (await annulerRappel(url, H, id, p.req.rappel)) ? json(req, 200, { ok: true, rappels: await listerRappels(url, H, id) }) : json(req, 502, { error: 'Annulation impossible. Réessayez.' })
      }
      // 01/12/2026 (SQL 134) : cadeau convenu avec le client → enregistré, client prévenu par e-mail + SMS (fonction technicien, même logique que le CRM)
      if (p.req.action === 'cadeau') {
        const r = await fetch(`${url}/functions/v1/technicien`, { method: 'POST', headers: { Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'crm_cadeau', dossier: id, cadeau: p.req.cadeau, par: 'Saisie', fait: p.req.fait }) }).catch(() => null)
        const j = r ? ((await r.json().catch(() => ({}))) as Record<string, unknown>) : {}
        return r?.ok ? json(req, 200, j) : json(req, r?.status ?? 502, { error: (j.error as string) ?? 'Cadeau non enregistré. Réessayez.' })
      }
      // Pose terminée : la saisie envoie le remerciement au client (même action que le bouton du CRM ; rien ne part sans ce clic)
      // 15/12/2026 (demande du propriétaire) : la saisie demande sa facture au technicien (« Appel à facturation », une seule fois par pose)
      if (p.req.action === 'facturer') {
        const r = await fetch(`${url}/functions/v1/technicien`, { method: 'POST', headers: { Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'crm_facturer', dossier: id, par: 'Saisie' }) }).catch(() => null)
        const j = r ? ((await r.json().catch(() => ({}))) as Record<string, unknown>) : {}
        return r?.ok ? json(req, 200, j) : json(req, r?.status ?? 502, { error: (j.error as string) ?? 'Appel à facturation non envoyé. Réessayez.' })
      }
      // 15/12/2026 (SQL 158) : cession de créance signée ? Réponse commune au CRM et à la saisie ; « depose » = la cession signée est dans les documents
      if (p.req.action === 'cession') {
        if (p.req.valeur != null) {
          const r = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ cession_signee: p.req.valeur, cession_signee_at: new Date().toISOString(), cession_signee_par: 'Saisie' }) })
          if (!r.ok) return json(req, 502, { error: 'Réponse non enregistrée (SQL 158 appliqué ?).' })
        }
        const [d, docs] = await Promise.all([
          fetch(`${url}/rest/v1/dossiers?id=eq.${id}&select=cession_signee`, { headers: H }).then((r) => (r.ok ? r.json() : [])).catch(() => []) as Promise<{ cession_signee: boolean | null }[]>,
          fetch(`${url}/rest/v1/dossier_documents?dossier_id=eq.${id}&kind=eq.cession&select=id&limit=1`, { headers: H }).then((r) => (r.ok ? r.json() : [])).catch(() => []) as Promise<unknown[]>,
        ])
        return json(req, 200, { signee: d[0]?.cession_signee ?? null, depose: docs.length > 0 })
      }
      // 15/12/2026 (SQL 158) : cadeau réglé (chèque cadeau / virement payé) ou envoyé (cadeau physique) : suivi interne, le client n'est pas prévenu
      if (p.req.action === 'cadeau_regle') {
        const le = p.req.fait ? new Date().toISOString() : null
        const r = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}&cadeau_id=not.is.null`, { method: 'PATCH', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify({ cadeau_remis_at: le, cadeau_remis_par: p.req.fait ? 'Saisie' : null }) })
        if (!r.ok || !((await r.json()) as unknown[]).length) return json(req, 409, { error: 'Pas de cadeau sur ce dossier (ou SQL 158 non appliqué).' })
        return json(req, 200, { ok: true, le })
      }
      if (p.req.action === 'merci') {
        const r = await fetch(`${url}/functions/v1/technicien`, { method: 'POST', headers: { Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'crm_terminer', dossier: id, par: 'Saisie' }) }).catch(() => null)
        const j = r ? ((await r.json().catch(() => ({}))) as Record<string, unknown>) : {}
        return r?.ok ? json(req, 200, j) : json(req, r?.status ?? 502, { error: (j.error as string) ?? 'Remerciement non envoyé. Réessayez.' })
      }
      // 02/12/2026 : la saisie redemande des photos / documents au client (plusieurs à la fois) : marqués « à refaire » dans son espace,
      // e-mail + SMS avec son lien et la liste. Manuel uniquement (bouton).
      if (p.req.action === 'photos_client') {
        if (!(await hit(`saisie-photos:${id}`, 5, 3600))) return json(req, 429, { error: 'Déjà demandé plusieurs fois cette heure-ci.' })
        const r = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}&select=client_prenom,client_email,client_telephone,vitrage,elements_endommages`, { headers: H })
        const c = r.ok ? ((await r.json()) as { client_prenom: string | null; client_email: string | null; client_telephone: string | null; vitrage: string | null; elements_endommages: string[] | null }[])[0] : undefined
        if (!c) return json(req, 404, { error: 'Dossier introuvable.' })
        const msg = (p.req.note ? `Demandé par notre équipe : ${p.req.note}` : 'Demandé par notre équipe').slice(0, 300)
        const ins = await fetch(`${url}/rest/v1/client_photo_reviews`, { method: 'POST', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify(p.req.slots.map((slot) => ({ dossier_id: id, slot, decision: 'a_refaire', message: msg }))) })
        if (!ins.ok) return json(req, 502, { error: 'Demande non enregistrée. Réessayez.' })
        const noms = photosDemandables(zoneDossier(c)), liste = p.req.slots.map((s) => noms[s] ?? PHOTOS_DEMANDABLES[s]!)
        const phrase = liste.length > 1 ? `${liste.slice(0, -1).join(', ')} et ${liste[liste.length - 1]}` : liste[0]!
        const canal = await envoyerLien(id, c.client_prenom ?? '', c.client_email, c.client_telephone, {
          message: `Merci de nous envoyer ${phrase}.${p.req.note ? ` ${p.req.note}` : ''}`,
          sms: `Eco Habitat : merci de nous envoyer ${phrase} depuis votre espace :`.slice(0, 280) })
        return canal === 'non envoyé' ? json(req, 502, { error: 'Demande enregistrée, mais ni e-mail ni SMS n’a pu partir : appelez le client.' }) : json(req, 200, { ok: true, canal })
      }
      // 01/12/2026 : lieu du sinistre (obligatoire) corrigé ou ajouté depuis la fiche
      // 15/12/2026 (propriétaire) : l'adresse d'intervention se saisit à la main (saisie ou CRM), elle n'est jamais copiée de l’avis d’impôt
      if (p.req.action === 'souhaits') {   // 16/12/2026 (SQL 163)
        const r = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ rdv_souhaits: p.req.souhaits.length ? p.req.souhaits : null }) })
        return r.ok ? json(req, 200, { ok: true }) : json(req, 502, { error: 'Dates non enregistrées. Réessayez.' })
      }
      if (p.req.action === 'lien_client') {
        try { return json(req, 200, { lien: await lienClient(id) }) } catch { return json(req, 502, { error: 'Lien impossible à créer. Réessayez.' }) }
      }
      // 17/12/2026 (Eco Habitat) : la pose et ConstApp, réservés au lien CRM (menu complet) : les télépros ne fixent pas les poses
      if (p.req.action === 'pose_infos' || p.req.action === 'pose' || p.req.action === 'constapp') {
        if (!lienAcces || lienAcces.vues !== null || !lienAcces.nom) return json(req, 403, { error: 'Réservé au CRM.' })   // lien nominatif au menu complet (code CRM), pas le lien télépro principal
        if (p.req.action === 'constapp') {
          const r = await fetch(`${url}/functions/v1/fidealis`, { method: 'POST', headers: { Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'lien', dossier: id }) }).catch(() => null)
          const j = r ? ((await r.json().catch(() => ({}))) as { lien?: string; error?: string }) : {}
          return r?.ok && j.lien ? json(req, 200, { lien: j.lien }) : json(req, 502, { error: j.error ?? 'ConstApp indisponible. Réessayez.' })
        }
        if (p.req.action === 'pose') {
          const q = p.req
          const r = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' },
            body: JSON.stringify(q.date ? { date_intervention: q.date, heure_intervention: q.heure ?? '08:00', heure_fin_intervention: q.fin, creneau: 'Journée', tech_contact_id: q.poseur } : { date_intervention: null, heure_intervention: null, heure_fin_intervention: null, creneau: null }) })
          return r.ok ? json(req, 200, { ok: true }) : json(req, 502, { error: 'Enregistrement impossible. Réessayez.' })
        }
        const q = p.req
        const [pz, dz] = await Promise.all([
          fetch(`${url}/rest/v1/contacts?type=in.(Technicien,%22Partenaire%20technicien%22)&statut=neq.Inactif&select=id,prenom,nom,entreprise,ville&order=entreprise,nom`, { headers: H }),
          fetch(`${url}/rest/v1/dossiers?id=eq.${id}&select=client_adresse,rdv_lat,rdv_lon,tech_contact_id,date_intervention,heure_intervention`, { headers: H }),
        ])
        const poseurs = pz.ok ? ((await pz.json()) as { id: string; prenom: string | null; nom: string | null; entreprise: string | null; ville: string | null }[]).map((c) => ({ id: c.id, label: c.entreprise || [c.prenom, c.nom].filter(Boolean).join(' ') || 'Poseur', ville: c.ville })) : []
        let autres: unknown[] = []
        if (q.poseur && q.date) {
          const j = new Date(`${q.date}T12:00:00Z`), du = new Date(j.getTime() - 3 * 864e5).toISOString().slice(0, 10), au = new Date(j.getTime() + 3 * 864e5).toISOString().slice(0, 10)
          const a = await fetch(`${url}/rest/v1/dossiers?tech_contact_id=eq.${q.poseur}&id=neq.${id}&purged_at=is.null&date_intervention=gte.${du}&date_intervention=lte.${au}T23:59&select=id,numero,client_nom,client_adresse,date_intervention,heure_intervention,rdv_lat,rdv_lon&order=date_intervention`, { headers: H })
          autres = a.ok ? await a.json() : []
        }
        return json(req, 200, { poseurs, autres, dossier: dz.ok ? ((await dz.json()) as unknown[])[0] ?? null : null })
      }
      if (p.req.action === 'adresse_rdv') {
        const q = p.req
        const r = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ rdv_adresse: q.adresse, rdv_lat: q.lat, rdv_lon: q.lon, rdv_code_insee: q.insee, rdv_commune: q.commune }) })
        return r.ok ? json(req, 200, { ok: true }) : json(req, 502, { error: 'Enregistrement impossible. Réessayez.' })
      }
      if (p.req.action === 'lieu') {
        const r = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ lieu_sinistre: p.req.lieu }) })
        return r.ok ? json(req, 200, { ok: true }) : json(req, 502, { error: 'Enregistrement impossible. Réessayez.' })
      }
      // 09/12/2026 : « Nécessite un calibrage ? » dès la création du dossier (même valeur que la partie technicien du CRM)
      if (p.req.action === 'calibrage') {
        const r = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ calibrage_reponse: p.req.valeur, calibrage_requis: p.req.valeur === 'oui' }) })
        return r.ok ? json(req, 200, { ok: true }) : json(req, 502, { error: 'Enregistrement impossible. Réessayez.' })
      }
      // 10/12/2026 : moteur de rendez-vous depuis la saisie (souhaits de la cliente → calibreur → technicien → Confirmer) ; le CRM peut aussi
      if (p.req.action === 'rdv') {
        const q = p.req
        if (q.op === 'voir') {
          const [c, r, d] = await Promise.all([
            fetch(`${url}/rest/v1/rdv_creneaux?dossier_id=eq.${id}&annule_at=is.null&select=*&order=debut_pose`, { headers: H }),
            fetch(`${url}/rest/v1/rdv_moteur_reglages?id=eq.1&select=*`, { headers: H }),
            fetch(`${url}/rest/v1/dossiers?id=eq.${id}&select=calibrage_reponse,date_intervention,rdv_moteur_at,marque,modele,plaque,vitrage,rdv_commune,rdv_adresse,rdv_souhaits`, { headers: H }),
          ])
          if (!c.ok) return json(req, 502, { error: 'Rendez-vous indisponibles. Réessayez.' })
          const reg = r.ok ? ((await r.json()) as { duree_pose_min?: number; tampon_calib_min?: number; calib_whatsapp?: boolean }[])[0] : undefined
          // 15/12/2026 : le calibreur du dossier (nom, téléphone) pour lui écrire sur WhatsApp
          const m = await fetch(`${url}/rest/v1/cal_missions?dossier_id=eq.${id}&annule_at=is.null&select=contacts(prenom,nom,entreprise,telephone)&limit=1`, { headers: H }).then((x) => (x.ok ? x.json() : [])).catch(() => []) as { contacts?: { prenom: string | null; nom: string | null; entreprise: string | null; telephone: string | null } | null }[]
          return json(req, 200, { creneaux: await c.json(), duree: reg?.duree_pose_min ?? 90, tampon: reg?.tampon_calib_min ?? 20, whatsapp: reg?.calib_whatsapp ?? true, calibreur: m[0]?.contacts ?? null, dossier: d.ok ? ((await d.json()) as unknown[])[0] ?? null : null })
        }
        if (q.creneau) {   // le créneau doit appartenir à ce dossier
          const c = await fetch(`${url}/rest/v1/rdv_creneaux?id=eq.${q.creneau}&dossier_id=eq.${id}&select=id`, { headers: H })
          if (!c.ok || ((await c.json()) as unknown[]).length === 0) return json(req, 404, { error: 'Créneau introuvable.' })
        }
        const corps = { action: `crm_rdv_${q.op}`, dossier: id, creneau: q.creneau, souhaits: q.souhaits, date: q.date, heure: q.heure, heure_calib: q.heure_calib, client: q.op === 'ajouter' ? true : undefined, ok: q.ok, par: 'Saisie' }
        const r = await fetch(`${url}/functions/v1/technicien`, { method: 'POST', headers: { Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }, body: JSON.stringify(corps) }).catch(() => null)
        const j = r ? ((await r.json().catch(() => ({}))) as Record<string, unknown>) : {}
        return r?.ok ? json(req, 200, j) : json(req, r?.status ?? 502, { error: (j.error as string) ?? 'Action impossible. Réessayez.' })
      }
      // Circonstances du sinistre (28/11/2026) : écrites ou corrigées par le bureau après l'appel du client (facultatif)
      if (p.req.action === 'circonstances') {
        const r = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ contexte_sinistre: p.req.texte || null }) })
        return r.ok ? json(req, 200, { ok: true }) : json(req, 502, { error: 'Enregistrement impossible. Réessayez.' })
      }
      // Suivi du bureau : l'étape du dossier, changée à la main (SQL 82)
      if (p.req.action === 'etape') {
        // 02/12/2026 : pas d'envoi à Réseau Glace sans vraies circonstances ni lieu (ville ou code postal)
        if (p.req.etape === 'chez_rg') {
          const c = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}&select=contexte_sinistre,lieu_sinistre,lieu_sinistre_insee`, { headers: H })
          const d = c.ok ? ((await c.json()) as { contexte_sinistre: string | null; lieu_sinistre: string | null; lieu_sinistre_insee: string | null }[])[0] : undefined
          const v = verifierCirconstances(d?.contexte_sinistre)
          if (d && !v.ok) return json(req, 400, { error: `Impossible d’envoyer à Réseau Glace : circonstances à compléter. ${v.raison}` })
          if (d && !lieuOk(d.lieu_sinistre, d.lieu_sinistre_insee)) return json(req, 400, { error: `Impossible d’envoyer à Réseau Glace : ${LIEU_ERREUR}` })
        }
        const r = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ etape_bureau: p.req.etape }) })
        return r.ok ? json(req, 200, { ok: true, etape: p.req.etape }) : json(req, 503, { error: 'Le suivi n’est pas encore activé (mise à jour de la base à faire).' })
      }
      if (p.req.action === 'renvoyer') {
        if (!(await hit(`saisie-renvoi:${id}`, 3, 3600))) return json(req, 429, { error: 'Lien déjà renvoyé 3 fois cette heure-ci. Réessayez plus tard.' })
        const r = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}&select=client_prenom,client_email,client_telephone`, { headers: H })
        const c = r.ok ? ((await r.json()) as { client_prenom: string | null; client_email: string | null; client_telephone: string | null }[])[0] : undefined
        if (!c) return json(req, 404, { error: 'Dossier introuvable.' })
        const canal = await envoyerLien(id, c.client_prenom ?? '', c.client_email, c.client_telephone)
        return canal === 'non envoyé' ? json(req, 502, { error: 'Le lien n’a pas pu être envoyé. Réessayez ou prévenez l’équipe.' }) : json(req, 200, { canal })
      }
      if (p.req.action === 'ecrire') {
        // 16/12/2026 (propriétaire) : la saisie n'écrit qu'au bureau (CRM). Le technicien et le calibreur, c'est le CRM qui leur parle.
        ;(p.req as { pour?: string }).pour = 'equipe'
        if (!(await hit(`saisie-msg:${ip}`, 60, 3600))) return json(req, 429, { error: 'Trop de messages. Réessayez plus tard.' })
        // 10/12/2026 (SQL 155) : message programmé → posé maintenant, il part à son heure (tâche planifiée de la fonction technicien)
        if (p.req.envoyer_at) {
          try { await rpc('saisie_message', { p_dossier: id, p_body: p.req.texte, p_pour: p.req.pour ?? 'equipe', p_envoyer_at: p.req.envoyer_at }) } catch { return json(req, 502, { error: 'Message non programmé. Réessayez.' }) }
          return json(req, 200, { ok: true, programme: p.req.envoyer_at })
        }
        try { await rpc('saisie_message', { p_dossier: id, p_body: p.req.texte, p_pour: p.req.pour ?? 'equipe' }) } catch { return json(req, 502, { error: 'Message non envoyé. Réessayez.' }) }
        // écrit au technicien et/ou au calibreur : prévenu (notification + e-mail), comme quand le bureau lui écrit depuis le CRM
        if (destinataires(p.req.pour).technicien || destinataires(p.req.pour).calibreur) await fetch(`${url}/functions/v1/technicien`, { method: 'POST', headers: { Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'crm_message_notif', dossier: id, pour: p.req.pour }) }).catch(() => undefined)
        return json(req, 200, { ok: true })
      }
      if (p.req.action === 'annuler_message') {   // 10/12/2026 (SQL 155) : annuler un message programmé avant son envoi
        let fait = false
        try { fait = await rpc<boolean>('saisie_annuler_message', { p_dossier: id, p_id: p.req.message }) } catch { return json(req, 502, { error: 'Annulation impossible. Réessayez.' }) }
        return fait ? json(req, 200, { ok: true }) : json(req, 409, { error: 'Trop tard : ce message est déjà parti (ou déjà annulé).' })
      }
      if (p.req.action === 'piece') {
        const ref = p.req.ref
        let octets: Uint8Array | null = null, mime = 'image/jpeg'
        if (ref.type === 'photo') {
          const r = await fetch(`${url}/rest/v1/photos?id=eq.${ref.id}&dossier_id=eq.${id}&origine=eq.client&select=path_original`, { headers: H })
          const row = r.ok ? ((await r.json()) as { path_original: string }[])[0] : undefined
          // 02/12/2026 : aperçu = image réduite (~640 px) par Supabase, bien plus léger ; sinon l'original
          let f = row && p.req.apercu ? await fetch(`${url}/storage/v1/render/image/authenticated/photos/${row.path_original}?width=640&quality=70&resize=contain`, { headers: H }).catch(() => null) : null
          if (row && !f?.ok) f = await fetch(`${url}/storage/v1/object/photos/${row.path_original}`, { headers: H })
          if (f?.ok) { octets = new Uint8Array(await f.arrayBuffer()); const ct = f.headers.get('content-type'); if (ct?.startsWith('image/')) mime = ct }
        } else {
          const r = await fetch(`${url}/rest/v1/dossier_documents?id=eq.${ref.id}&dossier_id=eq.${id}&or=(kind.in.(attestation_client,carte_grise_client,identite_client),path.like.*%2Fconstapp%2F*)&select=id,path,bucket,enc,mime`, { headers: H })
          const row = r.ok ? ((await r.json()) as { id: string; path: string; bucket: string | null; enc: string | null; mime: string }[])[0] : undefined
          if (row) {
            mime = row.mime === 'application/pdf' || row.mime === 'application/zip' ? row.mime : 'image/jpeg'
            const f = await fetch(`${url}/storage/v1/object/${row.enc ? 'client-docs' : row.bucket || 'dossier-docs'}/${row.path}`, { headers: H })
            if (f.ok) {
              const brut = new Uint8Array(await f.arrayBuffer())
              const ring = parseKeyRing(env('DOC_ENCRYPTION_KEYS'), env('DOC_ENCRYPTION_KEY'))
              try { octets = row.enc ? (ring ? await decryptBytes(ring, brut, row.id) : null) : brut } catch { octets = null }
            }
          }
        }
        if (!octets) return json(req, 404, { error: 'Pièce indisponible.' })
        return new Response(new Uint8Array(octets).buffer as ArrayBuffer, { status: 200, headers: { ...cors(req), 'Content-Type': mime, 'Content-Disposition': 'inline', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })
      }

      // La fiche est ouverte : ses alertes sont vues
      apres(fetch(`${url}/rest/v1/saisie_alertes?dossier_id=eq.${id}&vu_at=is.null`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ vu_at: new Date().toISOString() }) }))
      const rappelsP = listerRappels(url, H, id)   // en parallèle de la lecture du dossier
      const piecesP = lirePieces()   // en parallèle de la lecture du dossier
      // 16/12/2026 (propriétaire) : suivi du lien en direct : 1re ouverture, dernière étape vue par le client
      const suiviP = Promise.all([
        fetch(`${url}/rest/v1/portal_events?dossier_id=eq.${id}&kind=eq.ouverture&select=created_at&order=created_at&limit=1`, { headers: H }).then((r) => (r.ok ? r.json() : [])).catch(() => []),
        fetch(`${url}/rest/v1/portal_events?dossier_id=eq.${id}&kind=eq.etape&select=detail,created_at&order=created_at.desc&limit=1`, { headers: H }).then((r) => (r.ok ? r.json() : [])).catch(() => []),
      ]) as Promise<[{ created_at: string }[], { detail: string | null; created_at: string }[]]>
      const [d, tk] = await Promise.all([
        fetch(`${url}/rest/v1/dossiers?id=eq.${id}&purged_at=is.null&select=*`, { headers: H }),
        fetch(`${url}/rest/v1/client_tokens?dossier_id=eq.${id}&kind=eq.portail&revoked_at=is.null&select=id,token_chiffre,sent_at,sent_channel,last_used_at,expires_at&order=created_at.desc&limit=1`, { headers: H }),
      ])
      const dos = d.ok ? ((await d.json()) as Record<string, unknown>[])[0] : undefined
      if (!dos) return json(req, 404, { error: 'Dossier introuvable.' })
      const t = tk.ok ? ((await tk.json()) as { id: string; token_chiffre: string | null; sent_at: string | null; sent_channel: string | null; last_used_at: string | null; expires_at: string }[])[0] : undefined
      let lien = ''
      const ring = parseKeyRing(env('DOC_ENCRYPTION_KEYS'), env('DOC_ENCRYPTION_KEY'))
      if (t?.token_chiffre && ring && new Date(t.expires_at) > new Date()) {
        try { lien = portalLink(env('PORTAL_BASE_URL').replace(/\/+$/, ''), new TextDecoder().decode(await decryptBytes(ring, unb64(t.token_chiffre), `portail:${t.id}`))) } catch { /* lien illisible : non affiché */ }
      }
      const { pieces, demandes, intervention } = await piecesP
      const champs = ['qualif', 'zone_revenus', 'categorie_revenus', 'pac_modele', 'telepro', 'lead_source', 'merci_a_envoyer', 'merci_envoye_at', 'tech_done_at', 'cadeau_id', 'cadeau_nom', 'cadeau_choisi_at', 'cadeau_annonce_at', 'date_intervention', 'heure_intervention', 'acquis_at', 'id', 'numero', 'statut', 'created_at', 'client_prenom', 'client_nom', 'client_telephone', 'client_email', 'client_adresse', 'elements_endommages', 'contexte_sinistre',
        'date_sinistre', 'date_declaration', 'lieu_sinistre', 'date_intervention', 'heure_intervention', 'plaque', 'marque', 'modele', 'assureur', 'franchise',
        // 02/12/2026 : presque tout le CRM dans la fiche de la saisie
        'vin', 'annee', 'n_contrat', 'n_sinistre', 'rg_dossier', 'calibrage_reponse', 'tech_contact_id', 'tech_envoye_at', 'pose_suspendue_at', 'pose_suspendue_raison', 'pose_suspendue_note', 'tech_facturation_at', 'nrp', 'source', 'vitrage',
        // 15/12/2026 (SQL 158) : alerte plaque, cession de créance, cadeau réglé / envoyé
        'alerte_plaque', 'verif_bdg', 'verif_bdg_at', 'cession_signee', 'cession_signee_at', 'cadeau_type', 'cadeau_valeur', 'cadeau_remis_at', 'cadeau_remis_par', 'etape_bureau',
        // 15/12/2026 : adresse d'intervention (saisie à la main, distincte de l'adresse de l’avis d’impôt)
        'rdv_adresse', 'rdv_commune']
      const techId = typeof dos.tech_contact_id === 'string' ? dos.tech_contact_id : ''
      const tech = techId ? ((await fetch(`${url}/rest/v1/contacts?id=eq.${techId}&select=prenom,nom,entreprise,telephone`, { headers: H }).then((r) => (r.ok ? r.json() : [])).catch(() => [])) as { prenom: string | null; nom: string | null; entreprise: string | null; telephone: string | null }[])[0] : undefined
      return json(req, 200, { technicien: tech ? { nom: tech.entreprise || [tech.prenom, tech.nom].filter(Boolean).join(' '), telephone: tech.telephone } : null, dossier: Object.fromEntries(champs.map((k) => [k, dos[k] ?? null])), lien, envoye: t?.sent_at ?? null, canal: t?.sent_channel ?? null, ouvert: t?.last_used_at ?? null, pieces, demandes, intervention, etape: typeof dos.etape_bureau === 'string' ? dos.etape_bureau : 'nouveau', rappels: await rappelsP, lien_suivi: await suiviP.then(([o, e]) => ({ premier: o[0]?.created_at ?? null, etape: e[0]?.detail ?? null, etape_at: e[0]?.created_at ?? null })) })
    }
    if (p.req.robot) return json(req, 200, { ok: true, numero: '' })   // leurre rempli : on ne dit rien
    const s = p.req.saisie
    const quota = hit('saisie-create', 200, 86400)   // en même temps que la recherche de doublons
    quota.catch(() => undefined)   // une erreur est relevée plus bas, à l'await

    // Même client, plusieurs voitures (23/11/2026) : jusqu'à MAX_DOSSIERS_CLIENT dossiers en cours (ni clos ni annulés) avec le même e-mail ou le
    // même numéro (9 derniers chiffres). Au-delà : refusé (erreur de saisie probable). Le contact de test n'est jamais limité.
    if (!contactTest(s.telephone, s.email)) {
      const neuf = s.telephone.replace(/\D/g, '').slice(-9)
      const ouverts = 'statut=not.in.(Clos,Annulé)'
      const [parMail, parTel] = await Promise.all([
        fetch(`${url}/rest/v1/dossiers?client_email=ilike.${encodeURIComponent(s.email.replace(/[\\%_*]/g, ''))}&${ouverts}&select=id&limit=50`, { headers: H }),
        fetch(`${url}/rest/v1/dossiers?client_telephone=like.*${neuf.slice(-2)}&${ouverts}&select=id,client_telephone&limit=2000`, { headers: H }),
      ])
      if (!parMail.ok || !parTel.ok) return json(req, 502, { error: 'Vérification impossible. Réessayez.' })
      const memes = new Set<string>(((await parMail.json()) as { id: string }[]).map((x) => x.id))
      for (const x of (await parTel.json()) as { id: string; client_telephone: string | null }[]) if ((x.client_telephone ?? '').replace(/\D/g, '').slice(-9) === neuf) memes.add(x.id)
      if (memes.size >= MAX_DOSSIERS_CLIENT) return json(req, 409, { error: `Ce client a déjà ${memes.size} dossiers en cours (${MAX_DOSSIERS_CLIENT} au maximum). Contactez Eco Habitat.` })
    }

    if (!(await quota)) return json(req, 429, { error: 'Trop de dossiers aujourd’hui. Réessayez demain ou appelez-nous.' })

    // 28/11/2026 : clé du formulaire → jamais deux dossiers pour un même envoi (le téléphone renvoie tout seul si le réseau coupe)
    if (s.cle) {
      const deja = async () => { const r = await fetch(`${url}/rest/v1/saisie_creations?cle=eq.${s.cle}&select=dossier_id,numero,created_at`, { headers: H }); return r.ok ? ((await r.json()) as { dossier_id: string | null; numero: string | null; created_at: string }[])[0] : undefined }
      const prendre = async () => { const r = await fetch(`${url}/rest/v1/saisie_creations?on_conflict=cle`, { method: 'POST', headers: { ...H, Prefer: 'resolution=ignore-duplicates,return=representation' }, body: JSON.stringify({ cle: s.cle }) }); return r.ok ? ((await r.json()) as unknown[]).length > 0 : null }
      let prise = await prendre()
      if (prise === false) {   // réservation abandonnée (envoi précédent planté avant la fin) : on la reprend
        const d = await deja()
        if (d && !d.dossier_id && Date.now() - new Date(d.created_at).getTime() > 45_000) { await fetch(`${url}/rest/v1/saisie_creations?cle=eq.${s.cle}&dossier_id=is.null`, { method: 'DELETE', headers: H }).catch(() => undefined); prise = await prendre() }
      }
      if (prise === null) return json(req, 502, { error: 'Enregistrement impossible. Réessayez.' })
      if (!prise) {   // déjà reçu : on rend le même dossier (ou « en cours » si le 1er envoi travaille encore)
        for (let i = 0; i < 8; i++) { const d = await deja(); if (d?.dossier_id) return json(req, 200, { ok: true, numero: d.numero ?? '', id: d.dossier_id, envoi: 'en cours', deja: true }); await new Promise((ok) => setTimeout(ok, 1000)) }
        return json(req, 503, { error: 'Enregistrement en cours… nouvel essai automatique.' })
      }
    }
    const lacher = () => s.cle ? fetch(`${url}/rest/v1/saisie_creations?cle=eq.${s.cle}&dossier_id=is.null`, { method: 'DELETE', headers: H }).catch(() => undefined) : Promise.resolve(undefined)

    // 1) Le dossier
    const ligne = {
      statut: 'Nouveau', client_prenom: s.prenom, client_nom: s.nom, client_telephone: s.telephone, client_email: s.email, client_adresse: s.adresse,
      ...(s.lat != null && s.lon != null ? { rdv_adresse: s.adresse, rdv_lat: s.lat, rdv_lon: s.lon, rdv_code_insee: s.insee, rdv_commune: s.commune } : {}),
      ...(s.vitrage ? { vitrage: s.vitrage } : {}), ...(s.plaque ? { plaque: s.plaque } : {}), ...(s.lieu ? { lieu_sinistre: s.lieu, lieu_sinistre_insee: s.lieu_insee } : {}), contexte_sinistre: s.circonstances, created_by: null,
      // CEE (SQL 171) : réponses de qualification, zone et catégorie de revenus calculée au barème
      qualif: s.qualif, zone_revenus: s.zone, categorie_revenus: resumeCee(s.qualif, s.zone).categorie,
      // SQL 173 : télépro = nom du lien de saisie nominatif utilisé (vide pour le lien principal)
      ...(lien.nom ? { telepro: lien.nom } : {}),
    }
    const creer = (corps: Record<string, unknown>) => fetch(`${url}/rest/v1/dossiers`, { method: 'POST', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify(corps) })
    let r = await creer({ ...ligne, elements_endommages: s.elements })
    // SQL 78 pas encore appliqué (colonne absente) : la liste part dans les circonstances, rien n'est perdu
    if (!r.ok && r.status === 400) r = await creer({ ...ligne, contexte_sinistre: [`Éléments endommagés : ${s.elements.join(', ')}`, s.circonstances].filter(Boolean).join('\n') })
    if (!r.ok) { console.log(JSON.stringify({ erreur: 'saisie-create', status: r.status })); await lacher(); return json(req, 502, { error: 'Enregistrement impossible. Réessayez.' }) }
    const dos = ((await r.json()) as { id: string; numero: string }[])[0]
    if (!dos) { await lacher(); return json(req, 502, { error: 'Enregistrement impossible. Réessayez.' }) }
    if (s.cle) await fetch(`${url}/rest/v1/saisie_creations?cle=eq.${s.cle}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ dossier_id: dos.id, numero: dos.numero }) }).catch(() => undefined)
    // La réponse part dès que le dossier existe (23/11/2026) : journal, lien au client et e-mail au bureau se font juste après, sans faire attendre l'écran.
    apres((async () => {
    await fetch(`${url}/rest/v1/audit_log`, { method: 'POST', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ dossier_id: dos.id, user_id: null, action: 'saisie_formulaire', details: s.lead_id ? { lead: s.lead_id } : {} }) }).catch(() => undefined)
    // Dossier créé depuis un lead de pub : le lead quitte l'onglet « Leads » (gagné, rattaché au dossier)
    if (s.lead_id) await fetch(`${url}/rest/v1/leads?id=eq.${s.lead_id}&dossier_id=is.null`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ dossier_id: dos.id, statut: 'Gagné', stade: 'client' }) }).catch(() => undefined)
    // 07/12/2026 : le commentaire écrit sur le lead passe dans la messagerie du dossier
    // CEE : les réponses de qualification, en clair, dans la messagerie du dossier
    await rpc('saisie_message', { p_dossier: dos.id, p_body: `🏠 Qualification\n${resumeCee(s.qualif, s.zone).texte}`, p_pour: 'equipe' }).catch(() => undefined)
    if (s.lead_id) {
      const lc = await fetch(`${url}/rest/v1/leads?id=eq.${s.lead_id}&select=commentaire`, { headers: H }).then((x) => (x.ok ? x.json() : [])).catch(() => []) as { commentaire?: string | null }[]
      const com = lc[0]?.commentaire?.trim()
      if (com) await rpc('saisie_message', { p_dossier: dos.id, p_body: `📝 Commentaire noté sur le lead : ${com}`, p_pour: 'equipe' }).catch(() => undefined)
      await fetch(`${url}/rest/v1/leads?id=eq.${s.lead_id}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ brouillon: null }) }).catch(() => undefined)
    }

    // 2) 17/12/2026 (Eco Habitat) : le lien du client NE part PLUS à la création. Il s'envoie à la main depuis la fiche du dossier
    //    (bouton « Envoyer le lien », action « renvoyer »), quand le télépro le décide.
    const base = env('PORTAL_BASE_URL').replace(/\/+$/, ''), bkey = env('BREVO_API_KEY'), sender = env('BREVO_SENDER_EMAIL'), senderName = env('BREVO_SENDER_NAME') || 'Eco Habitat'
    const canal = 'non envoyé'

    // 3) Le bureau est prévenu
    // e-mail au bureau coupé le 26/11/2026 (notification « Nouveau dossier » seulement)
    const to = false as boolean ? env('LEAD_NOTIFY_EMAIL') || sender : ''
    if (bkey && sender && to) {
      const mail = mailBureau({ numero: dos.numero ?? '', client: `${s.prenom} ${s.nom}`, telephone: s.telephone, email: s.email, elements: s.elements.join(', '),
        dateSinistre: (() => { const c = resumeCee(s.qualif, s.zone).categorie; return c ? CATEGORIE_LABEL[c] : 'Fiche à calculer' })(), envoi: canal === 'email+sms' ? 'envoyé par SMS et e-mail' : canal === 'non envoyé' ? 'NON envoyé : à envoyer depuis le CRM' : `envoyé par ${canal === 'email' ? 'e-mail' : 'SMS'} seulement`,
        crmUrl: `${base}/crm/dossiers/${dos.id}`, baseUrl: base })
      await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': bkey, 'Content-Type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ ...brevoEmailPayload({ senderName, senderEmail: sender, to, mail }), tags: ['saisie-formulaire'] }) }).catch(() => undefined)
    }
    })())
    return json(req, 200, { ok: true, numero: dos.numero, id: dos.id, envoi: 'manuel' })
  } catch {
    console.log(JSON.stringify({ erreur: 'saisie' }))
    return json(req, 500, { error: 'Une erreur est survenue. Réessayez.' })
  }
})
