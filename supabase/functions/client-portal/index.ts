// Portail client : l'API du lien à jeton (sans compte). Déploiement : voir docs/CLIENT_PORTAL.md (sans vérification JWT : le jeton du lien fait foi).
// Secrets fournis par Supabase : SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY. À définir : PORTAL_BASE_URL (ou PORTAL_ALLOWED_ORIGINS), PORTAL_RATE_SALT.
// Aucune donnée personnelle dans les journaux : seulement des codes.
import { buildRequest, bytesToBase64, EXTRACT_SLOTS, parseResponse } from './extract.ts'
import { pieceDuSlot, verifierVehicule } from '../_shared/verif-vehicule.ts'
import { generateToken, sha256Hex } from '../_shared/token.ts'
import { brevoEmailPayload, buildDeclaredEmail, buildOtpEmail, normalizePhone } from '../send-client-link/lib.ts'
import { availableChannels, codeHash, generateCode, smsText } from '../_shared/otp.ts'
import { sendAllMySms, smsConfig } from '../_shared/sms.ts'
import { ALG, decryptBytes, encryptBytes, parseKeyRing } from '../_shared/crypto.ts'
import { isJpeg, isPdf, ipKey, LIMITS, MAX_PDF_BYTES, MAX_PHOTO_BYTES, parseMeta, parseRequest, SLOT_RE, TOKEN_RE, tokenHash } from './lib.ts'

const env = (k: string) => Deno.env.get(k) ?? ''

