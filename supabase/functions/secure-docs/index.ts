// Pièces chiffrées du client (avis d’impôt, attestation) : lecture déchiffrée par l'interne, preuve de chiffrement, suppression (RGPD).
// Les droits sont ceux de la base : la ligne dossier_documents est lue avec le jeton de l'appelant (RLS, staff) ; invisible = rien n'est servi.
// Ne sert QUE le bucket client-docs, au chemin canonique <dossier>/<id>.bin, avec enc renseigné : jamais un autre bucket ni un autre chemin.
// Secrets : DOC_ENCRYPTION_KEYS (« 1:hex,2:hex »), DOC_ENCRYPTION_KEY (clé v1 historique, facultative). SUPABASE_* fournis par Supabase.
// Actions (POST JSON { action, id }) :
//   view          → le document déchiffré (image/jpeg | application/pdf), jamais mis en cache
//   proof         → (super administrateur) ce que contient réellement le stockage + un déchiffrement de contrôle (contenu non renvoyé)
//   raw           → (super administrateur) le fichier stocké tel quel, pour constater qu'il est illisible
//   delete        → (super administrateur) supprime fichier et ligne d'une pièce
//   purge_dossier → (super administrateur, id = dossier) supprime tous les fichiers client-docs du dossier (avant suppression du dossier)
// Dépôt par le bureau (POST binaire, ?depot=<pièce>&dossier=<id>, Content-Type image/jpeg | application/pdf) : le personnel ajoute lui-même
//   l’avis d’impôt, l'attestation ou une photo du vitrage quand le client ne l'a pas envoyée ; rangée comme une pièce reçue du client.
import { deposerPiece, estSlotDepot, lireCorps, lirePieceDeposee } from '../_shared/depot-piece.ts'
import { decryptBytes, hex, keyIdOf, looksLikeJpeg, looksLikePdf, parseKeyRing, sha256 } from '../_shared/crypto.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Max-Age': '86400', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const NOSTORE = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, ...NOSTORE, 'Content-Type': 'application/json' } })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MIME: Record<string, string> = { 'image/jpeg': 'image/jpeg', 'application/pdf': 'application/pdf' }

