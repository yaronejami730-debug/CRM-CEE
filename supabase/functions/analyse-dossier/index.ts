// Analyse IA interne d'un dossier (25/11/2026, SQL 96) : bouton « 🤖 Analyser » du tableau de bord (personnel connecté).
// L'état du dossier, SANS donnée personnelle, part à OpenAI (gpt-6.1-terra, peu coûteux) ; la réponse est gardée (dossier_analyses)
// et resservie tant que rien n'a changé (même empreinte) : on ne repaie pas. Rien n'est envoyé au client.
// Secrets : OPENAI_API_KEY (OPENAI_MODEL facultatif).
import { sha256Hex } from '../_shared/token.ts'
import { lire, masquer, prompt, requete, type Faits } from './lib.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Max-Age': '86400' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const KIND: Record<string, string> = { cession: 'cession de créance', ordre: 'ordre de réparation', devis: 'devis', facture: 'facture', attestation_garantie: 'attestation de garantie', accord: 'accord assurance', rapport_calibrage: 'rapport de calibrage', preuve_notif: 'preuve de notification', echange: 'échange', autre: 'autre document' }
// Messagerie interne (26/11/2026) : le bureau (CRM) ↔ la saisie (Noam), + les commentaires de Réseau Glace posés par le robot. Le client n'y écrit jamais.
const QUI: Record<string, string> = { saisie: 'Saisie (Noam)', reseauglace: 'Réseau Glace', admin: 'Bureau (CRM)', staff: 'Bureau (CRM)' }
/** 09/12/2026 : échanges Réseau Glace réécrits depuis leur site : « Noam Benchimol → Reseauglass » = nous ; « 🏢 X · Reseauglass (rôle) » = eux */
const quiRG = (nom: string | null) => /→\s*Reseauglass/i.test(nom ?? '') ? 'Nous → Réseau Glace (Noam)' : `Réseau Glace${(nom ?? '').match(/\(([^)]+)\)\s*$/) ? ` (${(nom ?? '').match(/\(([^)]+)\)\s*$/)![1]})` : ''}`
const ACTION: Record<string, string> = { tech_creneau_valide: 'date validée avec le client', statut_force: 'statut changé à la main', lien_envoye: 'lien envoyé', relance_lien: 'relance envoyée' }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), anon = env('SUPABASE_ANON_KEY'), svc = env('SUPABASE_SERVICE_ROLE_KEY'), key = env('OPENAI_API_KEY')
  if (!url || !anon || !svc) return json(503, { error: 'Service non configuré.' })
  const auth = req.headers.get('authorization') ?? ''
  if (!/^Bearer\s+\S+$/.test(auth) || auth === `Bearer ${anon}`) return json(401, { error: 'Non connecté.' })
  let b: { dossier?: string; forcer?: boolean }
  try { b = JSON.parse((await req.text()).slice(0, 500)) } catch { return json(400, { error: 'Requête invalide.' }) }
  const id = (b.dossier ?? '').toLowerCase()
  if (!UUID.test(id)) return json(400, { error: 'Requête invalide.' })
  // appel interne de l'app de saisie (fonction saisie-dossier, clé de service, après le code d'accès) : pas de contrôle « personnel »
  if (auth !== `Bearer ${svc}`) {
    const moi = { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' }
    const st = await fetch(`${url}/rest/v1/rpc/is_staff`, { method: 'POST', headers: moi, body: '{}' })
    if (!st.ok || (await st.json()) !== true) return json(403, { error: 'Accès refusé.' })
  }

  const H = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
  const get = async <T,>(c: string): Promise<T[]> => { const r = await fetch(`${url}/rest/v1/${c}`, { headers: H }); return r.ok ? ((await r.json()) as T[]) : [] }
  const jours = (iso: string | null | undefined) => (iso ? Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400_000)) : null)
  try {
    const d = (await get<Record<string, string | null>>(`dossiers?id=eq.${id}&purged_at=is.null&select=statut,etape_bureau,created_at,date_intervention,heure_intervention,tech_contact_id,tech_envoye_at,tech_done_at,client_declared_at`))[0]
    if (!d) return json(404, { error: 'Dossier introuvable.' })
    const [man, docs, toks, crs, mis, evs, msgs] = await Promise.all([
      fetch(`${url}/rest/v1/rpc/lien_relance_manquants`, { method: 'POST', headers: H, body: JSON.stringify({ p_dossier: id }) }).then((r) => (r.ok ? r.json() as Promise<string[]> : [])).catch(() => [] as string[]),
      get<{ kind: string; created_at: string }>(`dossier_documents?dossier_id=eq.${id}&select=kind,created_at&order=created_at`),
      get<{ sent_at: string | null; last_used_at: string | null; use_count: number | null }>(`client_tokens?dossier_id=eq.${id}&kind=eq.portail&sent_at=not.is.null&select=sent_at,last_used_at,use_count&order=sent_at.asc`),
      get<{ choisi_at: string | null; created_at: string }>(`tech_creneaux?dossier_id=eq.${id}&annule_at=is.null&select=choisi_at,created_at&order=created_at`),
      get<{ rapport_at: string | null; envoye_at: string | null }>(`cal_missions?dossier_id=eq.${id}&annule_at=is.null&select=rapport_at,envoye_at`),
      get<{ action: string; created_at: string }>(`audit_log?dossier_id=eq.${id}&select=action,created_at&order=created_at.desc&limit=12`),
      // les 120 derniers messages (texte seulement ; un vocal sans texte est signalé)
      get<{ body: string | null; author_role: string | null; author_nom: string | null; created_at: string }>(`dossier_messages?dossier_id=eq.${id}&author_role=not.in.(appel,technicien_app)&select=body,author_role,author_nom,created_at&order=created_at.desc&limit=120`),
    ])
    // Chronologie datée, construite sans IA (exacte) : l'IA la met en forme (26/11/2026, « on a reçu ci, le technicien a été prévenu… »)
    const leFr = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Paris' }) : '')
    const chrono = () => {
      const c: [string, string][] = []
      const add = (iso: string | null | undefined, t: string) => { if (iso) c.push([iso, `${leFr(iso)} : ${t}`]) }
      add(d.created_at, 'dossier créé')
      if (toks[0]) add(toks[0].sent_at, 'lien de dépôt envoyé au client')
      for (const t of toks.slice(1)) add(t.sent_at, 'relance automatique envoyée au client')
      const ouvert = toks.map((t) => t.last_used_at).filter(Boolean).sort()[0]; add(ouvert, 'le client a ouvert son lien')
      add(d.client_declared_at, 'le client a terminé sa déclaration')
      for (const x of docs) add(x.created_at, `${KIND[x.kind] ?? x.kind} reçu(e)`)
      add(d.tech_envoye_at, 'technicien prévenu (notification + e-mail)')
      if (crs[0]) add(crs[0].created_at, `le technicien a proposé ${crs.length} date(s)`)
      const choisi = crs.find((x) => x.choisi_at); if (choisi) add(choisi.choisi_at, 'date validée avec le client, technicien prévenu')
      add(d.tech_done_at, 'intervention terminée, photos du technicien reçues')
      if (mis[0]) { add(mis[0].envoye_at, 'véhicule envoyé au calibreur'); add(mis[0].rapport_at, 'rapport de calibrage reçu') }
      c.sort((a, b) => a[0].localeCompare(b[0]))
      const l = c.map((x) => x[1])
      const m = Array.isArray(man) ? man : []
      const recues = [['carte_grise', 'avis d’impôt'], ['attestation', 'taxe foncière']].filter(([k]) => toks.length && !m.some((x) => x.startsWith(k!))).map(([, v]) => v)
      if (recues.length) l.push(`Pièces du client déjà reçues : ${recues.join(' et ')}`)
      if (d.date_intervention) l.push(`Rendez-vous d’intervention prévu : ${new Date(`${d.date_intervention.slice(0, 10)}T12:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}${d.heure_intervention ? ` à ${d.heure_intervention.slice(0, 5).replace(':00', ' h').replace(':', ' h ')}` : ''}`)
      return l
    }
    const f: Faits = {
      statut: d.statut ?? '', etape: d.etape_bureau ?? 'nouveau', jours: jours(d.created_at) ?? 0,
      lien_envoye_jours: toks.length ? jours(toks[0]!.sent_at) : null, lien_utilise: toks.some((t) => !!t.last_used_at || (t.use_count ?? 0) > 0),
      manquants: Array.isArray(man) ? man : [], documents: [...new Set(docs.map((x) => KIND[x.kind] ?? x.kind))],
      date_intervention: !!d.date_intervention,
      technicien: !d.tech_contact_id ? 'pas encore envoyé' : d.tech_done_at ? 'intervention terminée (photos reçues)' : crs.some((c) => c.choisi_at) ? 'date validée' : crs.length ? `${crs.length} date(s) proposée(s), à valider avec le client` : 'envoyé, attend ses dates',
      calibrage: !mis.length ? 'pas envoyé' : mis[0]!.rapport_at ? 'rapport reçu' : 'envoyé, rapport attendu',
      relances: toks.length > 1 ? toks.length - 1 : 0,
      evenements: evs.map((e) => `${ACTION[e.action] ?? e.action.replace(/_/g, ' ')} (il y a ${jours(e.created_at)} j)`),
      chronologie: chrono(),
      messages: msgs.reverse().map((m) => `- [${m.author_role === 'reseauglace' ? quiRG(m.author_nom) : QUI[m.author_role ?? ''] ?? `Bureau (CRM${m.author_nom ? ` · ${m.author_nom}` : ''})`}, ${new Date(m.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'Europe/Paris' })}] ${masquer(m.body ?? '') || '(message vocal)'}`),
    }
    // état du dossier, pour le bouton d'action du CRM (calculé à chaque fois, sans IA)
    const etat = { manquants: f.manquants, lien: f.lien_envoye_jours != null, technicien: f.technicien, tech: !!d.tech_contact_id, date: f.date_intervention, calibrage: f.calibrage }
    const texte = prompt(f), empreinte = await sha256Hex(texte)
    const deja = (await get<{ empreinte: string; resultat: unknown; created_at: string }>(`dossier_analyses?dossier_id=eq.${id}&select=empreinte,resultat,created_at`))[0]
    if (deja && deja.empreinte === empreinte && !b.forcer) return json(200, { ...(deja.resultat as object), le: deja.created_at, cache: true, etat })
    if (!key) return json(503, { error: 'Analyse IA non configurée.' })
    const r = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(requete(env('OPENAI_MODEL') || 'gpt-6.1-terra', f)) })
    if (!r.ok) { console.log(JSON.stringify({ erreur: 'openai', status: r.status })); return json(503, { error: 'Analyse indisponible. Réessayez plus tard.' }) }
    const a = lire(await r.json())
    if (!a) return json(503, { error: 'Analyse indisponible. Réessayez plus tard.' })
    const le = new Date().toISOString()
    await fetch(`${url}/rest/v1/dossier_analyses?on_conflict=dossier_id`, { method: 'POST', headers: { ...H, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ dossier_id: id, empreinte, resultat: a, created_at: le }) })
    return json(200, { ...a, le, cache: false, etat })
  } catch (e) {
    console.log(JSON.stringify({ erreur: 'analyse', detail: String((e as Error).message ?? '').slice(0, 60) }))
    return json(500, { error: 'Analyse indisponible. Réessayez plus tard.' })
  }
})
