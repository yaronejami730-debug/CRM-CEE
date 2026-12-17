// « Lire l’avis d’impôt » / « Lire l'attestation » depuis le CRM : relit la dernière pièce reçue du client (chiffrée), la fait lire par l'IA (OpenAI)
// et remplit les champs VIDES du dossier (portal_apply_extraction : rien de saisi n'est écrasé). Renvoie le bilan : lus, remplis, déjà saisis, non lus.
// Réservé au personnel (is_staff), sur un dossier que l'appelant voit (RLS). Secrets : OPENAI_API_KEY, OPENAI_MODEL (facultatif), DOC_ENCRYPTION_KEYS.
import { decryptBytes, parseKeyRing } from '../_shared/crypto.ts'
import { buildRequest, bytesToBase64, parseResponse } from '../client-portal/extract.ts'
import { KIND_DB, MESSAGE_ECHEC, bilan, parseRequest, lireErreurOpenAI, raisonEchec } from './lib.ts'
import { decision, verifierVehicule, type Lecture } from '../_shared/verif-vehicule.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Max-Age': '86400', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Cache-Control': 'no-store', 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), anon = env('SUPABASE_ANON_KEY'), svc = env('SUPABASE_SERVICE_ROLE_KEY'), key = env('OPENAI_API_KEY')
  const ring = parseKeyRing(env('DOC_ENCRYPTION_KEYS'), env('DOC_ENCRYPTION_KEY'))
  if (!url || !anon || !svc || !ring) return json(503, { error: 'Fonction non configurée.' })
  if (!key) return json(503, { error: 'La lecture automatique n’est pas configurée (clé OpenAI absente).' })
  const auth = req.headers.get('authorization') ?? ''
  if (!/^Bearer\s+\S+$/.test(auth)) return json(401, { error: 'Non connecté.' })
  const corps = await req.text()
  const user = { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' }
  const S = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
  const modele = env('OPENAI_MODEL') || 'gpt-6.1-terra'
  /** déchiffre une pièce du client et la fait lire ; null si illisible */
  const lirePiece = async (row: { id: string; path: string; bucket: string; enc: string | null; mime: string }) => {
    if (row.bucket !== 'client-docs' || !row.enc) return null
    const f = await fetch(`${url}/storage/v1/object/client-docs/${row.path}`, { headers: S })
    if (!f.ok) return null
    const plain = await decryptBytes(ring, new Uint8Array(await f.arrayBuffer()), row.id)
    const o = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(buildRequest(modele, row.mime === 'application/pdf' ? 'application/pdf' : 'image/jpeg', bytesToBase64(plain))) })
    return o.ok ? parseResponse(await o.json()) : null
  }

  // 15/12/2026 (demande du propriétaire) : CONTRÔLE de tous les dossiers, administrateur seulement. Lit les cartes grises et attestations
  // pas encore lues (par paquets de 10 pièces), range chaque lecture sur sa pièce et applique la règle avis d’impôt ↔ assurance
  // (_shared/verif-vehicule.ts). Rappeler tant que « reste » > 0. Renvoie, pour chaque dossier touché, la décision.
  if (/"controle"\s*:\s*true/.test(corps)) {
    const adm = await fetch(`${url}/rest/v1/rpc/is_admin`, { method: 'POST', headers: user, body: '{}' })
    if (!adm.ok || (await adm.json()) !== true) return json(403, { error: 'Réservé à l’administrateur.' })
    type Row = { id: string; dossier_id: string; kind: string; path: string; bucket: string; enc: string | null; mime: string }
    const r = await fetch(`${url}/rest/v1/dossier_documents?kind=in.(carte_grise_client,attestation_client)&lecture_ia=is.null&bucket=eq.client-docs&select=id,dossier_id,kind,path,bucket,enc,mime,dossiers!inner(purged_at)&dossiers.purged_at=is.null&order=created_at&limit=10`, { headers: S })
    if (!r.ok) return json(502, { error: 'Lecture des pièces impossible.' })
    const rows = (await r.json()) as Row[]
    const faits: Record<string, unknown>[] = []
    for (const row of rows) {
      let data: Record<string, unknown> | null = null
      try { data = await lirePiece(row) } catch { data = null }
      const piece = row.kind === 'carte_grise_client' ? 'carte_grise' : 'attestation'
      if (!data) {   // illisible : marquée lue pour ne pas la relire en boucle
        await fetch(`${url}/rest/v1/dossier_documents?id=eq.${row.id}`, { method: 'PATCH', headers: S, body: JSON.stringify({ lecture_ia: { piece, plaque: null, le: new Date().toISOString(), illisible: true }, lecture_ia_le: new Date().toISOString() }) })
        faits.push({ dossier: row.dossier_id, piece, illisible: true }); continue
      }
      const dec = await verifierVehicule(url, S, row.dossier_id, piece, data, row.id)
      faits.push({ dossier: row.dossier_id, piece, plaque_lue: data.plaque ?? null, decision: dec })
    }
    const reste = await fetch(`${url}/rest/v1/dossier_documents?kind=in.(carte_grise_client,attestation_client)&lecture_ia=is.null&bucket=eq.client-docs&select=id,dossiers!inner(purged_at)&dossiers.purged_at=is.null`, { headers: { ...S, Prefer: 'count=exact', Range: '0-0' } })
    const n = Number((reste.headers.get('content-range') ?? '').split('/')[1]) || 0
    return json(200, { ok: true, faits, reste: n })
  }
  // Bilan du contrôle (administrateur) : pour chaque dossier lu, plaque du dossier, plaques des cartes grises et des attestations, décision
  if (/"bilan_controle"\s*:\s*true/.test(corps)) {
    const adm = await fetch(`${url}/rest/v1/rpc/is_admin`, { method: 'POST', headers: user, body: '{}' })
    if (!adm.ok || (await adm.json()) !== true) return json(403, { error: 'Réservé à l’administrateur.' })
    const r = await fetch(`${url}/rest/v1/dossier_documents?kind=in.(carte_grise_client,attestation_client)&lecture_ia=not.is.null&select=dossier_id,lecture_ia,dossiers!inner(numero,plaque,purged_at,statut)&dossiers.purged_at=is.null&limit=2000`, { headers: S })
    const rows = r.ok ? ((await r.json()) as { dossier_id: string; lecture_ia: Lecture; dossiers: { numero: string; plaque: string | null; statut: string | null } }[]) : []
    const par = new Map<string, { numero: string; plaque: string | null; statut: string | null; lectures: Lecture[] }>()
    for (const x of rows) { const e = par.get(x.dossier_id) ?? { numero: x.dossiers.numero, plaque: x.dossiers.plaque, statut: x.dossiers.statut, lectures: [] }; e.lectures.push(x.lecture_ia); par.set(x.dossier_id, e) }
    return json(200, { ok: true, dossiers: [...par.values()].map((e) => ({ numero: e.numero, statut: e.statut, plaque: e.plaque,
      cartes_grises: e.lectures.filter((l) => l.piece === 'carte_grise').map((l) => l.plaque), attestations: e.lectures.filter((l) => l.piece === 'attestation').map((l) => l.plaque), decision: decision(e.plaque, e.lectures) })) })
  }

  const q = parseRequest(corps)
  if (!q.ok) return json(400, { error: 'Requête invalide.' })

  const staff = await fetch(`${url}/rest/v1/rpc/is_staff`, { method: 'POST', headers: user, body: '{}' })
  if (!staff.ok || (await staff.json()) !== true) return json(403, { error: 'Accès refusé.' })
  // Le dossier doit être visible de l'appelant (RLS) et la pièce est lue avec ses droits
  const r = await fetch(`${url}/rest/v1/dossier_documents?dossier_id=eq.${q.dossier}&kind=eq.${KIND_DB[q.kind]}&order=created_at.desc&limit=1&select=id,path,bucket,enc,mime`, { headers: user })
  if (!r.ok) return json(403, { error: 'Accès refusé.' })
  const row = ((await r.json()) as { id: string; path: string; bucket: string; enc: string | null; mime: string }[])[0]
  if (!row) return json(404, { error: q.kind === 'carte_grise' ? 'Aucun avis d’impôt reçue pour ce dossier.' : 'Aucune attestation reçue pour ce dossier.' })
  if (row.bucket !== 'client-docs' || !row.enc || row.path.split('/')[0] !== q.dossier) return json(404, { error: 'Pièce introuvable.' })

  // Limite de coût : 20 lectures par heure et par dossier
  const hit = await fetch(`${url}/rest/v1/rpc/portal_hit`, { method: 'POST', headers: S, body: JSON.stringify({ p_bucket: `ai-staff:${q.dossier}`, p_limit: 20, p_window_s: 3600 }) })
  if (hit.ok && (await hit.json()) === false) return json(429, { error: 'Trop de lectures sur ce dossier. Réessaie dans une heure.' })

  const f = await fetch(`${url}/storage/v1/object/client-docs/${row.path}`, { headers: S })
  if (!f.ok) return json(502, { error: 'Fichier indisponible.' })
  let plain: Uint8Array
  try { plain = await decryptBytes(ring, new Uint8Array(await f.arrayBuffer()), row.id) } catch { return json(500, { error: 'Document illisible (clé ou fichier altéré).' }) }
  const mime = row.mime === 'application/pdf' ? 'application/pdf' : 'image/jpeg'

  const o = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(buildRequest(env('OPENAI_MODEL') || 'gpt-6.1-terra', mime, bytesToBase64(plain))) })
  if (!o.ok) {
    const raison = raisonEchec(o.status, await lireErreurOpenAI(o, env('OPENAI_MODEL') || 'gpt-6.1-terra'))
    console.log(JSON.stringify({ erreur: 'openai', status: o.status, raison }))
    return json(200, { ok: false, raison, message: MESSAGE_ECHEC[raison] })
  }
  const data = parseResponse(await o.json())
  if (!data) return json(200, { ok: false, raison: 'illisible', message: MESSAGE_ECHEC.illisible })
  const ap = await fetch(`${url}/rest/v1/rpc/portal_apply_extraction`, { method: 'POST', headers: S, body: JSON.stringify({ p_dossier: q.dossier, p_data: data }) })
  if (!ap.ok) { console.log(JSON.stringify({ erreur: 'apply', status: ap.status })); return json(200, { ok: false, raison: 'autre', message: MESSAGE_ECHEC.autre }) }
  await verifierVehicule(url, S, q.dossier, q.kind, data, row.id)   // 15/12/2026 : plaque avis d’impôt ↔ assurance
  fetch(`${url}/rest/v1/rpc/portal_auto_advance`, { method: 'POST', headers: S, body: JSON.stringify({ p_dossier: q.dossier }) }).catch(() => undefined)
  return json(200, { ok: true, ...bilan(q.kind, data, (await ap.json()) as string[]) })
})
