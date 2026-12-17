// Envoi du lien client (e-mail Brevo, SMS en option). Appelée par l'interne connecté (opérateur ou super administrateur).
// Déploiement : voir docs/CLIENT_PORTAL.md. Secrets : BREVO_API_KEY, BREVO_SENDER_EMAIL, BREVO_SENDER_NAME, PORTAL_BASE_URL,
// et pour le SMS (AllMySMS, comme partout ailleurs ; désactivé tant que ALLMYSMS_LOGIN / ALLMYSMS_API_KEY sont absents) : voir _shared/sms.ts. SUPABASE_URL / SUPABASE_ANON_KEY sont fournis par Supabase.
// Aucune donnée personnelle (e-mail, téléphone, nom) dans les journaux.
import { generateToken, sha256Hex } from '../_shared/token.ts'
import { brevoEmailPayload, buildEmail, buildSms, normalizePhone, parseSend, portalLink } from './lib.ts'
import { zoneDossier } from '../_shared/photos-vitrage.ts'
import { sendAllMySms, smsConfig } from '../_shared/sms.ts'
import { decryptBytes, encryptBytes, parseKeyRing } from '../_shared/crypto.ts'

// Un seul lien par dossier (22/11/2026) : le jeton est gardé chiffré (client_tokens.token_chiffre, clé DOC_ENCRYPTION_KEYS) pour être renvoyé
// à l'identique (renvoi, relance) et affiché au bureau. Nouveau lien seulement au premier envoi, si l'ancien a expiré, ou sur « Régénérer ».
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u))
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
const aad = (tokenId: string) => `portail:${tokenId}`

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Max-Age': '86400', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const BREVO = 'https://api.brevo.com/v3'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), anon = env('SUPABASE_ANON_KEY'), key = env('BREVO_API_KEY'), base = env('PORTAL_BASE_URL')
  const senderEmail = env('BREVO_SENDER_EMAIL'), senderName = env('BREVO_SENDER_NAME') || 'Eco Habitat'
  if (!url || !anon || !key || !base || !senderEmail) return json(503, { error: 'Envoi non configuré.' })

  const auth = req.headers.get('authorization') ?? ''
  if (!/^Bearer\s+\S+$/.test(auth)) return json(401, { error: 'Non connecté.' })
  const user = { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' }

  let body: unknown
  try { body = JSON.parse(await req.text().then((t) => (t.length > 2000 ? '' : t))) } catch { return json(400, { error: 'Requête invalide.' }) }
  const p = parseSend(body)
  if (!p.ok) return json(400, { error: p.error })
  const { dossier_id, ttl_days, motif, message, voir, regenerer } = p.req
  const svc = env('SUPABASE_SERVICE_ROLE_KEY'), ring = parseKeyRing(env('DOC_ENCRYPTION_KEYS'), env('DOC_ENCRYPTION_KEY'))
  const S = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }

  // Le dossier est lu avec le jeton de l'appelant : la base refuse tout ce qui n'est pas permis (opérateur / super administrateur seulement)
  const dr = await fetch(`${url}/rest/v1/dossiers?id=eq.${dossier_id}&select=client_prenom,client_email,client_telephone,vitrage,elements_endommages`, { headers: user })
  if (!dr.ok) return json(dr.status === 401 ? 401 : 403, { error: 'Accès refusé.' })
  const d = ((await dr.json()) as { client_prenom: string | null; client_email: string | null; client_telephone: string | null; vitrage: string | null; elements_endommages: string[] | null }[])[0]
  if (!d) return json(404, { error: 'Dossier introuvable.' })
  const email = d.client_email?.trim() ?? ''
  const phone = normalizePhone(d.client_telephone)
  const smsCfg = smsConfig(env)
  // Le SMS accompagne toujours le lien dès qu'il est possible (AllMySMS configuré et mobile valide) ; sinon l'e-mail part seul, sans erreur.
  const wantSms = !!smsCfg && !!phone

  // Réservé au bureau (opérateur, super administrateur) : un technicien lit ses dossiers mais ne doit jamais obtenir le lien du client
  const st = await fetch(`${url}/rest/v1/rpc/is_staff`, { method: 'POST', headers: user, body: '{}' })
  if (!st.ok || (await st.json()) !== true) return json(403, { error: 'Accès refusé.' })
  // 1) Le lien actuel du client (valable, gardé chiffré), sauf demande de régénération
  let tokenId = '', link = '', nouveau = false
  if (!regenerer && svc && ring) {
    const a = await fetch(`${url}/rest/v1/client_tokens?dossier_id=eq.${dossier_id}&kind=eq.portail&revoked_at=is.null&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&token_chiffre=not.is.null&select=id,token_chiffre&order=created_at.desc&limit=1`, { headers: S })
    const row = a.ok ? ((await a.json()) as { id: string; token_chiffre: string }[])[0] : undefined
    if (row) {
      try { link = portalLink(base, new TextDecoder().decode(await decryptBytes(ring, unb64(row.token_chiffre), aad(row.id)))); tokenId = row.id } catch { console.log(JSON.stringify({ erreur: 'dechiffrement-lien' })) }
    }
  }
  if (voir) return json(200, { link: link || null })   // afficher le lien au bureau, sans rien envoyer
  if (!email) return json(400, { error: 'Renseigne d’abord l’e-mail du client.' })

  // 2) Pas de lien valable (premier envoi, expiré) ou régénération : nouveau lien, gardé chiffré ; l'ancien cesse de marcher
  if (!link) {
    const token = generateToken()
    const issue = await fetch(`${url}/rest/v1/rpc/issue_client_token`, { method: 'POST', headers: user, body: JSON.stringify({ p_dossier: dossier_id, p_hash: await sha256Hex(token), p_ttl_days: ttl_days }) })
    if (!issue.ok) {
      const e = (await issue.json().catch(() => ({}))) as { code?: string; message?: string }
      return json(e.code === 'P0001' ? 400 : 403, { error: e.code === 'P0001' ? e.message : 'Accès refusé.' })
    }
    tokenId = (await issue.json()) as string
    link = portalLink(base, token); nouveau = true
    if (svc && ring) {
      const c = b64(await encryptBytes(ring, new TextEncoder().encode(token), aad(tokenId)))
      const w = await fetch(`${url}/rest/v1/client_tokens?id=eq.${tokenId}`, { method: 'PATCH', headers: S, body: JSON.stringify({ token_chiffre: c }) })
      if (!w.ok) console.log(JSON.stringify({ erreur: 'lien-chiffre', status: w.status }))   // SQL 75 absent : le lien marche, il ne pourra juste pas être renvoyé à l'identique
    }
  } else if (svc) {
    // même lien : sa validité est prolongée à chaque envoi
    await fetch(`${url}/rest/v1/client_tokens?id=eq.${tokenId}`, { method: 'PATCH', headers: S, body: JSON.stringify({ expires_at: new Date(Date.now() + ttl_days * 86400_000).toISOString() }) }).catch(() => undefined)
  }
  const expires = new Date(Date.now() + ttl_days * 86400_000)
  const bh = { 'api-key': key, 'Content-Type': 'application/json', accept: 'application/json' }
  // si l'e-mail ne part pas : un lien tout neuf est retiré ; le lien actuel du client, lui, n'est jamais touché
  const revoke = () => (nouveau ? fetch(`${url}/rest/v1/rpc/revoke_client_token`, { method: 'POST', headers: user, body: JSON.stringify({ p_id: tokenId }) }).catch(() => undefined) : Promise.resolve(undefined))

  // 2) E-mail (obligatoire), puis SMS (option). Si l'e-mail échoue, le lien est révoqué : rien n'a été envoyé.
  const mail = await fetch(`${BREVO}/smtp/email`, { method: 'POST', headers: bh, body: JSON.stringify(brevoEmailPayload({ senderName, senderEmail, to: email, mail: buildEmail({ prenom: d.client_prenom, link, expires, motif, message, baseUrl: base, zone: zoneDossier(d) }) })) })
  if (!mail.ok) { console.log(JSON.stringify({ erreur: 'brevo-email', status: mail.status })); await revoke(); return json(502, { error: 'L’e-mail n’a pas pu être envoyé. Réessaie.' }) }
  let channel: 'email' | 'email+sms' = 'email', smsFailed = false
  if (wantSms && phone) {
    if (await sendAllMySms(smsCfg!, phone, buildSms({ link }))) channel = 'email+sms'; else smsFailed = true   // seul SMS qui contient un lien : celui du portail
  }

  // 3) Traçabilité (journal : lien_envoye)
  const mark = await fetch(`${url}/rest/v1/rpc/mark_client_token_sent`, { method: 'POST', headers: user, body: JSON.stringify({ p_id: tokenId, p_channel: channel }) })
  if (!mark.ok) console.log(JSON.stringify({ erreur: 'mark-sent' }))
  // Pourquoi pas de SMS (affiché au bureau) : numéro absent ou pas un portable, ou service SMS non configuré
  const smsAbsent = wantSms ? null : !phone ? 'numero' : 'config'
  // Le lien est rendu au bureau (appelant déjà autorisé sur ce dossier) pour le copier-coller ; jamais stocké en clair.
  return json(200, { token_id: tokenId, expires_at: expires.toISOString(), channel, sms_failed: smsFailed, sms_absent: smsAbsent, link, nouveau })
})
