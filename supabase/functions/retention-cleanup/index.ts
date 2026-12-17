// Purge RGPD quotidienne : dossiers clôturés depuis plus de la durée réglée (Réglages › RGPD, sinon RETENTION_MONTHS, sinon 12). Appelée par pg_cron (pg_net) avec
// l'en-tête x-retention-secret = RETENTION_SECRET ; sans lui, rien ne se passe. ?dry=1 : liste sans rien supprimer.
// Fichiers supprimés par l'API Storage (préfixe <dossier>/ dans chaque bucket), puis purge_dossier_rgpd efface lignes et données personnelles.
// Journaux : identifiants de dossiers et compteurs seulement.
const env = (k: string) => Deno.env.get(k) ?? ''
const BUCKETS = ['photos', 'dossier-docs', 'client-docs', 'exports']
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), svc = env('SUPABASE_SERVICE_ROLE_KEY'), secret = env('RETENTION_SECRET')
  if (!url || !svc || !secret) return json(503, { error: 'Fonction non configurée.' })
  if (req.headers.get('x-retention-secret') !== secret) return json(401, { error: 'Non autorisé.' })
  const dry = new URL(req.url).searchParams.get('dry') === '1'
  const H = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
  // Durée : celle réglée dans Réglages › RGPD (app_settings.retention_months) ; à défaut RETENTION_MONTHS, puis 12.
  // Avant le 21/11/2026 l'écran et la purge lisaient deux valeurs différentes (écran 120, purge 12) : une seule source désormais.
  let reglage = 0
  const s = await fetch(`${url}/rest/v1/app_settings?key=eq.retention_months&select=value`, { headers: H })
  if (s.ok) { const v = ((await s.json()) as { value: unknown }[])[0]?.value; if (typeof v === 'number') reglage = v }
  const months = Math.max(1, reglage || Number(env('RETENTION_MONTHS') || 12) || 12)

  const r = await fetch(`${url}/rest/v1/rpc/dossiers_a_purger`, { method: 'POST', headers: H, body: JSON.stringify({ p_months: months }) })
  if (!r.ok) return json(502, { error: 'Lecture impossible.' })
  const ids = (await r.json()) as string[]
  if (dry) return json(200, { dry: true, months, dossiers: ids })

  const done: Record<string, unknown> = {}
  for (const id of ids.slice(0, 50)) {   // au plus 50 par passage : la tâche est quotidienne
    let files = 0, failed = false
    for (const b of BUCKETS) {
      const l = await fetch(`${url}/storage/v1/object/list/${b}`, { method: 'POST', headers: H, body: JSON.stringify({ prefix: `${id}/`, limit: 1000 }) })
      if (!l.ok) continue
      const names = ((await l.json()) as { name: string }[]).map((o) => `${id}/${o.name}`)
      // Les photos sont rangées en sous-dossiers <id>/<photo>/original.jpg : on liste un niveau de plus
      const nested: string[] = []
      for (const n of names) {
        const sub = await fetch(`${url}/storage/v1/object/list/${b}`, { method: 'POST', headers: H, body: JSON.stringify({ prefix: `${n}/`, limit: 1000 }) })
        if (sub.ok) nested.push(...((await sub.json()) as { name: string }[]).map((o) => `${n}/${o.name}`))
      }
      const all = [...nested, ...names]
      if (all.length) {
        const d = await fetch(`${url}/storage/v1/object/${b}`, { method: 'DELETE', headers: H, body: JSON.stringify({ prefixes: all }) })
        if (d.ok) files += all.length; else failed = true
      }
    }
    if (failed) { done[id] = { fichiers: files, base: 'reporté : suppression de fichiers incomplète, nouvel essai demain' }; continue }
    const p = await fetch(`${url}/rest/v1/rpc/purge_dossier_rgpd`, { method: 'POST', headers: H, body: JSON.stringify({ p_dossier: id }) })
    done[id] = { fichiers: files, base: p.ok ? await p.json() : 'erreur' }
  }
  console.log(JSON.stringify({ purge: Object.keys(done).length, months }))
  return json(200, { months, purges: done })
})
