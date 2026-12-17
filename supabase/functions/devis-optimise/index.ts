// Onglet Marge du CRM (30/11/2026) : « Importer le devis RéseauGlass » (action lire) et « Analyser le devis » (action analyser :
// l'IA avec recherche web propose des lignes manquantes ; rien n'est ajouté sans case « prestation réellement réalisée » cochée).
// Administrateur seulement. Le devis d'origine n'est jamais modifié (le CRM garde l'original et une version optimisée à part).
// Secrets : OPENAI_API_KEY, OPENAI_MODEL (facultatif).
import { parseResponse } from '../client-portal/extract.ts'
import { MESSAGE_ECHEC, lireErreurOpenAI, raisonEchec } from '../doc-extract/lib.ts'
import { filtrer, lireCorps, requeteAnalyse, requeteLire, type Contexte } from './lib.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Max-Age': '86400', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Cache-Control': 'no-store', 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), anon = env('SUPABASE_ANON_KEY'), key = env('OPENAI_API_KEY')
  if (!url || !anon) return json(503, { error: 'Fonction non configurée.' })
  if (!key) return json(503, { error: 'L’analyse automatique n’est pas configurée (clé OpenAI absente).' })
  const auth = req.headers.get('authorization') ?? ''
  if (!/^Bearer\s+\S+$/.test(auth)) return json(401, { error: 'Non connecté.' })
  const user = { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' }
  const q = lireCorps(await req.text())
  if (!q.ok) return json(400, { error: 'Requête invalide.' })
  const admin = await fetch(`${url}/rest/v1/rpc/is_admin`, { method: 'POST', headers: user, body: '{}' })
  if (!admin.ok || (await admin.json()) !== true) return json(403, { error: 'Accès refusé.' })
  const dr = await fetch(`${url}/rest/v1/dossiers?id=eq.${q.dossier}&select=marque,modele,annee,vin,vitrage,assureur,calibrage_requis,equipements,rdv_commune,lieu_sinistre,rdv_adresse,client_adresse`, { headers: user })
  const d = dr.ok ? ((await dr.json()) as Record<string, unknown>[])[0] : undefined
  if (!d) return json(404, { error: 'Dossier introuvable.' })
  const model = env('OPENAI_MODEL') || 'gpt-6.1-terra'
  const appel = async (body: unknown) => {
    const o = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (!o.ok) { const raison = raisonEchec(o.status, await lireErreurOpenAI(o, model)); console.log(JSON.stringify({ erreur: 'openai', status: o.status, raison })); return { erreur: MESSAGE_ECHEC[raison] } }
    return { data: parseResponse(await o.json()) }
  }

  if (q.action === 'lire') {
    const r = await appel(requeteLire(model, q.mime, q.b64))
    if ('erreur' in r) return json(200, { ok: false, message: r.erreur })
    if (!r.data || !Array.isArray((r.data as { lignes?: unknown }).lignes)) return json(200, { ok: false, message: 'Devis illisible : saisissez les lignes à la main.' })
    return json(200, { ok: true, devis: r.data })
  }
  const eq = (d.equipements ?? {}) as Record<string, string>
  const ctx: Contexte = {
    lignes: q.lignes, marque: (d.marque as string) ?? null, modele: (d.modele as string) ?? null, annee: d.annee != null ? String(d.annee) : null, vin: (d.vin as string) ?? null,
    camera: d.calibrage_requis === true ? true : d.calibrage_requis === false ? false : null,
    capteurs: Object.entries(eq).filter(([, v]) => v === 'oui').map(([k]) => k).join(', ') || null,
    vitrage: (d.vitrage as string) ?? null, assureur: (d.assureur as string) ?? null, reseau: 'Réseau Glace (RéseauGlass)', domicile: true,
    commune: (d.rdv_commune as string) || (d.lieu_sinistre as string) || null, reglages: q.reglages,
  }
  const r = await appel(requeteAnalyse(model, ctx))
  if ('erreur' in r) return json(200, { ok: false, message: r.erreur })
  const a = r.data as { propositions?: unknown[]; remarques?: string } | null
  if (!a || !Array.isArray(a.propositions)) return json(200, { ok: false, message: 'Analyse impossible pour ce devis. Réessayez.' })
  const gardees = filtrer(ctx, a.propositions as Parameters<typeof filtrer>[1])
  return json(200, { ok: true, propositions: gardees, ecartees: a.propositions.length - gardees.length, remarques: a.remarques ?? '' })
})
