// E-mails de Réseau Glace → messagerie du dossier (26/11/2026, SQL 109).
// La boîte contact@expressparebrise.io (Hostinger) appelle cette fonction à CHAQUE e-mail reçu (webhook « message.received »,
// en-tête Authorization: Bearer <secret du webhook>). Tout e-mail qui ne vient pas de @reseauglass.fr est ignoré : rien n'est lu ni gardé.
// Corps du webhook Hostinger : { id, event, timestamp, data: { messageId, uid, subject, from, to, date, plainBody, htmlBody, … } }.
// Le dossier est retrouvé par le n° de dossier Réseau Glace déjà connu, sinon par la plaque (et le nom si plusieurs), sinon par le nom seul.
// Le message est posté signé « 🤖 Réseau Glace » ; le bureau est prévenu comme pour tout message (cloche, son).
// Secret : RG_WEBHOOK_SECRET (le secret du webhook Hostinger).
// 01/12/2026 : le webhook TRONQUE les gros e-mails (nouveau modèle Réseau Glace, messages coupés à ~130 caractères). Si le texte reçu
// n'a pas l'encadré « N° de dossier », l'e-mail entier est relu dans la boîte (secret HOSTINGER_MAIL_TOKEN, lecture seule).
// Réimport : { action: "resync", depuis: "AAAA-MM-JJ" } (bureau connecté, ou secret du webhook) relit les e-mails Réseau Glace depuis cette date,
// corrige les messages coupés déjà postés et poste ceux qui manquent.
import { actionRG, auteurDossier, deReseauGlace, etapeApres, lireMail, messageDossier, nomNet, plaqueNette, sansHtml, texteComplet } from './lib.ts'
import { alerterLienSaisie } from '../_shared/alerte-saisie.ts'
import { BoiteMail } from '../_shared/hostinger-mail.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

/** Cherche un champ dans le corps du webhook, quelle que soit sa forme (data.message.subject, message.subject, subject…) */
function champ(o: unknown, noms: string[], prof = 0): unknown {
  if (!o || typeof o !== 'object' || prof > 5) return undefined
  for (const n of noms) if (n in (o as Record<string, unknown>)) { const v = (o as Record<string, unknown>)[n]; if (v != null && v !== '') return v }
  for (const v of Object.values(o as Record<string, unknown>)) { const r = champ(v, noms, prof + 1); if (r !== undefined) return r }
  return undefined
}
const texteDe = (v: unknown): string => typeof v === 'string' ? v
  : Array.isArray(v) ? v.map(texteDe).join(', ')
  : v && typeof v === 'object' ? [(v as { name?: string }).name, (v as { address?: string }).address].filter(Boolean).join(' <') + ((v as { address?: string }).address ? '>' : '') : ''
