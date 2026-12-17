// IBAN d'un virement d'avantage commercial (16/12/2026, SQL 169, CRM seulement, onglet Marge) : seul endroit où l'IBAN complet existe.
// Il est chiffré ici (AES-256-GCM, mêmes clés que les pièces du client), rangé dans cadeau_iban (clé de service seulement), puis, une fois
// le virement fait, retiré de la base active et archivé 10 ans dans cadeau_iban_archive. Le CRM ne garde que les 4 derniers caractères.
// Réservé à l'administrateur (rpc/is_admin avec le jeton de l'appelant), sur un dossier qu'il voit (RLS). Jamais l'IBAN dans un journal,
// une erreur ou audit_log.
// Actions (POST JSON uniquement, corps de 2 000 octets au plus) :
//   enregistrer { dossier, iban, titulaire } → contrôle de l'IBAN (clé modulo 97), chiffrement (AAD « cadeau-iban:<avantage_id> »),
//                 cadeau_iban remplacé, cadeau_avantages.iban_fin posé (iban_retire_at vidé) ; audit « cadeau_iban_enregistre » → { ibanFin }
//                 17/12/2026 : un IBAN déjà en place est d'abord archivé (comme « retirer » ; 502 si l'archivage échoue, rien n'est remplacé),
//                 audit « cadeau_iban_remplace » avec la fin de l'ANCIEN seulement ; puis seule la ligne lue est remplacée (409 si elle a changé)
//   lire        { dossier } → { iban, titulaire } déchiffrés, pour faire le virement ; audit « cadeau_iban_lu » écrit AVANT la réponse
//   retirer     { dossier } → archivé (rechiffré, AAD « cadeau-iban-archive:<id de l'archive> »), retiré de cadeau_iban,
//                 iban_retire_at = maintenant ; audit « cadeau_iban_retire »
//                 17/12/2026 : seule la ligne lue (même chiffré) est supprimée ; si elle a changé entre-temps → 409, iban_retire_at non posé
// Déroulé des actions : lib.ts (actionEnregistrer, actionLire, actionRetirer), testé par lib.test.ts ; ici, droits et accès à la base.
// L'avantage du dossier (cadeau_avantages) doit exister : le CRM enregistre le bloc Cadeau avant l'IBAN.
// Secrets : DOC_ENCRYPTION_KEYS (« 1:hex64,2:hex64 »), DOC_ENCRYPTION_KEY (clé v1 historique, facultative) ; SUPABASE_URL,
// SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY fournis par Supabase. Sans clé valide : 503, jamais de repli en clair.
// Mise en ligne : coller supabase/169_attestation_cadeau.sql, PUIS déployer cette fonction (sans --no-verify-jwt ; ne pas l'ajouter à
// config.toml : la passerelle vérifie le jeton), PUIS le site.
import { parseKeyRing } from '../_shared/crypto.ts'
import { actionEnregistrer, actionLire, actionRetirer, filtreLigne, lignesTouchees, lireCorps, lireTexteBorne, SANS_IBAN, type Coffre, type Ecriture, type LigneCoffre } from './lib.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Max-Age': '86400', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const NOSTORE = { 'Cache-Control': 'no-store', 'Pragma': 'no-cache', 'X-Content-Type-Options': 'nosniff' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, ...NOSTORE, 'Content-Type': 'application/json' } })

