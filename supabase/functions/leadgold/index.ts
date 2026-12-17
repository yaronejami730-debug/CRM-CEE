// LeadGold, option 1 (28/11/2026) : LeadGold nous envoie chaque demande dès qu'elle arrive (webhook).
// Adresse : POST https://ohaoqsacpizcvozxjfvh.supabase.co/functions/v1/leadgold   (déployée avec --no-verify-jwt)
// Preuve que ça vient d'eux : en-tête X-LeadGold-Secret = secret LEADGOLD_WEBHOOK_SECRET (donné par LeadGold).
// Corps : { evenement: "demande.creee", test: bool, demande: {...} }. L'envoi de test est accepté et ignoré.
// L'option 2 (récupération chaque minute, fonction rappels) reste en filet de sécurité : jamais de doublon.
import { enregistrerDemande, recupererLeadGold } from '../_shared/leadgold.ts'
import type { DemandeLG } from '../_shared/leadgold-lib.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const egal = (a: string, b: string) => { if (!a || a.length !== b.length) return false; let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0 }

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const secret = env('LEADGOLD_WEBHOOK_SECRET'), url = env('SUPABASE_URL'), svc = env('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !svc) return json(503, { error: 'Non configuré.' })
  // 28/11/2026 : récupération toutes les 10 secondes (tâche planifiée « leadgold-tirer », SQL 126), même clé que les rappels
  const tache = req.headers.get('x-rappels-secret') ?? ''
  if (tache) {
    const H0 = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
    const rg = await fetch(`${url}/rest/v1/rappels_reglage?select=secret&limit=1`, { headers: H0 })
    const attendu = rg.ok ? ((await rg.json()) as { secret: string }[])[0]?.secret ?? '' : ''
    if (!attendu || !egal(tache, attendu)) return json(401, { error: 'Accès refusé.' })
    const n = await recupererLeadGold(env, url, H0).catch(() => 0)
    return json(200, { ok: true, recus: n })
  }
  if (!secret) return json(503, { error: 'Non configuré.' })
  if (!egal(req.headers.get('x-leadgold-secret') ?? '', secret)) return json(401, { error: 'Accès refusé.' })
  const raw = await req.text()
  if (raw.length > 200_000) return json(413, { error: 'Trop volumineux.' })
  let b: { evenement?: string; test?: boolean; demande?: DemandeLG }
  try { b = JSON.parse(raw) } catch { return json(400, { error: 'JSON invalide.' }) }
  if (b.test === true) { console.log(JSON.stringify({ leadgold: 'test' })); return json(200, { ok: true, test: true }) }
  if (!b.demande) return json(200, { ok: true, ignore: b.evenement ?? 'sans demande' })
  const H = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
  const r = await enregistrerDemande(env, url, H, b.demande)
  console.log(JSON.stringify({ leadgold: 'webhook', resultat: r }))
  return json(200, { ok: true, resultat: r })   // toujours 200 sauf clé fausse : l'option 2 rattrape une erreur d'enregistrement
})
