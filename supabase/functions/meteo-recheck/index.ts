// Revérification météo des rendez-vous, appelée CHAQUE HEURE par pg_cron (pg_net) avec l'en-tête x-meteo-secret = METEO_RECHECK_SECRET. Clé de service uniquement.
// La fonction décide d'après l'heure de Paris :
//   7 h  : tous les rendez-vous des 15 prochains jours (contrôle quotidien ; renforcé à J-3 et le jour J)
//   18 h : renforcé à J-3 et J-1 ; pour J-1, prépare aussi le SMS du lieu au client (jamais envoyé sans validation de l'équipe : fonction send-lieu-sms)
// Chaque vérification est historisée (meteo_checks). Si le verdict bascule entre favorable et pluie, l'équipe est alertée : notification CRM
// (meteo_checks.alerte, visible sur la liste des dossiers), e-mail (EQUIPE_ALERT_EMAIL) et SMS (EQUIPE_ALERT_PHONE) avec les parkings proposés.
// ?force=matin|soir : lance la tâche à n'importe quelle heure (essai) ; ?dry=1 : liste ce qui serait vérifié sans rien écrire ni envoyer.
// Secrets : METEO_RECHECK_SECRET, EQUIPE_ALERT_PHONE, EQUIPE_ALERT_EMAIL (sinon LEAD_NOTIFY_EMAIL, puis BREVO_SENDER_EMAIL), BREVO_API_KEY, BREVO_SENDER_EMAIL,
// ALLMYSMS_LOGIN, ALLMYSMS_API_KEY, ALLMYSMS_SENDER, PORTAL_BASE_URL. Journaux : identifiants de dossiers et compteurs seulement.
import { alerteChangement, creneauHeures, joursAvant, lireMeteo, messageAlerte, parisMaintenant, parkingsUtilisables, plusProches, seuilsDe, smsLieu, HORIZON_JOURS, type ParkingLite, type Verdict } from '../_shared/meteo.ts'
import { sendAllMySms, smsConfig } from '../_shared/sms.ts'
import { esc } from '../_shared/email-layout.ts'
import { normalizePhone } from '../send-client-link/lib.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