interface Row { id: string; dossier_id: string; path: string; bucket: string; enc: string | null; mime: string; size: number | null; sha256: string | null; label: string }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), anon = env('SUPABASE_ANON_KEY'), svc = env('SUPABASE_SERVICE_ROLE_KEY')
  const ring = parseKeyRing(env('DOC_ENCRYPTION_KEYS'), env('DOC_ENCRYPTION_KEY'))
  if (!url || !anon || !svc || !ring) return json(503, { error: 'Fonction non configurée.' })
  const auth = req.headers.get('authorization') ?? ''
  if (!/^Bearer\s+\S+$/.test(auth)) return json(401, { error: 'Non connecté.' })

  const depot = new URL(req.url).searchParams
  if (depot.has('depot')) {
    const slot = depot.get('depot') ?? '', dossier = depot.get('dossier') ?? '', type = req.headers.get('content-type') ?? ''
    if (!estSlotDepot(slot) || !UUID.test(dossier)) return json(400, { error: 'Requête invalide.' })
    const moi = { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' }
    const staff = await fetch(`${url}/rest/v1/rpc/is_staff`, { method: 'POST', headers: moi, body: '{}' })
    if (!staff.ok || (await staff.json()) !== true) return json(403, { error: 'Accès refusé.' })
    // Le dossier doit être visible de l'appelant (RLS)
    const d = await fetch(`${url}/rest/v1/dossiers?id=eq.${dossier}&select=id`, { headers: moi })
    if (!d.ok || ((await d.json()) as unknown[]).length !== 1) return json(404, { error: 'Dossier introuvable.' })
    const bytes = await lireCorps(req)
    if (!bytes) return json(413, { error: 'Fichier trop volumineux (8 Mo maximum).' })
    const c = { url, H: { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }, ring }
    const r = await deposerPiece(c, dossier, slot, type, bytes)
    if (!r.ok) return json(r.status, { error: r.error })
    ;(globalThis as unknown as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(lirePieceDeposee(c, env('OPENAI_API_KEY'), env('OPENAI_MODEL'), dossier, slot, type, bytes))
    return json(200, { ok: true })
  }

  let body: { action?: string; id?: string } = {}
  try { body = JSON.parse(await req.text().then((t) => (t.length > 500 ? '' : t))) } catch { return json(400, { error: 'Requête invalide.' }) }
  const { action, id } = body
  if (!id || !UUID.test(id) || !['view', 'proof', 'raw', 'delete', 'purge_dossier'].includes(action ?? '')) return json(400, { error: 'Requête invalide.' })
  const user = { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' }
  const S = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
  const isAdmin = async () => { const a = await fetch(`${url}/rest/v1/rpc/is_admin`, { method: 'POST', headers: user, body: '{}' }); return a.ok && (await a.json()) === true }

  if (action === 'purge_dossier') {
    if (!(await isAdmin())) return json(403, { error: 'Réservé au super administrateur.' })
    // Le dossier doit être visible de l'appelant (RLS)
    const d = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}&select=id`, { headers: user })
    if (!d.ok || ((await d.json()) as unknown[]).length !== 1) return json(404, { error: 'Dossier introuvable.' })
    const l = await fetch(`${url}/storage/v1/object/list/client-docs`, { method: 'POST', headers: S, body: JSON.stringify({ prefix: `${id}/`, limit: 1000 }) })
    const names = l.ok ? ((await l.json()) as { name: string }[]).map((o) => `${id}/${o.name}`) : []
    if (names.length) {
      const r = await fetch(`${url}/storage/v1/object/client-docs`, { method: 'DELETE', headers: S, body: JSON.stringify({ prefixes: names }) })
      if (!r.ok) return json(502, { error: 'Suppression incomplète.' })
    }
    const again = await fetch(`${url}/storage/v1/object/list/client-docs`, { method: 'POST', headers: S, body: JSON.stringify({ prefix: `${id}/`, limit: 10 }) })
    if (again.ok && ((await again.json()) as unknown[]).length > 0) return json(502, { error: 'Des fichiers subsistent.' })
    return json(200, { supprimes: names.length })
  }

  // 1) La ligne, avec les droits de l'appelant : invisible = refusé (opérateur / super administrateur seulement, par la base)
  const r = await fetch(`${url}/rest/v1/dossier_documents?id=eq.${id}&select=id,dossier_id,path,bucket,enc,mime,size,sha256,label`, { headers: user })
  if (!r.ok) return json(r.status === 401 ? 401 : 403, { error: 'Accès refusé.' })
  const row = ((await r.json()) as Row[])[0]
  // 2) Uniquement une pièce chiffrée, à son chemin canonique : cette fonction n'est pas une porte vers le reste du stockage
  if (!row || row.bucket !== 'client-docs' || !row.enc || row.path !== `${row.dossier_id}/${row.id}.bin`) return json(404, { error: 'Document introuvable.' })
  if (action !== 'view' && !(await isAdmin())) return json(403, { error: 'Réservé au super administrateur.' })

  if (action === 'delete') {
    const del = await fetch(`${url}/storage/v1/object/client-docs`, { method: 'DELETE', headers: S, body: JSON.stringify({ prefixes: [row.path] }) })
    if (!del.ok) return json(502, { error: 'Fichier non supprimé.' })
    const dr = await fetch(`${url}/rest/v1/dossier_documents?id=eq.${row.id}`, { method: 'DELETE', headers: { ...user, Prefer: 'return=representation' } })
    if (!dr.ok || ((await dr.json()) as unknown[]).length !== 1) return json(403, { error: 'Fichier supprimé, ligne refusée par la base.' })
    return json(200, { ok: true })
  }

  // 3) Le fichier, avec la clé de service (le bucket client-docs n'est lisible par personne d'autre)
  const f = await fetch(`${url}/storage/v1/object/client-docs/${row.path}`, { headers: S })
  if (!f.ok) return json(502, { error: 'Fichier indisponible.' })
  const stored = new Uint8Array(await f.arrayBuffer())
  const mime = MIME[row.mime] ?? 'application/octet-stream'

  if (action === 'raw') return new Response(stored, { headers: { ...CORS, ...NOSTORE, 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${row.id}.bin"` } })

  if (action === 'proof') {
    // Déchiffrement de contrôle : prouve que la clé courante lit bien ce fichier et que l'empreinte en clair déclarée est exacte. Contenu non renvoyé.
    let dechiffrement: 'ok' | 'echec' = 'echec', empreinteVerifiee: boolean | null = null
    try { const plain = await decryptBytes(ring, stored, row.id); dechiffrement = 'ok'; empreinteVerifiee = (await sha256(plain)) === row.sha256 } catch { /* clé absente ou fichier altéré */ }
    return json(200, {
      document: row.label, bucket: 'client-docs', chemin: row.path, taille_stockee: stored.length, taille_declaree: row.size,
      algorithme: row.enc, identifiant_cle: keyIdOf(stored), format_reconnu: keyIdOf(stored) !== null ? 'EPB1 (AES-256-GCM, IV aléatoire par fichier, identifiant de clé)' : 'inconnu',
      entete_hex: hex(stored.subarray(0, 32)), signature_jpeg: looksLikeJpeg(stored), signature_pdf: looksLikePdf(stored),
      empreinte_sha256_stockee: await sha256(stored), empreinte_sha256_en_clair: row.sha256, dechiffrement, empreinte_en_clair_verifiee: empreinteVerifiee,
      cle: 'secret DOC_ENCRYPTION_KEYS des fonctions Edge : absent de la base, du stockage et des sauvegardes (protège contre une fuite de ceux-ci ; pas contre la compromission du compte Supabase lui-même)',
    })
  }

  // 4) view : déchiffrement (l'identifiant de la ligne sert d'AAD : un fichier recopié sous un autre identifiant ne se déchiffre pas)
  try {
    const plain = await decryptBytes(ring, stored, row.id)
    return new Response(plain, { headers: { ...CORS, ...NOSTORE, 'Content-Type': mime, 'Content-Disposition': 'inline' } })
  } catch { console.log(JSON.stringify({ erreur: 'dechiffrement', cle: keyIdOf(stored) })); return json(500, { error: 'Document illisible (clé ou fichier altéré).' }) }
})
