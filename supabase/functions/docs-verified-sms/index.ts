// E-mail (SMS jusqu’au 26/11/2026) « Vos documents ont bien été vérifiés. Votre demande est prise en charge. » — envoyé UNE fois par dossier, quand l'équipe
// a validé toutes les pièces du client. Appelée par l'interne connecté (opérateur ou super administrateur) juste après une validation.
// Le serveur revérifie tout : la règle « tout est validé » vient de la base (client_completude), pas de l'appelant ; le numéro est celui du dossier.
// Secrets : ALLMYSMS_LOGIN, ALLMYSMS_API_KEY, ALLMYSMS_SENDER (voir _shared/sms.ts). Sans eux : rien n'est envoyé, le dossier n'est pas marqué.
// Aucune donnée personnelle dans les journaux.
import { documentsAllValidated, type Completude } from '../_shared/docs-verified.ts'
import { brevoEmailPayload } from '../send-client-link/lib.ts'
import { emailLayout, esc } from '../_shared/email-layout.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Max-Age': '86400', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), anon = env('SUPABASE_ANON_KEY'), svc = env('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !anon || !svc) return json(503, { error: 'Fonction non configurée.' })
  const auth = req.headers.get('authorization') ?? ''
  if (!/^Bearer\s+\S+$/.test(auth)) return json(401, { error: 'Non connecté.' })
  const user = { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' }
  const admin = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json', Prefer: 'return=representation' }

  let id = ''
  try { id = String((JSON.parse(await req.text().then((t) => (t.length > 1000 ? '' : t))) as { dossier_id?: unknown }).dossier_id ?? '') } catch { return json(400, { error: 'Requête invalide.' }) }
  if (!UUID.test(id)) return json(400, { error: 'Dossier invalide.' })

  // 1) Avec le jeton de l'appelant : la base refuse tout ce qui n'est pas de l'interne (client_completude exige is_staff)
  const cr = await fetch(`${url}/rest/v1/rpc/client_completude`, { method: 'POST', headers: user, body: JSON.stringify({ p_dossier: id }) })
  if (!cr.ok) return json(cr.status === 401 ? 401 : 403, { error: 'Accès refusé.' })
  if (!documentsAllValidated((await cr.json()) as Completude)) return json(200, { sent: false, reason: 'pas_complet' })

  // 26/11/2026 : e-mail au lieu du SMS (demande du propriétaire)
  const bkey = env('BREVO_API_KEY'), sender = env('BREVO_SENDER_EMAIL'), base = env('PORTAL_BASE_URL').replace(/\/+$/, '')
  if (!bkey || !sender || !base) return json(200, { sent: false, reason: 'email_non_configure' })

  // 2) Réservation atomique (un seul SMS par dossier, même si deux validations arrivent ensemble), puis envoi ; échec = réservation levée
  const claim = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}&docs_verified_sms_at=is.null`, { method: 'PATCH', headers: admin, body: JSON.stringify({ docs_verified_sms_at: new Date().toISOString() }) })
  if (!claim.ok) return json(502, { error: 'Réservation impossible.' })
  const rows = (await claim.json()) as { client_email: string | null; client_prenom: string | null }[]
  if (!rows.length) return json(200, { sent: false, reason: 'deja_envoye' })
  const to = (rows[0]!.client_email ?? '').trim(), prenom = rows[0]!.client_prenom?.trim()
  const P = (t: string) => `<p style="margin:0 0 12px;font-size:16px;line-height:1.5">${t}</p>`
  const mail = { subject: 'Eco Habitat : vos documents ont bien été vérifiés',
    html: emailLayout({ baseUrl: base, title: 'Vos documents sont vérifiés', preheader: 'Votre demande est prise en charge.',
      body: P(`${prenom ? `Bonjour ${esc(prenom)}` : 'Bonjour'},`) + P('Vos documents ont bien été vérifiés. Votre demande est prise en charge.') + P('À très bientôt,<br>L’équipe Eco Habitat') }),
    text: `${prenom ? `Bonjour ${prenom}` : 'Bonjour'},\nVos documents ont bien été vérifiés. Votre demande est prise en charge.\nL’équipe Eco Habitat` }
  const ok = !!to && await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': bkey, 'Content-Type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ ...brevoEmailPayload({ senderName: env('BREVO_SENDER_NAME') || 'Eco Habitat', senderEmail: sender, to, toName: prenom ?? undefined, mail }), tags: ['documents-verifies'] }) }).then((r) => r.ok).catch(() => false)
  if (!ok) {
    await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: admin, body: JSON.stringify({ docs_verified_sms_at: null }) }).catch(() => undefined)
    console.log(JSON.stringify({ erreur: 'docs-verified-sms', dossier: id, raison: to ? 'envoi' : 'email' }))
    return json(200, { sent: false, reason: to ? 'envoi_echoue' : 'email_absent' })
  }
  await fetch(`${url}/rest/v1/audit_log`, { method: 'POST', headers: admin, body: JSON.stringify({ dossier_id: id, user_id: null, action: 'email_documents_verifies', details: {} }) }).catch(() => undefined)
  return json(200, { sent: true })
})
