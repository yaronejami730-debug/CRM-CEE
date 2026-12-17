// Ringover (téléphonie) relié au CRM, 24/11/2026.
//  • POST { action: 'sync' } avec l'en-tête x-ringover-secret (tâche planifiée chaque minute, SQL 84) : chaque dossier qui a un numéro
//    de téléphone et pas encore de contact Ringover en reçoit un (prénom, nom, numéro, numéro du dossier). Si le numéro existe déjà chez
//    Ringover (même client, autre voiture, ou contact créé à la main), on le garde tel quel : pas de doublon.
//  • POST { action: 'appels', dossier } par le personnel connecté : les appels échangés avec le numéro du client (60 derniers jours),
//    avec le lien de l'enregistrement et du message vocal. Rien n'est copié en base.
// Secrets : RINGOVER_API_KEY (clé créée dans Ringover › Développeur, droits Contacts lecture/écriture et Appels lecture). SUPABASE_* fournis.
import { API, appelTermine, contactLibre, contactRingover, e164, fenetres, fusionner, numeroExterne, porteNumero, resumeAppel, texteAppel } from './lib.ts'
import { alerterLienSaisie } from '../_shared/alerte-saisie.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Max-Age': '86400', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const egal = (a: string, b: string) => { if (a.length !== b.length) return false; let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0 }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), anon = env('SUPABASE_ANON_KEY'), svc = env('SUPABASE_SERVICE_ROLE_KEY'), cle = env('RINGOVER_API_KEY')
  if (!url || !anon || !svc) return json(503, { error: 'Fonction non configurée.' })
  if (!cle) return json(503, { error: 'Ringover n’est pas encore relié (clé absente).' })
  const S = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
  const R = { Authorization: cle, 'Content-Type': 'application/json' }
  let body: { action?: string; dossier?: string }
  try { body = JSON.parse(await req.text().then((t) => (t.length > 2000 ? '' : t))) } catch { return json(400, { error: 'Requête invalide.' }) }

  try {
    // ── Tâche planifiée : contacts ──
    if (body.action === 'sync') {
      const recu = req.headers.get('x-ringover-secret') ?? ''
      const rg = await fetch(`${url}/rest/v1/ringover_reglage?select=secret&limit=1`, { headers: S })
      const secret = rg.ok ? ((await rg.json()) as { secret: string }[])[0]?.secret ?? '' : ''
      if (!secret || !recu || !egal(recu, secret)) return json(401, { error: 'Accès refusé.' })
      // 8 par minute : Ringover refuse (429) quand on enchaîne trop de requêtes
      const l = await fetch(`${url}/rest/v1/rpc/ringover_a_synchroniser`, { method: 'POST', headers: S, body: JSON.stringify({ p_limit: 8 }) })
      if (!l.ok) return json(502, { error: 'Lecture des dossiers impossible.' })
      const dossiers = (await l.json()) as { id: string; numero: string | null; client_prenom: string | null; client_nom: string | null; client_telephone: string | null }[]
      const noter = (d: { id: string; client_telephone: string | null }, contact: number | null, erreur: string | null, definitif = false) =>
        fetch(`${url}/rest/v1/rpc/ringover_noter`, { method: 'POST', headers: S, body: JSON.stringify({ p_dossier: d.id, p_contact: contact, p_telephone: d.client_telephone, p_erreur: erreur, p_definitif: definitif }) })
      let crees = 0, retrouves = 0, echecs = 0, cleRefusee = false
      const pause = () => new Promise((ok) => setTimeout(ok, 400))   // Ringover refuse (429) les rafales
      /** Un numéro → un contact Ringover : retrouvé s'il existe déjà (pas de doublon), sinon créé. `note` enregistre le résultat. */
      async function envoyer(tel: string | null, corps: (num: string) => unknown, note: (contact: number | null, erreur: string | null, definitif?: boolean) => Promise<unknown>) {
        const num = e164(tel)
        if (!num) { await note(null, 'numéro inutilisable', true); echecs++; return }
        try {
          // déjà chez Ringover ? (même client avec une autre voiture, ou contact saisi à la main)
          const q = await fetch(`${API}/contacts?search=${num}&limit_count=20`, { headers: R })
          if (q.status === 401) { cleRefusee = true; return }
          const existants = q.status === 200 ? ((await q.json()) as { contact_list?: Record<string, unknown>[] }).contact_list ?? [] : []
          const deja = existants.find((c) => porteNumero(c, num))
          if (deja && typeof deja.contact_id === 'number') { await note(deja.contact_id, null); retrouves++; return }
          await pause()
          const c = await fetch(`${API}/contacts`, { method: 'POST', headers: R, body: JSON.stringify({ contacts: [corps(num)] }) })
          if (c.status !== 201 && c.status !== 200) { console.log(JSON.stringify({ erreur: 'ringover-contact', status: c.status })); await note(null, `création refusée (${c.status})`, c.status === 400); echecs++; return }
          const ids = (await c.json().catch(() => [])) as unknown
          const id = Array.isArray(ids) && typeof ids[0] === 'number' ? ids[0] : null
          if (id == null) { await note(null, 'réponse sans identifiant'); echecs++; return }
          await note(id, null); crees++
        } catch { await note(null, 'Ringover injoignable'); echecs++ }
      }
      for (const d of dossiers) {
        await envoyer(d.client_telephone, (num) => contactRingover(d, num), (c, e, def) => noter(d, c, e, def))
        if (cleRefusee) { console.log(JSON.stringify({ erreur: 'ringover-cle' })); return json(502, { error: 'Clé Ringover refusée.' }) }
        await pause()
      }
      // ── Le reste du carnet du CRM (SQL 87) : prospects sans dossier, techniciens, partenaires… dans le lot restant ──
      const reste = 8 - dossiers.length
      if (reste > 0) {
        const a = await fetch(`${url}/rest/v1/rpc/ringover_crm_a_synchroniser`, { method: 'POST', headers: S, body: JSON.stringify({ p_limit: reste }) })
        const fiches = a.ok ? ((await a.json()) as { source: string; id: string; prenom: string | null; nom: string | null; societe: string | null; telephone: string | null }[]) : []
        for (const f of fiches) {
          await envoyer(f.telephone, (num) => contactLibre(f, num), (c, e, def = false) =>
            fetch(`${url}/rest/v1/rpc/ringover_crm_noter`, { method: 'POST', headers: S, body: JSON.stringify({ p_source: f.source, p_id: f.id, p_contact: c, p_telephone: f.telephone, p_erreur: e, p_definitif: def }) }))
          if (cleRefusee) return json(502, { error: 'Clé Ringover refusée.' })
          await pause()
        }
      }
      // ── Appels des 3 dernières heures → messagerie du dossier du client, avec l'enregistrement (SQL 86) ──
      let messages = 0
      try {
        const fin = new Date(Date.now() + 60_000), debut = new Date(Date.now() - 3 * 3600_000)
        const corps = (filtre: boolean) => JSON.stringify({ ...(filtre ? { filter: 'ALL' } : {}), start_date: debut.toISOString(), end_date: fin.toISOString(), limit_count: 200 })
        let a = await fetch(`${API}/calls`, { method: 'POST', headers: R, body: corps(true) })
        if (a.status === 400) a = await fetch(`${API}/calls`, { method: 'POST', headers: R, body: corps(false) })
        const appels = a.status === 200 ? (((await a.json().catch(() => ({}))) as { call_list?: Record<string, unknown>[] }).call_list ?? []).filter(appelTermine) : []
        if (a.status !== 200 && a.status !== 204) console.log(JSON.stringify({ erreur: 'ringover-appels-recents', status: a.status }))
        const parNumero = new Map<string, Record<string, unknown>[]>()
        for (const c of appels) { const n = numeroExterne(c); if (n) parNumero.set(n, [...(parNumero.get(n) ?? []), c]) }
        if (parNumero.size) {
          const m = await fetch(`${url}/rest/v1/rpc/ringover_dossiers_par_numeros`, { method: 'POST', headers: S, body: JSON.stringify({ p_numeros: [...parNumero.keys()] }) })
          const lignes = m.ok ? ((await m.json()) as { numero: string; dossier_id: string }[]) : []
          for (const l of lignes) {
            for (const c of parNumero.get(l.numero) ?? []) {
              const ap = resumeAppel(c)
              if (!ap) continue
              const w = await fetch(`${url}/rest/v1/rpc/ringover_appel_message`, { method: 'POST', headers: S,
                body: JSON.stringify({ p_dossier: l.dossier_id, p_appel: `ringover:${ap.id}`, p_le: ap.le, p_body: texteAppel(ap), p_audio: ap.enregistrement ?? ap.messagerie }) })
              if (w.ok && (await w.json()) === true) {
                messages++
                // statut du dossier (SQL 100) : appel sortant sans réponse → NRP +1 ; appel décroché → client joint
                if (ap.sens === 'sortant' || ap.decroche) await fetch(`${url}/rest/v1/rpc/dossier_nrp`, { method: 'POST', headers: S, body: JSON.stringify({ p_dossier: l.dossier_id, p_action: ap.decroche ? 'joint' : 'plus' }) }).catch(() => undefined)
                // la notification (appel reçu, manqué…) part de la base quand le message est créé (SQL 91)
              }
            }
          }
        }
      } catch { console.log(JSON.stringify({ erreur: 'ringover-messagerie' })) }
      return json(200, { ok: true, traites: dossiers.length, crees, retrouves, echecs, messages })
    }

    // ── Personnel connecté : appels d'un dossier ──
    if (body.action === 'appels') {
      const auth = req.headers.get('authorization') ?? ''
      if (!/^Bearer\s+\S+$/.test(auth)) return json(401, { error: 'Non connecté.' })
      if (!UUID.test(body.dossier ?? '')) return json(400, { error: 'Requête invalide.' })
      const moi = { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' }
      const [st, dr] = await Promise.all([
        fetch(`${url}/rest/v1/rpc/is_staff`, { method: 'POST', headers: moi, body: '{}' }),
        fetch(`${url}/rest/v1/dossiers?id=eq.${body.dossier}&select=client_telephone,created_at`, { headers: moi }),   // droits de la base (RLS)
      ])
      if (!st.ok || (await st.json()) !== true) return json(403, { error: 'Accès refusé.' })
      const d = dr.ok ? ((await dr.json()) as { client_telephone: string | null; created_at: string }[])[0] : undefined
      if (!d) return json(404, { error: 'Dossier introuvable.' })
      const num = e164(d.client_telephone)
      if (!num) return json(200, { appels: [], numero: false })
      // depuis une semaine avant la création du dossier (le premier appel précède souvent la saisie), 60 jours au plus
      const depuis = new Date(new Date(d.created_at).getTime() - 7 * 86400_000)
      const reps = await Promise.all(fenetres(new Date(), depuis).map((f) =>
        fetch(`${API}/calls`, { method: 'POST', headers: R, body: JSON.stringify({ filter: 'ADVANCED', advanced: { ext_numbers: [Number(num)] }, ...f, limit_count: 200 }) })))
      if (reps.some((r) => r.status === 401)) return json(502, { error: 'Clé Ringover refusée : vérifiez ses droits (Appels en lecture).' })
      if (reps.every((r) => r.status !== 200 && r.status !== 204)) { console.log(JSON.stringify({ erreur: 'ringover-appels', status: reps[0]?.status })); return json(502, { error: 'Ringover ne répond pas. Réessayez.' }) }
      const listes = await Promise.all(reps.map(async (r) => (r.status === 200 ? ((await r.json().catch(() => ({}))) as { call_list?: Record<string, unknown>[] }).call_list ?? [] : [])))
      return json(200, { appels: fusionner(listes), numero: true })
    }
    return json(400, { error: 'Requête invalide.' })
  } catch {
    console.log(JSON.stringify({ erreur: 'ringover' }))
    return json(500, { error: 'Une erreur est survenue. Réessayez.' })
  }
})
