// Leads des publicités Meta / Google → table `leads` → onglet « Leads » de l'app de saisie (26/11/2026).
// Adresse : POST https://<projet>.supabase.co/functions/v1/leads-pub
// Clé : secret LEADS_SECRET, envoyé en « Authorization: Bearer <clé> », ou dans « google_key » (Google Ads), ou ?key=<clé>.
// Chaque nouveau lead : notification sur les téléphones du bureau. Un même téléphone (ou e-mail) qui redemande = le même lead, remis à jour.
import { versLead } from './lib.ts'
import { pousserBureau } from '../_shared/alerte-saisie.ts'
import { nouveauLeadSaisie } from '../_shared/notifs-saisie.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const egal = (a: string, b: string) => { if (!a || a.length !== b.length) return false; let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0 }

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const secret = env('LEADS_SECRET'), url = env('SUPABASE_URL'), svc = env('SUPABASE_SERVICE_ROLE_KEY')
  if (!secret || !url || !svc) return json(503, { error: 'Non configuré (LEADS_SECRET).' })
  const raw = await req.text()
  if (raw.length > 100_000) return json(413, { error: 'Trop volumineux.' })
  let b: Record<string, unknown>
  try { const v = JSON.parse(raw); if (!v || typeof v !== 'object' || Array.isArray(v)) throw 0; b = v as Record<string, unknown> } catch { return json(400, { error: 'JSON invalide.' }) }
  const auth = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  const cle = auth || (typeof b.google_key === 'string' ? b.google_key : '') || (new URL(req.url).searchParams.get('key') ?? '')
  if (!egal(cle, secret)) return json(401, { error: 'Clé invalide.' })

  const google = Array.isArray(b.user_column_data)
  const m = versLead(b, google ? 'Google Ads' : 'Publicité')
  if (!m.ok) { console.log(JSON.stringify({ lead: 'refuse', raison: m.raison })); return json(422, { error: `Lead refusé : ${m.raison}.` }) }
  const H = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
  // seuls les champs remplis sont écrits : un lead qui redemande ne perd rien de ce qu'on savait déjà
  const ligne = Object.fromEntries(Object.entries({ kind: 'client', ...m.lead, demande_at: new Date().toISOString(), notes: m.test ? `[TEST Google] ${m.lead.notes ?? ''}`.trim() : m.lead.notes })
    .filter(([, v]) => v != null && v !== ''))
  const r = await fetch(`${url}/rest/v1/leads?on_conflict=kind,phone_norm`, { method: 'POST', headers: { ...H, Prefer: 'resolution=merge-duplicates,return=representation' }, body: JSON.stringify(ligne) })
  if (!r.ok) { console.log(JSON.stringify({ lead: 'erreur', status: r.status, detail: (await r.text()).slice(0, 200) })); return json(502, { error: 'Enregistrement impossible.' }) }
  const l = ((await r.json()) as { id: string; created_at: string; dossier_id: string | null }[])[0]
  const nouveau = !!l && Date.now() - new Date(l.created_at).getTime() < 60_000
  if (l && !l.dossier_id) {
    const qui = [m.lead.contact_prenom, m.lead.contact_nom].filter(Boolean).join(' ') || m.lead.telephone || m.lead.email || m.lead.plaque || 'Nouveau contact'
    await pousserBureau(env, url, H, { titre: `📣 ${nouveau ? 'Nouveau lead' : 'Lead qui redemande'} · ${m.lead.source}`, corps: `${qui}${m.lead.plaque ? ` · ${m.lead.plaque}` : ''}\nÀ appeler`, tag: `lead-${l.id}`, crm: '/crm/leads',
      saisie: nouveau ? nouveauLeadSaisie(l.id) : null }).catch(() => 0)   // 09/12/2026 : saisie « 🟠 Nouveau lead » (9 h-21 h), CRM inchangé
  }
  console.log(JSON.stringify({ lead: nouveau ? 'nouveau' : 'mis_a_jour', source: m.lead.source }))
  return json(200, { ok: true, id: l?.id, nouveau })
})