interface Avantage { id: string; iban_fin: string | null; iban_retire_at: string | null }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), anon = env('SUPABASE_ANON_KEY'), svc = env('SUPABASE_SERVICE_ROLE_KEY')
  const ring = parseKeyRing(env('DOC_ENCRYPTION_KEYS'), env('DOC_ENCRYPTION_KEY'))
  if (!url || !anon || !svc || !ring) return json(503, { error: 'Fonction non configurée.' })
  const auth = req.headers.get('authorization') ?? ''
  if (!/^Bearer\s+\S+$/.test(auth)) return json(401, { error: 'Non connecté.' })
  if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return json(415, { error: 'Requête invalide.' })
  const texte = await lireTexteBorne(req)
  if (texte === null) return json(413, { error: 'Requête trop volumineuse.' })
  const q = lireCorps(texte)
  if (!q.ok) return json(400, { error: q.error })
  const { dossier } = q.corps

  // 1) Qui appelle, est-il administrateur, voit-il ce dossier ? (droits de la base, avec SON jeton)
  const user = { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' }
  const [who, adm] = await Promise.all([
    fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: auth } }),
    fetch(`${url}/rest/v1/rpc/is_admin`, { method: 'POST', headers: user, body: '{}' }),
  ])
  if (!who.ok) return json(401, { error: 'Session invalide. Reconnectez-vous.' })
  const moi = ((await who.json()) as { id?: string }).id
  if (!moi) return json(401, { error: 'Session invalide. Reconnectez-vous.' })
  if (!adm.ok || (await adm.json()) !== true) return json(403, { error: 'Accès refusé : réservé à l’administrateur.' })
  const d = await fetch(`${url}/rest/v1/dossiers?id=eq.${dossier}&select=id`, { headers: user })
  if (!d.ok || ((await d.json()) as unknown[]).length !== 1) return json(404, { error: 'Dossier introuvable.' })

  // 2) L'avantage du dossier (politique administrateur, jeton de l'appelant)
  const a = await fetch(`${url}/rest/v1/cadeau_avantages?dossier_id=eq.${dossier}&select=id,iban_fin,iban_retire_at`, { headers: user })
  if (!a.ok) return json(502, { error: 'Base indisponible. Réessayez.' })
  const av = ((await a.json()) as Avantage[])[0]
  if (!av) return json(q.corps.action === 'enregistrer' ? 409 : 404, { error: q.corps.action === 'enregistrer' ? 'Enregistrez d’abord le cadeau du dossier.' : SANS_IBAN })

  // 3) Coffre (cadeau_iban, cadeau_iban_archive) : clé de service seulement. Aucun accès ne lève (échec réseau = 'erreur' ou false).
  const S = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
  const sur = async <T>(f: () => Promise<T>, siEchec: T): Promise<T> => { try { return await f() } catch { return siEchec } }
  // une ligne précise : même avantage ET même chiffré que celle qui a été lue (17/12/2026)
  const laLigne = (chiffre: string) => `${url}/rest/v1/cadeau_iban?${filtreLigne(av.id, chiffre)}&select=avantage_id`
  const coffre: Coffre = {
    lire: () => sur(async () => {
      const r = await fetch(`${url}/rest/v1/cadeau_iban?avantage_id=eq.${av.id}&select=chiffre,titulaire`, { headers: S })
      if (!r.ok) return 'erreur' as const
      return ((await r.json()) as LigneCoffre[])[0] ?? null
    }, 'erreur' as const),
    // ajout simple (plus de « merge-duplicates ») : une ligne apparue entre-temps donne 409 (clé primaire), jamais un écrasement
    ajouter: (l) => sur(async (): Promise<Ecriture> => {
      const r = await fetch(`${url}/rest/v1/cadeau_iban`, { method: 'POST', headers: { ...S, Prefer: 'return=minimal' }, body: JSON.stringify({ avantage_id: av.id, ...l }) })
      return r.ok ? 'ok' : r.status === 409 ? 'change' : 'erreur'
    }, 'erreur'),
    remplacer: (ancien, l) => sur(async () => lignesTouchees(await fetch(laLigne(ancien), { method: 'PATCH', headers: { ...S, Prefer: 'return=representation' }, body: JSON.stringify(l) })), 'erreur'),
    supprimer: (ancien) => sur(async () => lignesTouchees(await fetch(laLigne(ancien), { method: 'DELETE', headers: { ...S, Prefer: 'return=representation' } })), 'erreur'),
    archiver: (l) => sur(async () => (await fetch(`${url}/rest/v1/cadeau_iban_archive`, { method: 'POST', headers: { ...S, Prefer: 'return=minimal' },
      body: JSON.stringify({ id: l.id, avantage_id: av.id, chiffre: l.chiffre, titulaire: l.titulaire }) })).ok, false),
    majAvantage: (champs) => sur(async () => (await fetch(`${url}/rest/v1/cadeau_avantages?id=eq.${av.id}`, {
      method: 'PATCH', headers: { ...S, Prefer: 'return=minimal' }, body: JSON.stringify(champs) })).ok, false),
    journal: (action, details) => sur(async () => (await fetch(`${url}/rest/v1/audit_log`, {
      method: 'POST', headers: { ...S, Prefer: 'return=minimal' }, body: JSON.stringify({ dossier_id: dossier, user_id: moi, action, details }) })).ok, false),
  }
  const ctx = { ring, avantage: { id: av.id, iban_retire_at: av.iban_retire_at }, coffre }
  const r = q.corps.action === 'enregistrer' ? await actionEnregistrer(ctx, q.corps.iban, q.corps.titulaire)
    : q.corps.action === 'lire' ? await actionLire(ctx)
    : await actionRetirer(ctx)
  return json(r.status, r.body)
})
