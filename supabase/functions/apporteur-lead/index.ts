// Lien d'apporteur d'affaires (/apporteur/<jeton>) : un technicien fait saisir un nouveau client (identité + avis d’impôt + assurance),
// le dossier entre directement dans le CRM, rattaché à lui (dossiers.apporteur_contact_id, base de la commission « client ramené »).
// Publique (sans JWT) : le jeton du lien (contacts.apporteur_token) fait foi. Protections : origine limitée au site, limitation de fréquence
// par empreinte d'IP et par lien (portal_hit), champ leurre anti-robot, validation stricte. Pièces chiffrées comme celles du portail client
// (bucket client-docs, portal_register_doc) puis lues par l'IA pour remplir plaque, véhicule, assureur… (comme client-portal).
// Secrets : PORTAL_BASE_URL, PORTAL_RATE_SALT, DOC_ENCRYPTION_KEYS, BREVO_* (alerte), LEAD_NOTIFY_EMAIL, OPENAI_API_KEY (facultatif).
import { ipKey } from '../client-portal/lib.ts'
import { buildRequest, bytesToBase64, parseResponse } from '../client-portal/extract.ts'
import { brevoEmailPayload, type Mail } from '../send-client-link/lib.ts'
import { ALG, encryptBytes, parseKeyRing, sha256 } from '../_shared/crypto.ts'
import { sha256Hex } from '../_shared/token.ts'
import { apporteurNom, buildApporteurMails, DOC_SLOTS, isJpeg, isPdf, LIMITS, MAX_DOC_BYTES, parseRequest, PHOTO_SLOTS, TOKEN_RE, uploadAllowed, type DocSlot } from './lib.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const origin = () => { try { return new URL(env('PORTAL_BASE_URL')).origin } catch { return '' } }
const allowed = (): string[] => {
  const o = origin(); if (!o) return []
  const u = new URL(o), h = u.hostname
  return [o, `${u.protocol}//${h.startsWith('www.') ? h.slice(4) : 'www.' + h}${u.port ? ':' + u.port : ''}`]
}
const cors = (req: Request): Record<string, string> => {
  const o = req.headers.get('origin') ?? ''
  const base: Record<string, string> = { 'Access-Control-Allow-Headers': 'content-type, x-apporteur-token, x-apporteur-dossier, x-apporteur-slot', 'Access-Control-Max-Age': '86400', 'Access-Control-Allow-Methods': 'POST, OPTIONS', Vary: 'Origin' }
  return o && allowed().includes(o) ? { ...base, 'Access-Control-Allow-Origin': o } : base
}
const json = (req: Request, status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })

