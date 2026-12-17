// Webhook Meta Lead Ads → table `leads`. Déploiement : voir docs/META_LEADS.md
// Secrets requis : META_APP_SECRET, META_VERIFY_TOKEN, META_PAGE_TOKEN (SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY sont fournis par Supabase).
// Optionnels : META_FORM_KINDS ({"id_formulaire":"partenaire"}), META_DEFAULT_KIND ("client"|"partenaire").
import { kindFor, mapGraphLead, parseWebhook, verifySignature, type GraphLead } from './lib.ts'
import { versLead } from '../leads-pub/lib.ts'
import { pousserBureau } from '../_shared/alerte-saisie.ts'
import { nouveauLeadSaisie } from '../_shared/notifs-saisie.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const GRAPH = 'https://graph.facebook.com/v21.0'

Deno.serve(async (req) => {
  const url = new URL(req.url)
  const secret = env('META_APP_SECRET'), verify = env('META_VERIFY_TOKEN'), page = env('META_PAGE_TOKEN')
  if (!secret || !verify || !page || !env('SUPABASE_URL') || !env('SUPABASE_SERVICE_ROLE_KEY')) return new Response('not configured', { status: 503 })

  // 1) Vérification de l'abonnement par Meta
  if (req.method === 'GET') {
    if (url.searchParams.get('hub.mode') === 'subscribe' && url.searchParams.get('hub.verify_token') === verify) return new Response(url.searchParams.get('hub.challenge') ?? '', { status: 200 })
    return new Response('forbidden', { status: 403 })
  }
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 })

  // 2) Nouveau lead : la signature prouve que la requête vient de Meta
  const raw = await req.text()
  if (raw.length > 200_000 || !(await verifySignature(raw, req.headers.get('x-hub-signature-256'), secret))) return new Response('invalid signature', { status: 401 })
  let body: unknown
  try { body = JSON.parse(raw) } catch { return new Response('bad request', { status: 400 }) }

  let added = 0, skipped = 0, failed = 0
  for (const ref of parseWebhook(body)) {
    try {
      const g = await fetch(`${GRAPH}/${ref.leadgen_id}?fields=id,created_time,field_data,ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,form_id,platform&access_token=${encodeURIComponent(page)}`)
      if (!g.ok) { failed++; continue }
      const lead = (await g.json()) as GraphLead
      let formName: string | undefined
      if (ref.form_id) { const f = await fetch(`${GRAPH}/${ref.form_id}?fields=name&access_token=${encodeURIComponent(page)}`); if (f.ok) formName = ((await f.json()) as { name?: string }).name }
      const m = mapGraphLead(lead, kindFor(ref.form_id, env('META_FORM_KINDS'), env('META_DEFAULT_KIND')), formName)
      if (!m.ok) { skipped++; continue }
      // 26/11/2026 : la plaque du formulaire a sa colonne (onglet « Leads » de l'app de saisie)
      const v = versLead({ field_data: lead.field_data ?? [] }, 'Meta Ads')
      const plaque = v.ok ? v.lead.plaque : null
      const r = await fetch(`${env('SUPABASE_URL')}/rest/v1/leads?on_conflict=kind,phone_norm`, {
        method: 'POST',
        headers: { apikey: env('SUPABASE_SERVICE_ROLE_KEY'), Authorization: `Bearer ${env('SUPABASE_SERVICE_ROLE_KEY')}`, 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=representation' },
        body: JSON.stringify({ ...m.lead, ...(plaque ? { plaque } : {}) }),
      })
      if (!r.ok) { failed++; continue }
      const neuf = ((await r.json()) as { id: string }[])[0]
      if (neuf) {
        added++
        const H = { apikey: env('SUPABASE_SERVICE_ROLE_KEY'), Authorization: `Bearer ${env('SUPABASE_SERVICE_ROLE_KEY')}`, 'Content-Type': 'application/json' }
        await pousserBureau(env, env('SUPABASE_URL'), H, { titre: '📣 Nouveau lead · Meta Ads', corps: `${m.lead.contact_nom || m.lead.telephone}${plaque ? ` · ${plaque}` : ''}\nÀ appeler`, tag: `lead-${neuf.id}`, crm: '/crm/leads', saisie: nouveauLeadSaisie(neuf.id) }).catch(() => 0)   // 09/12/2026 : saisie « 🟠 Nouveau lead »
      } else skipped++
    } catch { failed++ }
  }
  // Aucune donnée personnelle dans les journaux : seulement des compteurs
  console.log(JSON.stringify({ added, skipped, failed }))
  return new Response(JSON.stringify({ added, skipped, failed }), { status: failed > 0 && added === 0 ? 502 : 200, headers: { 'Content-Type': 'application/json' } })
})
