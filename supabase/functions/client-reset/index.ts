// « Réinitialiser le lien » : appelée par l'interne connecté (opérateur ou super administrateur). Vérifie l'appelant avec son jeton (is_staff),
// puis, avec la clé de service : portal_reset (lignes, liens, déclaration) et suppression des fichiers du client dans photos et client-docs.
// L'interne renvoie ensuite un nouveau lien par send-client-link. Journaux : compteurs seulement.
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
  let body: { dossier_id?: string } = {}
  try { body = JSON.parse(await req.text().then((t) => (t.length > 500 ? '' : t))) } catch { return json(400, { error: 'Requête invalide.' }) }
  const id = body.dossier_id ?? ''
  if (!UUID.test(id)) return json(400, { error: 'Dossier invalide.' })

  const user = { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' }
  const who = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: auth } })
  if (!who.ok) return json(401, { error: 'Session invalide.' })
  const caller = (await who.json()) as { id?: string }
  const st = await fetch(`${url}/rest/v1/rpc/is_staff`, { method: 'POST', headers: user, body: '{}' })
  if (!st.ok || (await st.json()) !== true) return json(403, { error: 'Réservé à l’équipe interne.' })
  // Le dossier doit être visible de l'appelant (RLS)
  const vis = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}&select=id`, { headers: user })
  if (!vis.ok || ((await vis.json()) as unknown[]).length !== 1) return json(404, { error: 'Dossier introuvable.' })

  const S = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
  const r = await fetch(`${url}/rest/v1/rpc/portal_reset`, { method: 'POST', headers: S, body: JSON.stringify({ p_dossier: id, p_by: caller.id ?? null }) })
  if (!r.ok) { const e = (await r.json().catch(() => ({}))) as { code?: string; message?: string }; return json(e.code === 'P0001' ? 400 : 502, { error: e.code === 'P0001' ? e.message : 'Réinitialisation impossible.' }) }
  const res = (await r.json()) as { photos: number; documents: number; photo_paths: string[]; docs: { bucket: string; path: string }[]; lien_actif: boolean }
  let fichiers = 0
  const del = async (bucket: string, paths: string[]) => {
    if (!paths.length) return
    const d = await fetch(`${url}/storage/v1/object/${bucket}`, { method: 'DELETE', headers: S, body: JSON.stringify({ prefixes: [...new Set(paths)] }) })
    if (d.ok) fichiers += new Set(paths).size; else console.log(JSON.stringify({ erreur: 'reset-storage', bucket, status: d.status }))
  }
  await del('photos', res.photo_paths)
  for (const b of ['client-docs', 'dossier-docs']) await del(b, res.docs.filter((x) => x.bucket === b).map((x) => x.path))
  return json(200, { photos: res.photos, documents: res.documents, fichiers, lien_actif: res.lien_actif })
})