interface Apporteur { id: string; prenom: string; nom: string; entreprise: string | null; email: string | null }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) })
  if (req.method !== 'POST') return json(req, 405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), svc = env('SUPABASE_SERVICE_ROLE_KEY'), salt = env('PORTAL_RATE_SALT'), encKey = parseKeyRing(env('DOC_ENCRYPTION_KEYS'))
  if (!url || !svc || !salt || !origin()) return json(req, 503, { error: 'Service non configuré.' })
  const o = req.headers.get('origin')
  if (o && !allowed().includes(o)) return json(req, 403, { error: 'Origine non autorisée.' })

  const H = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
  const rpc = async <T,>(fn: string, args: Record<string, unknown>): Promise<T> => {
    const r = await fetch(`${url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: H, body: JSON.stringify(args) })
    if (!r.ok) throw new Error(`rpc ${fn} ${r.status}`)
    const t = await r.text(); return (t ? JSON.parse(t) : null) as T
  }
  const hit = (bucket: string, l: { limit: number; window: number }) => rpc<boolean>('portal_hit', { p_bucket: bucket, p_limit: l.limit, p_window_s: l.window })
  const badLink = async (ip: string) => {
    if (!(await hit(`apporteur-bad:${ip}`, LIMITS.bad))) return json(req, 429, { error: 'Trop de demandes. Réessayez dans quelques minutes.' })
    return json(req, 404, { error: 'Ce lien n’est plus valable.' })
  }
  const apporteur = async (token: string): Promise<Apporteur | null> => {
    const r = await fetch(`${url}/rest/v1/contacts?apporteur_token=eq.${encodeURIComponent(token)}&select=id,prenom,nom,entreprise,email&limit=1`, { headers: H })
    return r.ok ? ((await r.json()) as Apporteur[])[0] ?? null : null
  }

  try {
    const ip = await ipKey(req.headers.get('x-forwarded-for'), salt)
    if (!(await hit(`apporteur-ip:${ip}`, LIMITS.ip))) return json(req, 429, { error: 'Trop de demandes. Réessayez dans quelques minutes.' })

    // ---- Pièce (avis d’impôt / assurance) : corps binaire, jeton et dossier dans les en-têtes
    const ctype = req.headers.get('content-type') ?? ''
    if (ctype.startsWith('image/jpeg') || ctype.startsWith('application/pdf')) {
      const token = req.headers.get('x-apporteur-token') ?? '', dossier = req.headers.get('x-apporteur-dossier') ?? '', slot = req.headers.get('x-apporteur-slot') ?? ''
      if (!TOKEN_RE.test(token)) return badLink(ip)
      if (!/^[0-9a-f-]{36}$/.test(dossier) || !(DOC_SLOTS as readonly string[]).includes(slot)) return json(req, 400, { error: 'Pièce inconnue.' })
      const pdf = ctype.startsWith('application/pdf')
      if (Number(req.headers.get('content-length') ?? 0) > MAX_DOC_BYTES) return json(req, 413, { error: 'Fichier trop volumineux (8 Mo maximum).' })
      const bytes = new Uint8Array(await req.arrayBuffer())
      if (bytes.length > MAX_DOC_BYTES) return json(req, 413, { error: 'Fichier trop volumineux (8 Mo maximum).' })
      if (pdf ? !isPdf(bytes) : !isJpeg(bytes)) return json(req, 415, { error: pdf ? 'Le fichier doit être un PDF.' : 'Format de photo non pris en charge.' })
      const a = await apporteur(token)
      if (!a) return badLink(ip)
      if (!(await hit(`apporteur-doc:${a.id}`, LIMITS.doc))) return json(req, 429, { error: 'Trop de pièces envoyées. Réessayez plus tard.' })
      const dr = await fetch(`${url}/rest/v1/dossiers?id=eq.${dossier}&select=id,apporteur_contact_id,created_at`, { headers: H })
      const d = dr.ok ? ((await dr.json()) as { id: string; apporteur_contact_id: string | null; created_at: string }[])[0] : undefined
      if (!d || !uploadAllowed(d, a.id)) return json(req, 404, { error: 'Dossier introuvable ou trop ancien : repassez par le CRM.' })
      // Photos de l'impact : en clair dans le bucket photos, enregistrées comme les photos du lien client (origine « client »)
      if ((PHOTO_SLOTS as readonly string[]).includes(slot)) {
        if (pdf) return json(req, 400, { error: 'Pour cette photo, pas de PDF : prenez-la en photo.' })
        const id = crypto.randomUUID(), path = `${d.id}/${id}/original.jpg`
        const up = await fetch(`${url}/storage/v1/object/photos/${path}`, { method: 'POST', headers: { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'image/jpeg', 'x-upsert': 'false' }, body: bytes })
        if (!up.ok) return json(req, 502, { error: 'Envoi impossible. Réessayez.' })
        try { await rpc('portal_register_photo', { p_dossier: d.id, p_id: id, p_slot: slot, p_sha: await sha256(bytes), p_ua: req.headers.get('user-agent'), p_meta: { mode: 'camera' } }) }
        catch (e) { await fetch(`${url}/storage/v1/object/photos/${path}`, { method: 'DELETE', headers: H }).catch(() => undefined); throw e }
        return json(req, 200, { ok: true })
      }
      if (!encKey) return json(req, 503, { error: 'Service non configuré.' })
      const mime: 'image/jpeg' | 'application/pdf' = pdf ? 'application/pdf' : 'image/jpeg'
      const did = crypto.randomUUID(), dpath = `${d.id}/${did}.bin`
      const sealed = await encryptBytes(encKey, bytes, did)
      const up = await fetch(`${url}/storage/v1/object/client-docs/${dpath}`, { method: 'POST', headers: { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/octet-stream', 'x-upsert': 'false' }, body: sealed })
      if (!up.ok) return json(req, 502, { error: 'Envoi impossible. Réessayez.' })
      try { await rpc('portal_register_doc', { p_dossier: d.id, p_id: did, p_slot: slot as DocSlot, p_sha: await sha256(bytes), p_size: bytes.length, p_mime: mime, p_enc: ALG }) }
      catch (e) { await fetch(`${url}/storage/v1/object/client-docs/${dpath}`, { method: 'DELETE', headers: H }).catch(() => undefined); throw e }
      const res = json(req, 200, { ok: true })
      // Lecture IA du document, après la réponse : remplit plaque, véhicule, assureur, n° de contrat… sans jamais bloquer le dépôt
      const key = env('OPENAI_API_KEY')
      if (key) (globalThis as unknown as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil((async () => {
        try {
          if (!(await hit(`ai:apporteur:${a.id}`, { limit: 60, window: 3600 }))) return
          const r = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(buildRequest(env('OPENAI_MODEL') || 'gpt-6.1-terra', mime, bytesToBase64(bytes))) })
          if (!r.ok) { console.log(JSON.stringify({ erreur: 'openai', status: r.status })); return }
          const data = parseResponse(await r.json())
          if (data) await rpc('portal_apply_extraction', { p_dossier: d.id, p_data: data })
        } catch { console.log(JSON.stringify({ erreur: 'extraction' })) }
      })())
      return res
    }

    // ---- JSON : « info » (qui est l'apporteur) ou « create » (nouveau client)
    const p = parseRequest(await req.text().then((t) => (t.length > 4000 ? '' : t)))
    if (!p.ok) return json(req, 400, { error: p.error })
    const a = await apporteur(p.req.token)
    if (!a) return badLink(ip)
    if (p.req.action === 'info') return json(req, 200, { apporteur: apporteurNom(a) })
    if (p.req.robot) return json(req, 200, { ok: true, dossier_id: crypto.randomUUID(), numero: '' })   // leurre rempli : on ne dit rien
    if (!(await hit(`apporteur-create:${a.id}`, LIMITS.create))) return json(req, 429, { error: 'Trop de demandes. Réessayez dans quelques minutes.' })
    const c = p.req.client
    const r = await fetch(`${url}/rest/v1/dossiers`, { method: 'POST', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify({
      statut: 'Nouveau', plaque: '', client_prenom: c.prenom, client_nom: c.nom, client_telephone: c.telephone, client_email: c.email || null, client_adresse: c.adresse || null,
      // adresse localisée par l'autocomplétion : c'est directement le lieu d'intervention (le CRM n'a plus à la géocoder)
      ...(c.lat != null && c.lon != null ? { rdv_adresse: c.adresse, rdv_lat: c.lat, rdv_lon: c.lon, rdv_code_insee: c.insee, rdv_commune: c.commune } : {}),
      apporteur_contact_id: a.id, created_by: null }) })
    if (!r.ok) { console.log(JSON.stringify({ erreur: 'apporteur-create', status: r.status })); return json(req, 502, { error: 'Enregistrement impossible. Réessayez.' }) }
    const dos = ((await r.json()) as { id: string; numero: string }[])[0]
    if (!dos) return json(req, 502, { error: 'Enregistrement impossible. Réessayez.' })
    try { await fetch(`${url}/rest/v1/audit_log`, { method: 'POST', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ dossier_id: dos.id, user_id: null, action: 'modification', details: { champs: ['apporteur_contact_id'], apporteur: apporteurNom(a) } }) }) } catch { /* trace facultative */ }

    // Deux mails (Brevo) : à l'équipe (« un apporteur d'affaires vient d'ajouter un dossier ») et à l'apporteur (confirmation + bouton vers ses dossiers).
    // Un échec d'envoi n'empêche jamais l'enregistrement.
    const base = env('PORTAL_BASE_URL').replace(/\/+$/, ''), bkey = env('BREVO_API_KEY'), sender = env('BREVO_SENDER_EMAIL'), to = env('LEAD_NOTIFY_EMAIL') || sender
    if (bkey && sender) {
      const mails = buildApporteurMails({ apporteur: apporteurNom(a), client: `${c.prenom} ${c.nom}`.trim(), telephone: c.telephone, adresse: c.adresse, numero: dos.numero ?? '', crmUrl: `${base}/crm/dossiers/${dos.id}`, apportsUrl: `${base}/crm/apports`, baseUrl: base })
      const envoyer = (dest: string, toName: string | null, mail: Mail, tag: string) => fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': bkey, 'Content-Type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ ...brevoEmailPayload({ senderName: env('BREVO_SENDER_NAME') || 'Eco Habitat', senderEmail: sender, to: dest, toName, mail }), tags: [tag] }) })
        .then((m) => { if (!m.ok) console.log(JSON.stringify({ erreur: 'brevo-' + tag, status: m.status })) }).catch(() => console.log(JSON.stringify({ erreur: 'brevo-' + tag, status: 0 })))
      await Promise.all([false as boolean && to ? envoyer(to, null, mails.interne, 'apporteur') : Promise.resolve(), a.email ? envoyer(a.email, apporteurNom(a), mails.apporteur, 'apporteur-confirmation') : Promise.resolve()])
    }
    return json(req, 200, { ok: true, dossier_id: dos.id, numero: dos.numero })
  } catch {
    console.log(JSON.stringify({ erreur: 'apporteur' }))   // aucun détail : pas de donnée personnelle dans les journaux
    return json(req, 500, { error: 'Une erreur est survenue. Réessayez.' })
  }
})

// sha256Hex réexporté pour garder une seule implémentation côté tests (jetons) ; les octets passent par _shared/crypto.ts
export { sha256Hex }