/** Texte utile d'un e-mail : le HTML d'abord (le texte brut du webhook est un résumé sur une ligne), sinon le texte brut */
const texteMail = (html: string, plain: string) => { const h = html ? sansHtml(html) : ''; return texteComplet(h) ? h : (plain || h) }
const idNet = (s: string) => s.trim().replace(/^<|>$/g, '')

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const secret = env('RG_WEBHOOK_SECRET'), url = env('SUPABASE_URL'), svc = env('SUPABASE_SERVICE_ROLE_KEY')
  if (!secret || !url || !svc) return json(503, { error: 'Non configuré.' })
  const H = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
  const auth = req.headers.get('authorization') ?? ''
  const parWebhook = auth.length === secret.length + 7 && auth === `Bearer ${secret}`
  let b: unknown
  try { b = JSON.parse((await req.text()).slice(0, 2_000_000)) } catch { return json(400, { error: 'Requête invalide.' }) }
  const token = env('HOSTINGER_MAIL_TOKEN')
  const boite = token ? new BoiteMail(token, env('HOSTINGER_MAILBOX_ID') || undefined) : null

  type D = { id: string; plaque: string | null; client_prenom: string | null; client_nom: string | null; etape_bureau: string | null }
  const get = async (q: string, n = 20) => { const r = await fetch(`${url}/rest/v1/dossiers?purged_at=is.null&${q}&select=id,plaque,client_prenom,client_nom,etape_bureau&limit=${n}`, { headers: H }); return r.ok ? ((await r.json()) as D[]) : [] }
  /** Le dossier d'un e-mail : n° Réseau Glace connu → plaque (+ nom) → nom seul ; jamais au hasard */
  async function dossierDe(m: ReturnType<typeof lireMail>): Promise<D | undefined> {
    const nom = nomNet(m.client), memeNom = (d: D) => !!nom && (nomNet(`${d.client_prenom ?? ''} ${d.client_nom ?? ''}`) === nom || nomNet(`${d.client_nom ?? ''} ${d.client_prenom ?? ''}`) === nom)
    let d: D | undefined
    if (m.rg_dossier) d = (await get(`rg_dossier=eq.${m.rg_dossier}`))[0]
    if (!d && m.plaque) {
      const l = (await get(`plaque=ilike.${encodeURIComponent(`*${plaqueNette(m.plaque).slice(0, 2)}*${plaqueNette(m.plaque).slice(5)}*`)}`)).filter((x) => plaqueNette(x.plaque) === plaqueNette(m.plaque))
      d = l.length === 1 ? l[0] : l.find(memeNom)
    }
    if (!d && nom) { const l = (await get(`client_nom=not.is.null&order=created_at.desc`, 500)).filter(memeNom); if (l.length === 1) d = l[0] }
    return d
  }
  /** Poste l'e-mail dans la messagerie du dossier (+ étape, + « À traiter ») ; `alerter` = false au réimport (pas de notifications en rafale) */
  async function poster(ligneId: number, m: ReturnType<typeof lireMail>, quandMail: string | null, alerter: boolean) {
    const maj = (p: Record<string, unknown>) => fetch(`${url}/rest/v1/reseauglace_mails?id=eq.${ligneId}`, { method: 'PATCH', headers: H, body: JSON.stringify(p) })
    await maj({ rg_dossier: m.rg_dossier, client: m.client?.slice(0, 120), plaque: m.plaque, texte: m.texte })
    const d = await dossierDe(m)
    if (!d) { await maj({ resultat: 'sans_dossier' }); return { dossier: null as string | null, poste: false } }
    // 28/11/2026 : 1er e-mail de Réseau Glace sur ce dossier → « Chez Réseau Glace » (s'il n'y était pas encore)
    if (['nouveau', 'attente_documents', 'attente_verif_rg'].includes(d.etape_bureau ?? 'nouveau')) {
      const ok = await fetch(`${url}/rest/v1/dossiers?id=eq.${d.id}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ etape_bureau: 'chez_rg' }) }).then((r) => r.ok).catch(() => false)
      if (ok) d.etape_bureau = 'chez_rg'
    }
    if (m.rg_dossier) await fetch(`${url}/rest/v1/dossiers?id=eq.${d.id}&rg_dossier=is.null`, { method: 'PATCH', headers: H, body: JSON.stringify({ rg_dossier: m.rg_dossier }) })
    const p = await fetch(`${url}/rest/v1/rpc/reseauglace_message`, { method: 'POST', headers: H, body: JSON.stringify({ p_dossier: d.id, p_body: messageDossier(m), p_nom: auteurDossier(m), p_le: quandMail }) })
    await maj({ dossier_id: d.id, resultat: p.ok ? 'poste' : 'erreur' })
    // 26/11/2026 : ce que Réseau Glace demande → « À traiter » (notification + cloche) et, si c'est sûr, l'étape avance
    const a = actionRG(`${m.titre} ${m.texte}`)
    if (a) {
      const e = etapeApres(d.etape_bureau, a.etape)
      if (e) await fetch(`${url}/rest/v1/dossiers?id=eq.${d.id}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ etape_bureau: e }) }).catch(() => undefined)
      if (alerter) await alerterLienSaisie(env, url, H, d.id, 'suivi', a.texte, 0, true).catch(() => undefined)
    }
    return { dossier: d.id, poste: p.ok }
  }

  // ===== Réimport (bureau connecté ou secret du webhook) =====
  if ((b as { action?: string })?.action === 'resync') {
    if (!parWebhook) {
      const moi = { apikey: svc, Authorization: auth }
      const [u, st] = await Promise.all([fetch(`${url}/auth/v1/user`, { headers: moi }), fetch(`${url}/rest/v1/rpc/is_staff`, { method: 'POST', headers: { ...moi, 'Content-Type': 'application/json' }, body: '{}' })])
      const user = u.ok ? ((await u.json()) as { id?: string }) : {}
      if (!user.id || !st.ok || (await st.json()) !== true) return json(403, { error: 'Accès refusé.' })
    }
    if (!boite) return json(503, { error: 'Accès à la boîte mail non configuré (secret HOSTINGER_MAIL_TOKEN manquant).' })
    const depuis = String((b as { depuis?: string }).depuis ?? '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(depuis)) return json(400, { error: 'Date de départ invalide.' })
    let liste: Awaited<ReturnType<BoiteMail['mailsRG']>>
    try { liste = await boite.mailsRG(depuis) } catch (e) { console.log(JSON.stringify({ erreur: 'rg-resync-liste', detail: String((e as Error).message).slice(0, 80) })); return json(502, { error: 'Lecture de la boîte mail impossible (jeton Hostinger ?).' }) }
    const bilan = { lus: liste.length, corriges: 0, postes: 0, identiques: 0, sans_dossier: 0, erreurs: 0 }
    for (const e of liste.slice(0, 150)) {
      try {
        const full = await boite.texte(e.uid)
        if (!full) { bilan.erreurs++; continue }
        const m = lireMail(e.subject, texteMail(full.html, full.text))
        const ids = [idNet(e.messageId), `<${idNet(e.messageId)}>`, `uid:${e.uid}`]
        const rows = (await fetch(`${url}/rest/v1/reseauglace_mails?message_id=in.(${ids.map((x) => `"${x.replace(/"/g, '')}"`).join(',')})&select=id,texte,dossier_id,resultat,sujet&limit=1`, { headers: H }).then((r) => r.json()).catch(() => [])) as { id: number; texte: string | null; dossier_id: string | null; resultat: string; sujet: string | null }[]
        const ligne = rows[0]
        const dt = new Date(e.date), quand = Number.isNaN(dt.getTime()) ? null : dt.toISOString()
        if (!ligne) {   // jamais reçu par le webhook : on le poste maintenant
          const ins = await fetch(`${url}/rest/v1/reseauglace_mails?on_conflict=message_id`, { method: 'POST', headers: { ...H, Prefer: 'resolution=ignore-duplicates,return=representation' }, body: JSON.stringify({ message_id: idNet(e.messageId) || `uid:${e.uid}`, sujet: e.subject.slice(0, 300), recu_at: quand ?? new Date().toISOString() }) })
          const l = ins.ok ? ((await ins.json()) as { id: number }[])[0] : undefined
          if (!l) { bilan.erreurs++; continue }
          const r = await poster(l.id, m, quand, false); if (r.poste) bilan.postes++; else bilan.sans_dossier++
          continue
        }
        if ((ligne.texte ?? '') === m.texte) { bilan.identiques++; continue }
        if (ligne.resultat === 'poste' && ligne.dossier_id) {
          // le message coupé déjà posté est remplacé par le message entier (même place dans la conversation)
          const ancien = messageDossier({ ...lireMail(ligne.sujet ?? e.subject, ''), texte: ligne.texte ?? '' })
          const p = await fetch(`${url}/rest/v1/dossier_messages?dossier_id=eq.${ligne.dossier_id}&author_role=eq.reseauglace&body=eq.${encodeURIComponent(ancien)}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify({ body: messageDossier(m) }) })
          const n = p.ok ? ((await p.json()) as unknown[]).length : 0
          await fetch(`${url}/rest/v1/reseauglace_mails?id=eq.${ligne.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ texte: m.texte, rg_dossier: m.rg_dossier, client: m.client?.slice(0, 120), plaque: m.plaque }) })
          if (n) bilan.corriges++
          else { const r = await poster(ligne.id, m, quand, false); if (r.poste) bilan.postes++; else bilan.erreurs++ }   // message introuvable (modifié) : reposté
          continue
        }
        // pas encore rattaché (sans dossier, sans texte) : nouvel essai avec le texte entier
        const r = await poster(ligne.id, m, quand, false); if (r.poste) bilan.postes++; else bilan.sans_dossier++
      } catch (err) { bilan.erreurs++; console.log(JSON.stringify({ erreur: 'rg-resync', uid: e.uid, detail: String((err as Error).message).slice(0, 80) })) }
    }
    return json(200, { ok: true, ...bilan })
  }

  // ===== Webhook : un e-mail reçu =====
  if (!parWebhook) return json(401, { error: 'Accès refusé.' })
  const from = texteDe(champ(b, ['from', 'sender']))
  if (!deReseauGlace(from)) return json(200, { ok: true, ignore: 'pas Réseau Glace' })   // vos autres e-mails : rien n'est gardé

  const sujet = texteDe(champ(b, ['subject', 'sujet']))
  const uid = champ(b, ['uid'])
  const idMsg = idNet(String(champ(b, ['messageId', 'message_id', 'Message-ID']) ?? (uid != null ? `uid:${uid}` : `${sujet}|${Date.now()}`))).slice(0, 300)
  let texte = texteMail(texteDe(champ(b, ['htmlBody', 'html', 'body_html'])), texteDe(champ(b, ['plainBody', 'text', 'plain', 'textBody', 'body_text'])))
  // 01/12/2026 : e-mail tronqué par le webhook → relu en entier dans la boîte
  if (!texteComplet(texte) && boite && Number(uid) > 0) {
    try { const full = await boite.texte(Number(uid)); if (full) { const t = texteMail(full.html, full.text); if (t) texte = t } }
    catch (e) { console.log(JSON.stringify({ erreur: 'rg-relecture', detail: String((e as Error).message).slice(0, 80) })) }
  }
  // un même e-mail n'est jamais traité deux fois
  const ins = await fetch(`${url}/rest/v1/reseauglace_mails?on_conflict=message_id`, { method: 'POST', headers: { ...H, Prefer: 'resolution=ignore-duplicates,return=representation' },
    body: JSON.stringify({ message_id: idMsg, sujet: sujet.slice(0, 300) }) })
  const ligne = ins.ok ? ((await ins.json()) as { id: number }[])[0] : undefined
  if (!ligne) return json(200, { ok: true, deja: true })
  if (!texte) { await fetch(`${url}/rest/v1/reseauglace_mails?id=eq.${ligne.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ resultat: 'sans_texte' }) }); console.log(JSON.stringify({ rg: 'sans_texte', cles: Object.keys((b ?? {}) as object).slice(0, 12) })); return json(200, { ok: true, sans_texte: true }) }

  // l'heure réelle de l'e-mail (le message prend sa place dans l'ordre chronologique)
  const dt = new Date(String(champ(b, ['date']) ?? '')), quandMail = Number.isNaN(dt.getTime()) || dt.getTime() > Date.now() + 60_000 ? null : dt.toISOString()
  const r = await poster(ligne.id, lireMail(sujet, texte), quandMail, true)
  return json(200, { ok: true, ...r })
})
