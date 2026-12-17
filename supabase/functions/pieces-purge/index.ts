// 17/12/2026 (Eco Habitat) : suppression des pièces sensibles du client (avis d'impôt, taxe foncière, carte d'identité)
// 6 MOIS après la pose (date de pose = acquis_at, sinon date_intervention passée). Le client en est informé sur son lien.
// Appelée chaque nuit par pg_cron avec l'en-tête x-purge-secret = PIECES_PURGE_SECRET (planification hors dépôt : le secret
// n'est jamais écrit dans le code). ?dry=1 : compte sans supprimer.
// Fichiers chiffrés supprimés par l'API Storage, puis les lignes dossier_documents. Journal : compteurs seulement.
const env = (k: string) => Deno.env.get(k) ?? ''
const KINDS = ['carte_grise_client', 'attestation_client', 'identite_client']
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), svc = env('SUPABASE_SERVICE_ROLE_KEY'), secret = env('PIECES_PURGE_SECRET')
  if (!url || !svc || !secret) return json(503, { error: 'Fonction non configurée.' })
  if (req.headers.get('x-purge-secret') !== secret) return json(401, { error: 'Non autorisé.' })
  const dry = new URL(req.url).searchParams.get('dry') === '1'
  const H = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
  const r = await fetch(`${url}/rest/v1/rpc/pieces_a_purger`, { method: 'POST', headers: H, body: JSON.stringify({ p_mois: 6, p_kinds: KINDS }) })
  if (!r.ok) return json(502, { error: 'Lecture impossible.' })
  const docs = (await r.json()) as { id: string; bucket: string | null; path: string }[]
  if (dry) return json(200, { dry: true, documents: docs.length })
  let supprimes = 0, echecs = 0
  for (const d of docs.slice(0, 500)) {
    const del = await fetch(`${url}/storage/v1/object/${d.bucket || 'client-docs'}`, { method: 'DELETE', headers: H, body: JSON.stringify({ prefixes: [d.path] }) })
    if (!del.ok) { echecs++; continue }
    const row = await fetch(`${url}/rest/v1/dossier_documents?id=eq.${d.id}`, { method: 'DELETE', headers: H })
    if (row.ok) supprimes++; else echecs++
  }
  console.log(JSON.stringify({ purge_pieces: supprimes, echecs }))
  return json(200, { supprimes, echecs })
})
