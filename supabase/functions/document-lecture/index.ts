// Onglet Documents du CRM (10/12/2026, demande du propriétaire) : bouton « Lire avec l'IA » sous un devis / une facture Réseau Glace ou sous
// une facture / un bon de livraison fournisseur (VSF, Distri Pare-Brise). Même circuit que l'import de facture de la marge (marge-facture) :
// OpenAI (gpt-6.1-terra par défaut), JSON strict, au clic seulement, jamais depuis l'app technicien / calibreur / client.
// Le fichier est relu dans le stockage AVEC le jeton de la personne connectée (les droits de la base s'appliquent : équipe interne seulement).
// Seuls le document et la marque / le modèle du véhicule partent chez OpenAI : la plaque du dossier est comparée ici, jamais envoyée.
// Le résultat est rangé dans dossier_documents.lecture_ia (fonction SQL document_lecture_enregistrer, SQL 152). Secrets : OPENAI_API_KEY, OPENAI_MODEL.
import { bytesToBase64, parseResponse } from '../client-portal/extract.ts'
import { MESSAGE_ECHEC, lireErreurOpenAI, raisonEchec } from '../doc-extract/lib.ts'
import { eurocodesDe, lireCorpsLecture, MIMES, normaliser, requeteLecture, typeDuKind, type Mime } from '../_shared/lecture-documents.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Max-Age': '86400', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Cache-Control': 'no-store', 'Content-Type': 'application/json' } })
const MAX_OCTETS = 10 * 1024 * 1024

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), anon = env('SUPABASE_ANON_KEY'), key = env('OPENAI_API_KEY')
  if (!url || !anon) return json(503, { error: 'Fonction non configurée.' })
  if (!key) return json(503, { error: 'La lecture automatique n’est pas configurée (clé OpenAI absente).' })
  const auth = req.headers.get('authorization') ?? ''
  if (!/^Bearer\s+\S+$/.test(auth)) return json(401, { error: 'Non connecté.' })
  const user = { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' }
  const q = lireCorpsLecture(await req.text())
  if (!q.ok) return json(400, { error: 'Requête invalide.' })
  const staff = await fetch(`${url}/rest/v1/rpc/is_staff`, { method: 'POST', headers: user, body: '{}' })
  if (!staff.ok || (await staff.json()) !== true) return json(403, { error: 'Accès refusé.' })

  const dr = await fetch(`${url}/rest/v1/dossier_documents?id=eq.${q.document}&select=id,dossier_id,kind,path,mime,size,enc,bucket`, { headers: user })
  const doc = dr.ok ? ((await dr.json()) as { id: string; dossier_id: string; kind: string; path: string; mime: string; size: number | null; enc?: string | null; bucket?: string | null }[])[0] : undefined
  if (!doc) return json(404, { error: 'Document introuvable.' })
  const type = typeDuKind(doc.kind)
  if (!type) return json(400, { error: 'Ce document ne se lit pas automatiquement.' })
  if (doc.enc || (doc.bucket && doc.bucket !== 'dossier-docs')) return json(400, { error: 'Document chiffré : lecture automatique impossible.' })
  if (!(MIMES as readonly string[]).includes(doc.mime)) return json(200, { ok: false, message: 'Format non lisible par l’IA (PDF, JPEG, PNG ou WebP seulement).' })
  if (doc.size != null && doc.size > MAX_OCTETS) return json(200, { ok: false, message: 'Fichier trop lourd pour la lecture automatique (10 Mo maximum).' })

  const vr = await fetch(`${url}/rest/v1/dossiers?id=eq.${doc.dossier_id}&select=plaque,marque,modele,annee,ref_pare_brise`, { headers: user })
  const v = vr.ok ? ((await vr.json()) as { plaque: string | null; marque: string | null; modele: string | null; annee: number | null; ref_pare_brise: string | null }[])[0] : undefined
  if (!v) return json(404, { error: 'Dossier introuvable.' })

  const fr = await fetch(`${url}/storage/v1/object/authenticated/dossier-docs/${doc.path.split('/').map(encodeURIComponent).join('/')}`, { headers: { apikey: anon, Authorization: auth } })
  if (!fr.ok) return json(200, { ok: false, message: 'Fichier indisponible dans le stockage.' })
  const bytes = new Uint8Array(await fr.arrayBuffer())
  if (!bytes.length || bytes.length > MAX_OCTETS) return json(200, { ok: false, message: 'Fichier vide ou trop lourd pour la lecture automatique (10 Mo maximum).' })

  const model = env('OPENAI_MODEL') || 'gpt-6.1-terra'
  // Seuls marque / modèle / année partent avec le document (pas la plaque : elle reste ici pour la comparaison)
  const o = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(requeteLecture(model, type, doc.mime as Mime, bytesToBase64(bytes), { plaque: null, marque: v.marque, modele: v.modele, annee: v.annee })) })
  if (!o.ok) {
    const raison = raisonEchec(o.status, await lireErreurOpenAI(o, model))
    console.log(JSON.stringify({ erreur: 'openai', status: o.status, raison }))
    return json(200, { ok: false, message: MESSAGE_ECHEC[raison] })
  }
  const brut = parseResponse(await o.json())
  if (!brut || !Array.isArray(brut.lignes)) return json(200, { ok: false, message: 'Document illisible : contrôlez-le à la main.' })
  // 11/12/2026 : l'Eurocode saisi dans le dossier (champ ref_pare_brise) est comparé ici aux références lues, jamais envoyé à OpenAI
  const lecture = normaliser(type, brut, v.plaque, model, new Date(), eurocodesDe(v.ref_pare_brise))

  const s = await fetch(`${url}/rest/v1/rpc/document_lecture_enregistrer`, { method: 'POST', headers: user, body: JSON.stringify({ p_doc: doc.id, p_lecture: lecture }) })
  if (!s.ok) {
    console.log(JSON.stringify({ erreur: 'enregistrement', status: s.status }))
    return json(200, { ok: true, lecture, enregistre: false, message: 'Lu, mais pas enregistré (SQL 152 appliqué ?).' })
  }
  return json(200, { ok: true, lecture, enregistre: true })
})
