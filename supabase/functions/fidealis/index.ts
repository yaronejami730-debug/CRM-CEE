// 17/12/2026 (Eco Habitat) : photos horodatées ConstApp (Fidealis) rattachées au dossier.
//  · POST { action: 'lien', dossier } (utilisateur connecté qui peut lire le dossier) → lien qui ouvre ConstApp, prérempli avec le client,
//    et un webhook de retour signé pour ce dossier. La clé de compte (FIDEALIS_ACCOUNT_KEY) ne quitte jamais le serveur : seul son SHA-1
//    part dans le lien, comme dans la démo Fidealis (connexion-api-direct.php).
//  · POST ?retour=1&d=<dossier>&s=<signature> (appelé par Fidealis à la fin du dépôt) → PDF horodaté + ZIP des photos rangés dans les
//    documents du dossier (bucket privé dossier-docs). Signature HMAC-SHA256 du dossier avec FIDEALIS_WEBHOOK_SECRET.
const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

async function signer(dossier: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(env('FIDEALIS_WEBHOOK_SECRET')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return hex(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`fidealis:${dossier}`)))
}
function egal(a: string, b: string) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0 }
function b64(s: string): Uint8Array { const bin = atob(s.replace(/\s/g, '')); const o = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) o[i] = bin.charCodeAt(i); return o }
const propre = (n: string) => n.normalize('NFD').replace(/[^\w.-]+/g, '_').slice(-80) || 'fichier'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), svc = env('SUPABASE_SERVICE_ROLE_KEY'), anon = env('SUPABASE_ANON_KEY'), cle = env('FIDEALIS_ACCOUNT_KEY')
  if (!url || !svc || !cle || !env('FIDEALIS_WEBHOOK_SECRET')) return json(503, { error: 'Fidealis non configuré.' })
  const H = { apikey: svc, Authorization: `Bearer ${svc}` }
  const q = new URL(req.url).searchParams

  // ===== Retour Fidealis (fin du dépôt) =====
  if (q.get('retour') === '1') {
    const d = q.get('d') ?? '', s = q.get('s') ?? ''
    if (!UUID.test(d) || !egal(s, await signer(d))) return json(401, { error: 'Signature invalide.' })
    const f = await req.formData().catch(() => null)
    if (!f) return json(400, { error: 'Corps illisible.' })
    const val = (k: string) => { const v = f.get(k); return typeof v === 'string' ? v : '' }
    const depot = val('depotID').slice(0, 40), dossierFid = val('dossierID').slice(0, 40)
    const fichiers: { nom: string; mime: string; data: Uint8Array; label: string }[] = []
    if (val('pdfs_base64')) fichiers.push({ nom: val('pdfs_filename') || `constat_${depot}.pdf`, mime: 'application/pdf', data: b64(val('pdfs_base64')), label: 'ConstApp · constat horodaté (PDF)' })
    if (val('zip_base64')) fichiers.push({ nom: val('zip_filename') || `constat_${depot}.zip`, mime: 'application/zip', data: b64(val('zip_base64')), label: 'ConstApp · photos horodatées (ZIP)' })
    let ok = 0
    for (const x of fichiers) {
      const path = `${d}/constapp/${depot || Date.now()}_${propre(x.nom)}`
      const up = await fetch(`${url}/storage/v1/object/dossier-docs/${path}`, { method: 'POST', headers: { ...H, 'Content-Type': x.mime, 'x-upsert': 'true' }, body: x.data })
      if (!up.ok) continue
      const sha = hex(await crypto.subtle.digest('SHA-256', x.data))
      const ins = await fetch(`${url}/rest/v1/dossier_documents`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify({ dossier_id: d, kind: 'autre', label: `${x.label}${depot ? ` · dépôt ${depot}` : ''}`.slice(0, 200), path, sha256: sha, mime: x.mime, size: x.data.length, bucket: 'dossier-docs' }) })
      if (ins.ok) ok++
    }
    await fetch(`${url}/rest/v1/audit_log`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ dossier_id: d, user_id: null, action: 'constapp_depot', details: { depot, dossier_fidealis: dossierFid, fichiers: ok } }) }).catch(() => undefined)
    console.log(JSON.stringify({ constapp_depot: d, fichiers: ok }))
    return json(200, { ok: true, fichiers: ok })
  }

  // ===== Lien ConstApp pour un dossier =====
  const auth = req.headers.get('Authorization') ?? ''
  const p = (await req.json().catch(() => ({}))) as { action?: string; dossier?: string }
  if (p.action !== 'lien' || !UUID.test(p.dossier ?? '')) return json(400, { error: 'Requête invalide.' })
  // L'utilisateur doit pouvoir lire ce dossier avec ses propres droits (RLS) : bureau ou poseur affecté
  const interne = auth === `Bearer ${svc}`   // appel de saisie-dossier (lien CRM déjà contrôlé là-bas)
  const r = await fetch(`${url}/rest/v1/dossiers?id=eq.${p.dossier}&select=id,numero,client_nom,client_prenom,client_adresse,client_telephone,client_email,rdv_commune`, { headers: interne ? H : { apikey: anon || svc, Authorization: auth } })
  const d = r.ok ? ((await r.json()) as Record<string, string | null>[])[0] : undefined
  if (!d) return json(403, { error: 'Dossier inaccessible.' })
  const sha1 = hex(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(cle)))
  const adr = d.client_adresse ?? ''
  const cp = adr.match(/\b\d{5}\b/)?.[0] ?? ''
  const ville = cp ? adr.slice(adr.indexOf(cp) + 5).replace(/^[\s,]+/, '') : (d.rdv_commune ?? '')
  const rue = cp ? adr.slice(0, adr.indexOf(cp)).replace(/[\s,]+$/, '') : adr
  const webhook = `${url}/functions/v1/fidealis?retour=1&d=${d.id}&s=${await signer(d.id!)}`
  const marque = env('MARQUE') || 'Eco Habitat'
  const prm = new URLSearchParams({
    referrer: 'mobile', accountKeyHash: sha1, lg: 'fr_FR',
    resellerCompany: marque, resellerFirstName: '', resellerLastName: '', resellerAddress: '', resellerZipCode: '', resellerCity: '', resellerCountry: 'France', resellerPhone: '', resellerMail: '',
    resellerApeCode: '', resellerSiretNumber: '', resellerTvaNumber: '',
    dossierType: '2', dossierName: `${d.numero ?? ''} ${[d.client_prenom, d.client_nom].filter(Boolean).join(' ')}`.trim().slice(0, 120),
    dossierAddress: rue, dossierApartment: '', dossierFloor: '', dossierZipCode: cp, dossierCity: ville, dossierCountry: 'France',
    dossierPhone: d.client_telephone ?? '', dossierEmail: d.client_email ?? '', dossierFiscalCode: '',
    dossierInformations: `Dossier ${d.numero ?? ''} · pose pompe à chaleur`, webhook,
  })
  return json(200, { lien: `https://customer.fidealis.com/dossiers?${prm.toString()}` })
})