interface Dossier {
  id: string; numero: string | null; plaque: string | null; client_prenom: string | null; date_intervention: string; creneau: string | null
  heure_intervention: string | null; heure_fin_intervention: string | null; rdv_lat: number; rdv_lon: number; rdv_parking_id: string | null; rdv_parking_nom: string | null
  rdv_adresse: string | null; client_adresse: string | null; meteo_verdict: Verdict | null; prix_partner_id: string | null; sms_lieu_envoye_at: string | null
}
const addDays = (iso: string, n: number) => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) + n)).toISOString().slice(0, 10)

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), svc = env('SUPABASE_SERVICE_ROLE_KEY'), secret = env('METEO_RECHECK_SECRET')
  if (!url || !svc || !secret) return json(503, { error: 'Fonction non configurée.' })
  if (req.headers.get('x-meteo-secret') !== secret) return json(401, { error: 'Non autorisé.' })
  const q = new URL(req.url).searchParams
  const now = parisMaintenant()
  const force = q.get('force'), dry = q.get('dry') === '1'
  const mode = force === 'matin' || force === 'soir' ? force : now.heure === 7 ? 'matin' : now.heure === 18 ? 'soir' : null
  if (!mode) return json(200, { skipped: true, heure_paris: now.heure })

  const H = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
  const get = async <T>(path: string): Promise<T[]> => { const r = await fetch(`${url}/rest/v1/${path}`, { headers: H }); if (!r.ok) throw new Error(`lecture ${path.split('?')[0]} : ${r.status}`); return (await r.json()) as T[] }
  const write = (path: string, method: string, body: unknown) => fetch(`${url}/rest/v1/${path}`, { method, headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify(body) })

  let dossiers: Dossier[], seuils
  try {
    seuils = seuilsDe((await get<{ value: unknown }>('app_settings?key=eq.meteo&select=value'))[0]?.value)
    const bas = now.date, haut = addDays(now.date, HORIZON_JOURS)
    dossiers = await get<Dossier>(`dossiers?select=id,numero,plaque,client_prenom,date_intervention,creneau,heure_intervention,heure_fin_intervention,rdv_lat,rdv_lon,rdv_parking_id,rdv_parking_nom,rdv_adresse,client_adresse,meteo_verdict,prix_partner_id,sms_lieu_envoye_at`
      + `&rdv_lat=not.is.null&rdv_lon=not.is.null&date_intervention=gte.${bas}&date_intervention=lte.${haut}&tech_done_at=is.null&statut=not.in.(Clos,Annulé,Posé)&order=date_intervention`)
  } catch (e) { console.log(JSON.stringify({ erreur: 'meteo-recheck-lecture', detail: (e as Error).message })); return json(502, { error: 'Lecture impossible.' }) }

  // Ce qu'on vérifie : 7 h → tout ; 18 h → J-3 et J-1
  const taches = dossiers.map((d) => ({ d, jours: joursAvant(d.date_intervention, now.date) })).filter(({ jours }) => (mode === 'matin' ? jours >= 0 : jours === 1 || jours === 3))
    .map((t) => ({ ...t, kind: (t.jours === 0 ? 'j0' : t.jours === 1 ? 'j1' : t.jours === 3 ? 'j3' : 'quotidien') as 'j0' | 'j1' | 'j3' | 'quotidien' }))
  if (dry) return json(200, { dry: true, mode, verifies: taches.map((t) => ({ id: t.d.id, jours: t.jours, kind: t.kind })) })

  let parkings: (ParkingLite & { id: string })[] | null = null
  const chargerParkings = async () => {
    if (parkings) return parkings
    parkings = []
    for (let o = 0; o < 5000; o += 1000) { const l = await get<ParkingLite & { id: string }>(`parkings?select=id,nom,commune,type,lat,lon,hauteur_cm,places,statut&statut=neq.ko&order=nom&limit=1000&offset=${o}`); parkings.push(...l); if (l.length < 1000) break }
    return parkings
  }
  const cache = new Map<string, { t: number; json: unknown }>()
  const sms = smsConfig(env), bkey = env('BREVO_API_KEY'), sender = env('BREVO_SENDER_EMAIL'), base = env('PORTAL_BASE_URL')
  const mailEquipe = env('EQUIPE_ALERT_EMAIL') || env('LEAD_NOTIFY_EMAIL') || sender, telEquipe = normalizePhone(env('EQUIPE_ALERT_PHONE'))
  const alerter = async (d: Dossier, message: string) => {
    let n = 0
    if (bkey && sender && mailEquipe) {
      const lien = `${base.replace(/\/+$/, '')}/crm/dossiers/${d.id}`
      const r = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': bkey, 'Content-Type': 'application/json', accept: 'application/json' }, body: JSON.stringify({
        sender: { name: env('BREVO_SENDER_NAME') || 'Eco Habitat', email: sender }, to: [{ email: mailEquipe }], subject: `Météo du rendez-vous : ${d.numero ?? d.plaque ?? ''}`,
        htmlContent: `<p>${esc(message)}</p>${base ? `<p><a href="${esc(lien)}">Ouvrir le dossier</a></p>` : ''}`, textContent: `${message}${base ? `\n${lien}` : ''}`, tags: ['meteo-alerte'] }) }).catch(() => null)
      if (r?.ok) n++; else console.log(JSON.stringify({ erreur: 'brevo-meteo-alerte', dossier: d.id }))
    }
    if (sms && telEquipe && await sendAllMySms(sms, telEquipe, message.slice(0, 300))) n++
    return n
  }

  let verifies = 0, alertes = 0, echecs = 0, sms_prepares = 0
  for (const { d, jours, kind } of taches) {
    try {
      const [debut, fin] = creneauHeures(d.creneau, d.heure_intervention, d.heure_fin_intervention)
      const m = await lireMeteo(d.rdv_lat, d.rdv_lon, d.date_intervention, debut, fin, seuils, now.date, cache)
      const sens = alerteChangement(d.meteo_verdict, m.verdict)
      let message: string | null = null
      if (sens) {
        const h = d.prix_partner_id ? Number((await get<{ hauteur_m: number }>(`partenaires_tarif?contact_id=eq.${d.prix_partner_id}&select=hauteur_m`))[0]?.hauteur_m ?? 0) || null : null
        const proches = sens === 'pluie' ? plusProches(d.rdv_lat, d.rdv_lon, parkingsUtilisables(await chargerParkings(), { hauteurM: h }), 3) : []
        message = messageAlerte({ numero: d.numero, plaque: d.plaque, date: d.date_intervention, sens, probaMax: m.probaMax, pluieMm: m.pluieMm, parkings: proches.map((p) => `${p.nom} (${p.commune ?? ''}, ${p.km} km)`), parkingActuel: d.rdv_parking_nom })
      }
      await write('meteo_checks', 'POST', { dossier_id: d.id, kind, proba_max: m.probaMax, pluie_mm: m.pluieMm, temp_min: m.tempMin, verdict: m.verdict, precedent: d.meteo_verdict, alerte: !!sens,
        details: { heures: m.heures, debut, fin, numero: d.numero, ...(message ? { message } : {}) } })
      const patch: Record<string, unknown> = { meteo_verdict: m.verdict, meteo_checked_at: new Date().toISOString() }
      // La veille à 18 h : texte du SMS du lieu, prêt à être relu (jamais envoyé automatiquement)
      if (mode === 'soir' && jours === 1 && !d.sms_lieu_envoye_at) {
        const lieu = d.rdv_parking_nom ?? d.rdv_adresse ?? d.client_adresse
        if (lieu) { patch.sms_lieu_texte = smsLieu({ prenom: d.client_prenom, date: d.date_intervention, debut: d.heure_intervention, fin: d.heure_fin_intervention, lieu, parking: !!d.rdv_parking_nom }); patch.sms_lieu_prepare_at = new Date().toISOString(); sms_prepares++ }
      }
      await write(`dossiers?id=eq.${d.id}`, 'PATCH', patch)
      verifies++
      if (message) { await alerter(d, message); alertes++ }
    } catch (e) { echecs++; console.log(JSON.stringify({ erreur: 'meteo-recheck-dossier', dossier: d.id, detail: (e as Error).message.slice(0, 120) })) }
  }
  console.log(JSON.stringify({ meteo_recheck: mode, verifies, alertes, echecs, sms_prepares }))
  return json(200, { mode, verifies, alertes, echecs, sms_prepares })
})
