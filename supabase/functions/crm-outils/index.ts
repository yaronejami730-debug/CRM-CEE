// Outils du CRM pour le personnel connecté (28/11/2026).
//  • { action: 'vapid' } : clé publique des notifications (le CRM installé s'abonne aux notifications des leads, SQL 125).
//  • { action: 'appeler', numero } : appel par Ringover depuis l'ordinateur (« callback ») : Ringover fait sonner VOTRE poste
//    Ringover (application, navigateur ou mobile), et dès que vous décrochez il compose le numéro du client.
//  • { action: 'test_push', page } (09/12/2026) : notification test vers les appareils CRM de la personne connectée ;
//    un appui ouvre `page` (adresse /crm/… seulement).
//    Clé RINGOVER_API_KEY avec le droit « Appels écriture » (Calls W). Sans ce droit : réponse 403 → le CRM ouvre un lien tel:.
import { appelRingover } from '../_shared/ringover-appel.ts'
import { envoyerPush } from '../_shared/alerte-saisie.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Max-Age': '86400', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), anon = env('SUPABASE_ANON_KEY')
  const auth = req.headers.get('authorization') ?? ''
  if (!url || !anon) return json(503, { error: 'Fonction non configurée.' })
  if (!/^Bearer\s+\S+$/.test(auth)) return json(401, { error: 'Non connecté.' })
  const st = await fetch(`${url}/rest/v1/rpc/is_active`, { method: 'POST', headers: { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' }, body: '{}' })
  if (!st.ok || (await st.json()) !== true) return json(403, { error: 'Accès refusé.' })
  let b: { action?: string; numero?: string; page?: string }
  try { b = JSON.parse((await req.text()).slice(0, 2000)) } catch { return json(400, { error: 'Requête invalide.' }) }

  if (b.action === 'vapid') return json(200, { vapid: env('VAPID_PUBLIC_KEY') })

  if (b.action === 'test_push') {
    const svc = env('SUPABASE_SERVICE_ROLE_KEY')
    const u = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: auth } })
    const uid = u.ok ? ((await u.json()) as { id?: string }).id ?? '' : ''
    if (!svc || !/^[0-9a-f-]{36}$/.test(uid)) return json(503, { error: 'Fonction non configurée.' })
    const page = typeof b.page === 'string' && /^\/crm(\/[\w\-\/]*)?$/.test(b.page) ? b.page : '/crm/leads'
    const H = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
    const n = await envoyerPush(env, url, H, `origine=eq.crm&user_id=eq.${uid}`, { title: '🔔 Notification test', body: page.startsWith('/crm/dossiers/') ? 'Appuyez pour ouvrir le dossier.' : 'Les notifications du CRM marchent sur cet appareil.', url: page, tag: 'crm-test' }, 600)
    return json(200, { push: n })
  }

  if (b.action === 'appeler') { const r = await appelRingover(env, b.numero ?? ''); return json(r.status, r.body) }
  return json(400, { error: 'Action inconnue.' })
})