function allowedOrigins(): string[] {
  const list = (env('PORTAL_ALLOWED_ORIGINS') || env('PORTAL_BASE_URL')).split(',').map((s) => s.trim()).filter(Boolean)
  return list.map((u) => { try { return new URL(u).origin } catch { return '' } }).filter(Boolean)
}
function cors(req: Request): Record<string, string> {
  const o = req.headers.get('origin') ?? ''
  const base: Record<string, string> = { 'Access-Control-Allow-Headers': 'content-type, x-portal-token, x-portal-slot, x-portal-meta', 'Access-Control-Max-Age': '86400', 'Access-Control-Allow-Methods': 'POST, OPTIONS', Vary: 'Origin' }
  return allowedOrigins().includes(o) ? { ...base, 'Access-Control-Allow-Origin': o } : base
}
const NOSTORE_HEADERS = (req: Request): Record<string, string> => ({ ...cors(req), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
const json = (req: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })

class SqlError extends Error { constructor(public userFacing: boolean, m: string) { super(m) } }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) })
  if (req.method !== 'POST') return json(req, 405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), svc = env('SUPABASE_SERVICE_ROLE_KEY'), salt = env('PORTAL_RATE_SALT'), encKey = parseKeyRing(env('DOC_ENCRYPTION_KEYS'))
  if (!url || !svc || !salt || allowedOrigins().length === 0) return json(req, 503, { error: 'Service non configuré.' })
  const origin = req.headers.get('origin')
  if (origin && !allowedOrigins().includes(origin)) return json(req, 403, { error: 'Origine non autorisée.' })

  const H = { apikey: svc, Authorization: `Bearer ${svc}` }
  async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    const r = await fetch(`${url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify(args) })
    if (r.ok) { const t = await r.text(); return (t ? JSON.parse(t) : null) as T }
    const e = (await r.json().catch(() => ({}))) as { code?: string; message?: string }
    // P0001 = erreur levée volontairement par nos fonctions (message déjà en français, sans donnée personnelle)
    throw new SqlError(e.code === 'P0001', e.code === 'P0001' ? String(e.message) : 'erreur base')
  }

  // Lecture IA du document (avis d’impôt / attestation), après la réponse au client. Ne bloque ni n'échoue jamais le dépôt.
  async function extract(dossier: string, tokenId: string, slot: string, mime: 'image/jpeg' | 'application/pdf', bytes: Uint8Array) {
    const key = env('OPENAI_API_KEY')
    if (!key || !(EXTRACT_SLOTS as readonly string[]).includes(slot)) return
    try {
      if (!(await rpc<boolean>('portal_hit', { p_bucket: `ai:${tokenId}`, p_limit: 12, p_window_s: 3600 }))) return
      const r = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(buildRequest(env('OPENAI_MODEL') || 'gpt-6.1-terra', mime, bytesToBase64(bytes))) })
      if (!r.ok) { console.log(JSON.stringify({ erreur: 'openai', status: r.status })); return }
      const data = parseResponse(await r.json())
      if (!data) return
      await rpc('portal_apply_extraction', { p_dossier: dossier, p_data: data })
      { const piece = pieceDuSlot(slot); if (piece) await verifierVehicule(url, H, dossier, piece, data) }   // 15/12/2026 : plaque avis d’impôt ↔ assurance
      await rpc('portal_auto_advance', { p_dossier: dossier }).catch(() => undefined)
    } catch { console.log(JSON.stringify({ erreur: 'extraction' })) }
  }

  try {
    const ip = await ipKey(req.headers.get('x-forwarded-for'), salt)   // la DERNIÈRE valeur (ajoutée par la plate-forme), jamais celle fournie par le client
    if (!(await rpc<boolean>('portal_hit', { p_bucket: `ip:${ip}`, p_limit: LIMITS.ip.limit, p_window_s: LIMITS.ip.window })))
      return json(req, 429, { error: 'Trop de demandes. Réessayez dans quelques minutes.' })

    const ctype = req.headers.get('content-type') ?? ''
    const isPdfUp = ctype.startsWith('application/pdf'), isPhoto = ctype.startsWith('image/jpeg') || isPdfUp
    let token = '', body: ReturnType<typeof parseRequest> | null = null, bytes: Uint8Array | null = null
    if (isPhoto) {
      token = req.headers.get('x-portal-token') ?? ''
      const len = Number(req.headers.get('content-length') ?? 0)
      const max = isPdfUp ? MAX_PDF_BYTES : MAX_PHOTO_BYTES
      if (len > max) return json(req, 413, { error: 'Fichier trop volumineux.' })
      bytes = new Uint8Array(await req.arrayBuffer())
      if (bytes.length > max) return json(req, 413, { error: 'Fichier trop volumineux.' })
    } else {
      body = parseRequest(await req.text())
      if (!body.ok) return json(req, 400, { error: body.error })
      token = body.req.token
    }
    if (!TOKEN_RE.test(token)) {
      if (!(await rpc<boolean>('portal_hit', { p_bucket: `bad:${ip}`, p_limit: LIMITS.bad.limit, p_window_s: LIMITS.bad.window }))) return json(req, 429, { error: 'Trop de demandes. Réessayez dans quelques minutes.' })
      return json(req, 404, { error: 'Ce lien n’est plus valable.' })
    }

    if (body && body.ok && body.req.action === 'ping') {   // présence : marque « vu à l'instant » sans compter une nouvelle ouverture
      await fetch(`${url}/rest/v1/client_tokens?token_hash=eq.${await tokenHash(token)}&revoked_at=is.null&expires_at=gt.${encodeURIComponent(new Date().toISOString())}`,
        { method: 'PATCH', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ last_used_at: new Date().toISOString() }) }).catch(() => undefined)
      return json(req, 200, { ok: true })
    }
    // Page de suivi. Avec SUIVI_OTP_REQUIRED=1, elle n'affiche rien sans une session ouverte par un code reçu par SMS ou e-mail (suivi_send → suivi_verify).
    // Sans ce réglage : comportement d'avant (le lien seul suffit). Les codes et sessions ne sont stockés que sous forme d'empreinte (supabase/44).
    if (body && body.ok && (body.req.action === 'suivi' || body.req.action === 'suivi_info' || body.req.action === 'suivi_send' || body.req.action === 'suivi_verify')) {
      const r = body.req, h = await tokenHash(token), otpRequired = env('SUIVI_OTP_REQUIRED') === '1', sms = smsConfig(env)
      const badLink = async () => {
        if (!(await rpc<boolean>('portal_hit', { p_bucket: `bad:${ip}`, p_limit: LIMITS.bad.limit, p_window_s: LIMITS.bad.window }))) return json(req, 429, { error: 'Trop de demandes. Réessayez dans quelques minutes.' })
        return json(req, 404, { error: 'Ce lien de suivi n’est plus valable.' })
      }
      const sessionOk = async (s?: string) => !!s && (await rpc<boolean>('suivi_session_ok', { p_hash: h, p_session_hash: await sha256Hex(s) }))
      type Target = { dossier_id: string; prenom: string | null; telephone: string | null; email: string | null }

      if (r.action === 'suivi') {
        const suivi = (await rpc<Record<string, unknown> | null>('portal_suivi', { p_hash: h })) ?? (await rpc<Record<string, unknown> | null>('portal_suivi_portail', { p_hash: h }))   // lien de suivi (e-mail) ou lien du portail
        if (!suivi) return badLink()
        if (otpRequired && !(await sessionOk(r.session))) return json(req, 401, { error: 'Vérification requise.', otp: true })
        return json(req, 200, suivi)
      }
      const target = await rpc<Target | null>('suivi_otp_target', { p_hash: h })
      if (!target) return badLink()
      const channels = availableChannels({ telephone: target.telephone, email: target.email, smsEnabled: !!sms }, normalizePhone)

      if (r.action === 'suivi_info') return json(req, 200, { required: otpRequired, verified: otpRequired ? await sessionOk(r.session) : true, channels })

      if (!otpRequired) return json(req, 400, { error: 'La vérification par code n’est pas activée.' })

      if (r.action === 'suivi_send') {
        if (!(await rpc<boolean>('portal_hit', { p_bucket: `otpsend:${ip}`, p_limit: LIMITS.otpSend.limit, p_window_s: LIMITS.otpSend.window }))) return json(req, 429, { error: 'Trop de demandes. Réessayez dans quelques minutes.' })
        const chosen = channels.find((c) => c.channel === r.channel)
        if (!chosen) return json(req, 400, { error: 'Ce moyen n’est pas disponible pour ce dossier.' })
        const code = generateCode()
        try { await rpc('suivi_otp_issue', { p_hash: h, p_channel: chosen.channel, p_code_hash: await codeHash(code, h, salt), p_ttl_s: 600 }) }
        catch (e) { if (e instanceof SqlError && e.userFacing) return json(req, 429, { error: e.message }); throw e }
        let sent = false
        if (chosen.channel === 'sms') {
          const to = normalizePhone(target.telephone)
          sent = !!sms && !!to && (await sendAllMySms(sms, to, smsText(code)))
        } else {
          const base = env('PORTAL_BASE_URL'), bkey = env('BREVO_API_KEY'), sender = env('BREVO_SENDER_EMAIL')
          if (bkey && sender && target.email) {
            const mail = buildOtpEmail({ prenom: target.prenom, code, baseUrl: base })
            const m = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': bkey, 'Content-Type': 'application/json', accept: 'application/json' },
              body: JSON.stringify({ ...brevoEmailPayload({ senderName: env('BREVO_SENDER_NAME') || 'Eco Habitat', senderEmail: sender, to: target.email, toName: target.prenom, mail }), tags: ['code-suivi'] }) }).catch(() => null)
            sent = !!m?.ok
            if (!sent) console.log(JSON.stringify({ erreur: 'brevo-otp', status: m?.status ?? 0 }))
          }
        }
        if (!sent) return json(req, 502, { error: 'L’envoi du code a échoué. Réessayez dans une minute ou choisissez l’autre moyen.' })
        return json(req, 200, { ok: true, to: chosen.to, channel: chosen.channel })
      }

      // suivi_verify
      if (!(await rpc<boolean>('portal_hit', { p_bucket: `otptry:${ip}`, p_limit: LIMITS.otpTry.limit, p_window_s: LIMITS.otpTry.window }))) return json(req, 429, { error: 'Trop d’essais. Réessayez dans quelques minutes.' })
      const res = await rpc<{ ok: boolean; restants?: number; verrouille?: boolean }>('suivi_otp_check', { p_hash: h, p_code_hash: await codeHash(r.code, h, salt) })
      if (!res.ok) {
        if (res.verrouille) return json(req, 403, { error: 'Code expiré ou trop d’essais. Demandez un nouveau code.', locked: true })
        const n = res.restants ?? 0
        return json(req, 403, { error: `Code incorrect. Il vous reste ${n} essai${n > 1 ? 's' : ''}.`, restants: n })
      }
      const session = generateToken()
      const exp = await rpc<string>('suivi_session_issue', { p_hash: h, p_session_hash: await sha256Hex(session), p_ttl_hours: 12 })
      return json(req, 200, { session, expires_at: exp })
    }

    const link = await rpc<{ token_id: string; dossier_id: string; expires_at: string } | null>('portal_open', { p_hash: await tokenHash(token) })
    if (!link) {
      if (!(await rpc<boolean>('portal_hit', { p_bucket: `bad:${ip}`, p_limit: LIMITS.bad.limit, p_window_s: LIMITS.bad.window }))) return json(req, 429, { error: 'Trop de demandes. Réessayez dans quelques minutes.' })
      return json(req, 404, { error: 'Ce lien n’est plus valable. Demandez-en un nouveau à notre équipe.' })
    }
    const state = async () => ({ ...(await rpc<Record<string, unknown>>('portal_state', { p_dossier: link.dossier_id })), expires_at: link.expires_at })
    // Suivi du lien (étape 74) : jamais bloquant (SQL 74 absent, base lente…), aucune donnée personnelle
    const trace = (kind: string, detail: string | null) => rpc('portal_log_event', { p_dossier: link.dossier_id, p_token: link.token_id, p_kind: kind, p_detail: detail }).catch(() => undefined)
    // « ouverture » : une fois par visite (le portail se relit toutes les 15 s ; sans ce garde-fou le suivi en noterait une à chaque fois)
    if (body && body.ok && body.req.action === 'state' && await rpc<boolean>('portal_hit', { p_bucket: `open:${link.token_id}`, p_limit: 1, p_window_s: 1800 }).catch(() => false)) await trace('ouverture', null)
    if (body && body.ok && body.req.action === 'event') {
      if (await rpc<boolean>('portal_hit', { p_bucket: `event:${link.token_id}`, p_limit: 300, p_window_s: 3600 })) await trace(body.req.kind, body.req.detail)
      return json(req, 200, { ok: true })
    }

    if (bytes) {
      if (!(await rpc<boolean>('portal_hit', { p_bucket: `photo:${link.token_id}`, p_limit: LIMITS.photo.limit, p_window_s: LIMITS.photo.window })))
        return json(req, 429, { error: 'Trop de photos envoyées. Réessayez plus tard.' })
      const slot = req.headers.get('x-portal-slot') ?? ''
      if (!SLOT_RE.test(slot)) return json(req, 400, { error: 'Pièce inconnue.' })
      if (slot === 'cl_memo_assurance' || slot === 'cl_carte_grise' || slot === 'cl_identite') {
        // Pièces sensibles (photo ou PDF) : chiffrées AES-256-GCM ici, avant stockage, dans le bucket client-docs (clé de service seule).
        // L'empreinte enregistrée est celle du document en clair ; la lecture IA se fait sur les octets en clair encore en mémoire.
        const mime: 'image/jpeg' | 'application/pdf' = isPdfUp ? 'application/pdf' : 'image/jpeg'
        if (isPdfUp ? !isPdf(bytes) : !isJpeg(bytes)) return json(req, 415, { error: isPdfUp ? 'Le fichier doit être un PDF.' : 'Format de photo non pris en charge.' })
        if (!encKey) return json(req, 503, { error: 'Service non configuré.' })
        const did = crypto.randomUUID(), dpath = `${link.dossier_id}/${did}.bin`
        const sealed = await encryptBytes(encKey, bytes, did)
        const dup = await fetch(`${url}/storage/v1/object/client-docs/${dpath}`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/octet-stream', 'x-upsert': 'false' }, body: sealed })
        if (!dup.ok) return json(req, 502, { error: 'Envoi impossible. Réessayez.' })
        try { await rpc('portal_register_doc', { p_dossier: link.dossier_id, p_id: did, p_slot: slot, p_sha: await sha256Bytes(bytes), p_size: bytes.length, p_mime: mime, p_enc: ALG }) }
        catch (e) { await fetch(`${url}/storage/v1/object/client-docs/${dpath}`, { method: 'DELETE', headers: H }).catch(() => undefined); throw e }
        await rpc('portal_auto_advance', { p_dossier: link.dossier_id }).catch(() => undefined)
        await trace('photo', slot)
        // notification : par la base (SQL 91, déclencheurs photos et documents), plus ici
        const res = json(req, 200, await state())
        ;(globalThis as unknown as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(extract(link.dossier_id, link.token_id, slot, mime, bytes))
        return res
      }
      if (isPdfUp) return json(req, 400, { error: 'Pour cette pièce, prenez une photo.' })
      if (!isJpeg(bytes)) return json(req, 415, { error: 'Format de photo non pris en charge.' })
      const id = crypto.randomUUID(), path = `${link.dossier_id}/${id}/original.jpg`
      const up = await fetch(`${url}/storage/v1/object/photos/${path}`, { method: 'POST', headers: { ...H, 'Content-Type': 'image/jpeg', 'x-upsert': 'false' }, body: bytes })
      if (!up.ok) return json(req, 502, { error: 'Envoi impossible. Réessayez.' })
      try {
        // Contrôles qualité faits sur le téléphone (flou, sombre, reflets, « envoyée quand même ») : l'équipe les voit ; jamais bloquants
        const meta = parseMeta(req.headers.get('x-portal-meta'))
        await rpc('portal_register_photo', { p_dossier: link.dossier_id, p_id: id, p_slot: slot, p_sha: await sha256Bytes(bytes), p_ua: req.headers.get('user-agent'), p_meta: meta })
        // 02/12/2026 : device_time = quand la photo a été PRISE (avant : l'heure d'envoi) ; server_time reste l'heure de réception
        if (meta?.prise) await fetch(`${url}/rest/v1/photos?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ device_time: meta.prise }) }).catch(() => undefined)
      } catch (e) {
        await fetch(`${url}/storage/v1/object/photos/${path}`, { method: 'DELETE', headers: H }).catch(() => undefined)
        throw e
      }
      await rpc('portal_auto_advance', { p_dossier: link.dossier_id }).catch(() => undefined)
      await trace('photo', slot)
        // notification : par la base (SQL 91, déclencheurs photos et documents), plus ici
      const res = json(req, 200, await state())
      ;(globalThis as unknown as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(extract(link.dossier_id, link.token_id, slot, 'image/jpeg', bytes))
      return res
    }

    if (body && body.ok && body.req.action === 'doc') {
      // Le client revoit la dernière version de SA pièce (jeton de dépôt actif) : avis d’impôt / attestation déchiffrées à la volée, photos du pare-brise telles quelles
      const slot = body.req.slot
      if (!(await rpc<boolean>('portal_hit', { p_bucket: `doc:${link.token_id}`, p_limit: 60, p_window_s: 3600 })))
        return json(req, 429, { error: 'Trop de demandes. Réessayez dans quelques minutes.' })
      const bin = { ...NOSTORE_HEADERS(req), 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline' }
      if (slot === 'cl_memo_assurance' || slot === 'cl_carte_grise' || slot === 'cl_identite') {
        // CEE : cl_carte_grise = avis d'impôt, cl_memo_assurance = taxe foncière, cl_identite = carte d'identité (SQL 170)
        const kind = slot === 'cl_memo_assurance' ? 'attestation_client' : slot === 'cl_identite' ? 'identite_client' : 'carte_grise_client'
        const rows = await (await fetch(`${url}/rest/v1/dossier_documents?dossier_id=eq.${link.dossier_id}&kind=eq.${kind}&order=created_at.desc&limit=1&select=id,path,bucket,enc,mime`, { headers: H })).json() as { id: string; path: string; bucket: string; enc: string | null; mime: string }[]
        const d = rows[0]
        if (d && d.bucket === 'client-docs' && d.enc && encKey) {
          const f = await fetch(`${url}/storage/v1/object/client-docs/${d.path}`, { headers: H })
          if (!f.ok) return json(req, 404, { error: 'Pièce indisponible.' })
          try { return new Response(await decryptBytes(encKey, new Uint8Array(await f.arrayBuffer()), d.id), { headers: { ...bin, 'Content-Type': d.mime === 'application/pdf' ? 'application/pdf' : 'image/jpeg' } }) }
          catch { return json(req, 500, { error: 'Pièce illisible.' }) }
        }
      }
      const ph = await (await fetch(`${url}/rest/v1/photos?dossier_id=eq.${link.dossier_id}&step_key=eq.${slot}&origine=eq.client&order=server_time.desc&limit=1&select=path_original`, { headers: H })).json() as { path_original: string }[]
      if (!ph[0]) return json(req, 404, { error: 'Pièce indisponible.' })
      const f = await fetch(`${url}/storage/v1/object/photos/${ph[0].path_original}`, { headers: H })
      if (!f.ok) return json(req, 404, { error: 'Pièce indisponible.' })
      return new Response(await f.arrayBuffer(), { headers: { ...bin, 'Content-Type': 'image/jpeg' } })
    }
    if (body && body.ok && body.req.action === 'declare') {
      // « Enregistrer ma déclaration » : daté une seule fois ; à la première fois, lien de suivi + e-mail de confirmation (Brevo)
      const r = await rpc<{ premiere: boolean; declared_at: string }>('portal_declare', { p_dossier: link.dossier_id })
      await trace('declaration', null)
      // notification « déclaration terminée » : par la base (SQL 91)
      let suiviLink: string | null = null
      if (r.premiere) {
        const base = env('PORTAL_BASE_URL'), bkey = env('BREVO_API_KEY'), sender = env('BREVO_SENDER_EMAIL')
        const t = generateToken()
        await rpc('issue_suivi_token', { p_dossier: link.dossier_id, p_hash: await sha256Hex(t), p_ttl_days: 400 })
        suiviLink = `${base.replace(/\/+$/, '')}/suivi/${t}`
        const d = await (await fetch(`${url}/rest/v1/dossiers?id=eq.${link.dossier_id}&select=numero,client_prenom,client_email`, { headers: H })).json() as { numero: string; client_prenom: string | null; client_email: string | null }[]
        const dos = d[0]
        if (dos?.client_email && bkey && sender) {
          const mail = buildDeclaredEmail({ prenom: dos.client_prenom, numero: dos.numero, suiviLink, baseUrl: base })
          const m = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': bkey, 'Content-Type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ ...brevoEmailPayload({ senderName: env('BREVO_SENDER_NAME') || 'Eco Habitat', senderEmail: sender, to: dos.client_email, toName: dos.client_prenom, mail }), tags: ['declaration-confirmee'] }) }).catch(() => null)
          if (!m?.ok) console.log(JSON.stringify({ erreur: 'brevo-declare', status: m?.status ?? 0 }))
        }
      }
      return json(req, 200, { ...(await state()), declared_at: r.declared_at, suivi_link: suiviLink })
    }
    if (body && body.ok && body.req.action === 'save') { await rpc('portal_save_form', { p_dossier: link.dossier_id, p_form: body.req.form }); await trace('saisie', Object.keys(body.req.form).join(',')) }
    if (body && body.ok && body.req.action === 'save') await rpc('portal_auto_advance', { p_dossier: link.dossier_id }).catch(() => undefined)
    return json(req, 200, await state())
  } catch (e) {
    if (e instanceof SqlError && e.userFacing) return json(req, 400, { error: e.message })
    console.log(JSON.stringify({ erreur: 'portal' }))   // aucun détail : pas de donnée personnelle dans les journaux
    return json(req, 500, { error: 'Une erreur est survenue. Réessayez.' })
  }
})

async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
