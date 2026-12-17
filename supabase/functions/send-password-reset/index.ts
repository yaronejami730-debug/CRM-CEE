// Mot de passe oublié : le lien de réinitialisation est envoyé par Brevo (et non par Supabase), vers l'adresse du site (PORTAL_BASE_URL).
// Publique (sans JWT) : répond TOUJOURS « ok » pour ne pas révéler quelles adresses ont un compte. Limitée à 3 demandes / heure / adresse.
// Secrets : BREVO_API_KEY, BREVO_SENDER_EMAIL, BREVO_SENDER_NAME, PORTAL_BASE_URL. SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY sont fournis par Supabase.
// Aucune adresse e-mail dans les journaux.
import { sha256Hex } from '../_shared/token.ts'
import { brevoEmailPayload } from '../send-client-link/lib.ts'
import { buildResetEmail, parseReset, resetLink, TOKEN_HASH_RE } from './lib.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const cors = (req: Request): Record<string, string> => {
  const base = (() => { try { return new URL(env('PORTAL_BASE_URL')).origin } catch { return '' } })()
  const o: Record<string, string> = { 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Max-Age': '86400', 'Access-Control-Allow-Methods': 'POST, OPTIONS', Vary: 'Origin' }
  if (base && req.headers.get('origin') === base) o['Access-Control-Allow-Origin'] = base
  return o
}
const ok = (req: Request, status = 200, body: unknown = { ok: true }) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) })
  if (req.method !== 'POST') return ok(req, 405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), svc = env('SUPABASE_SERVICE_ROLE_KEY'), key = env('BREVO_API_KEY'), base = env('PORTAL_BASE_URL'), senderEmail = env('BREVO_SENDER_EMAIL')
  if (!url || !svc || !key || !base || !senderEmail) return ok(req, 503, { error: 'Envoi non configuré.' })

  const text = await req.text()
  let body: unknown = null
  try { body = text.length <= 1000 ? JSON.parse(text) : null } catch { /* ignoré */ }
  const email = parseReset(body)
  if (!email) return ok(req, 400, { error: 'Adresse e-mail invalide.' })

  try {
    const H = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
    const hit = await fetch(`${url}/rest/v1/rpc/portal_hit`, { method: 'POST', headers: H, body: JSON.stringify({ p_bucket: `reset:${(await sha256Hex(email)).slice(0, 32)}`, p_limit: 3, p_window_s: 3600 }) })
    if (!hit.ok || (await hit.json()) !== true) return ok(req)   // trop de demandes (ou limiteur indisponible) : on n'envoie rien, sans le dire

    // Jeton de récupération créé côté serveur : seul son empreinte (token_hash) part dans le lien, vérifiée ensuite par verifyOtp
    const g = await fetch(`${url}/auth/v1/admin/generate_link`, { method: 'POST', headers: H, body: JSON.stringify({ type: 'recovery', email }) })
    if (!g.ok) return ok(req)                                  // pas de compte à cette adresse : même réponse
    const hashed = ((await g.json()) as { hashed_token?: string }).hashed_token ?? ''
    if (!TOKEN_HASH_RE.test(hashed)) return ok(req)

    const mail = buildResetEmail({ link: resetLink(base, hashed), baseUrl: base })
    const r = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': key, 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ ...brevoEmailPayload({ senderName: env('BREVO_SENDER_NAME') || 'Eco Habitat', senderEmail, to: email, mail }), tags: ['reinitialisation-mot-de-passe'] }) })
    if (!r.ok) console.log(JSON.stringify({ erreur: 'brevo-reset', status: r.status }))
  } catch { console.log(JSON.stringify({ erreur: 'reset' })) }
  return ok(req)
})
