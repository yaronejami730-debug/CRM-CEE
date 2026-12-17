// Web app du technicien (/tech/<jeton>), 25/11/2026, SQL 92. Un lien + un code à 4 chiffres par technicien (le technicien et sa
// secrétaire ouvrent le même). Sans compte : la fonction vérifie le lien, le code, puis la session signée (30 jours).
//  • App : info, login, liste, fiche, creneaux (1 à 3), photo (voir), config, abonner (notifications),
//          POST binaire ?upload=<avant|pendant|apres>&id=<dossier> (en-têtes x-tech-jeton, x-tech-session).
//  • CRM (personnel connecté, jeton vérifié ici) : crm_lien (créer le lien la 1re fois, sinon renvoyer LE MÊME lien et le code, 28/11/2026), crm_envoyer (envoyer le client au
//    technicien), crm_retirer, crm_valider (le créneau choisi avec le client), crm_redemander (aucune date ne convient : le technicien en propose d'autres), crm_photo (voir une photo du technicien).
// Le technicien est prévenu par notification sur son téléphone ; s'il n'a pas activé les notifications, par SMS.
// Secrets : TECH_SECRET, PORTAL_BASE_URL, PORTAL_RATE_SALT, DOC_ENCRYPTION_KEYS, VAPID_KEYS, VAPID_PUBLIC_KEY, BREVO_*, ALLMYSMS_*.
// Aucune donnée personnelle dans les journaux.
import * as webpush from 'jsr:@negrel/webpush@0.5.0'
import { zoneDossier } from '../_shared/photos-vitrage.ts'
import { ipKey } from '../client-portal/lib.ts'
import { normalizePhone, portalLink } from '../send-client-link/lib.ts'
import { mailAdresse, mailAdresseOk, relanceAdresseDue, smsAdresse, smsAdresseOk } from '../_shared/adresse-client.ts'
import { sendAllMySms, smsConfig } from '../_shared/sms.ts'
import { decryptBytes, encryptBytes, looksLikeJpeg, parseKeyRing } from '../_shared/crypto.ts'
import { generateToken, sha256Hex } from '../_shared/token.ts'
import { emailLayout, esc } from '../_shared/email-layout.ts'
import { lireCorps } from '../_shared/depot-piece.ts'
import { mailAutresDatesTech, mailConfirmeeTech, mailConversationTech, mailLienCalibreur, mailLienTech, mailMessageTech, mailNouvelleCalibreur, mailMeteoTech, mailNouvelleTech, mailPhotosTech, mailPiecesTech, mailRdvQuestion, mailVeilleTech, mailRapportCalibreur, mailSuspendueTech, mailFacturationTech, mailFacturePayeeTech, type Intervention, type Mail } from '../_shared/mails-equipe.ts'
import { parisVersDate } from '../_shared/rappel-temps.ts'
import { destinataires, ouvertureConversation, voitCalibreur, voitTechnicien } from '../_shared/messages-programmes.ts'
import { AVIS_GOOGLE, cadeauDe, mailCadeau, mailMerci, smsCadeau, smsMerci, type CadeauChoix } from '../_shared/cadeau-client.ts'
import { declencheur, mailAnnonce, mailConfirmationRdv, smsAnnonce, smsConfirmation } from '../_shared/annonce-rdv.ts'
import { lireMeteo, SEUILS_DEFAUT } from '../_shared/meteo.ts'
import { champsRdvConfirme, classer, debutCalibrage, paris, debutPosePourCalib, etatCreneau, TAMPON_CALIB_DEFAUT, heureSouhait, libelle, pourCalibreur, pourTechnicien, questions, RAZ_CALIB, RAZ_TECH, relancesDues, type Creneau } from '../_shared/moteur-rdv.ts'
import { conseiller, dureeTexte, heureLiberation, heureParis, immobilisation, messageClient, meteoDuCreneau, meteoPoseUrl, reglagesDe, type Colle, type Conseil, type MeteoPose, type Reglages } from '../_shared/conseil-colle.ts'
import { APPEL_AUTO_JOURS, delaiPhrase, referenceFacture, referenceVirement, texteAppel } from '../_shared/factures-tech.ts'
import { bytesToBase64, parseResponse } from '../client-portal/extract.ts'
import { MIMES, normaliser, requeteLecture, type Mime } from '../_shared/lecture-documents.ts'
import { nomVitrage } from './lib.ts'
import { GUIDE_PAGES } from './guide-pages.ts'
import { TOKEN_RE, blocageTech, lireNoteDefauts, MAX_DEFAUTS, PHASE_DEFAUTS, poseFaite, creerSession, estRaisonSuspension, RAISONS_SUSPENSION, estHorodatee, estPhase, horodatageValide, jetonHorodatage, lireDemandees, NOM_PHASE, parseRequete, PHASES, phasesFaites, phasesRequises, refLisible, signe, quandFr, sessionValide, smsCalibreur, smsTechnicien, STATUT_PHASE, texteConfirmee, texteNouvelle, texteRedemande, UUID, type Phase, type Resume } from './lib.ts'

const env = (k: string) => Deno.env.get(k) ?? ''
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-tech-jeton, x-tech-session', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Max-Age': '86400' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u))
const unb64 = (x: string) => Uint8Array.from(atob(x), (c) => c.charCodeAt(0))
const hex = (u: ArrayBuffer) => [...new Uint8Array(u)].map((b) => b.toString(16).padStart(2, '0')).join('')
const TYPES_TECH = ['Technicien', 'Partenaire technicien']
/** Toute l'équipe terrain a un lien : techniciens (/tech/…) et calibreurs (/calibreur/…, SQL 95) */
const TYPES_LIEN = [...TYPES_TECH, 'Calibreur']
const cheminDe = (type: string) => (type === 'Calibreur' ? 'calibreur' : 'tech')
/** 01/12/2026 (SQL 133) : champs remis à zéro quand la pose reprend (nouvelle date, reprise, pose terminée) */
const SANS_SUSPENSION = { pose_suspendue_at: null, pose_suspendue_raison: null, pose_suspendue_note: null, pose_suspendue_rdv: null, pose_suspendue_date: null, pose_suspendue_heure: null, pose_suspendue_alerte: null }
const CHAMPS = 'id,numero,rg_dossier,statut,etape_bureau,tech_done_at,tech_facturation_at,pose_suspendue_at,pose_suspendue_raison,pose_suspendue_note,pose_suspendue_rdv,calibrage_requis,photos_client,tech_photos_demandees,client_prenom,client_nom,client_telephone,client_email,client_adresse,rdv_adresse,rdv_commune,lieu_sinistre,marque,modele,plaque,vin,vitrage,elements_endommages,date_intervention,heure_intervention,tech_envoye_at,tech_demande,tech_messagerie_at,equipements,rdv_lat,rdv_lon,heure_fin_intervention,grand_vitrage,colle_conseil,colle_utilisee_id,colle_utilisee_nom,colle_pourquoi,fin_pose_at,liberation_at,commande_type,commande_at,pieces_recues_at,calibrage_reponse,rdv_moteur_at'
const apres = (p: Promise<unknown>) => { const q = p.catch(() => console.log(JSON.stringify({ erreur: 'tech-apres' }))); (globalThis as unknown as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(q) }

function lireCles(brut: string): webpush.ExportedVapidKeys {
  let v: unknown
  try { v = JSON.parse(brut) } catch { v = JSON.parse(atob(brut.trim())) }
  if (typeof v === 'string') v = JSON.parse(v)
  return v as webpush.ExportedVapidKeys
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée.' })
  const url = env('SUPABASE_URL'), svc = env('SUPABASE_SERVICE_ROLE_KEY'), anon = env('SUPABASE_ANON_KEY'), secret = env('TECH_SECRET'), salt = env('PORTAL_RATE_SALT')
  const base = env('PORTAL_BASE_URL').replace(/\/+$/, '')
  if (!url || !svc || !secret || !salt || !base) return json(503, { error: 'Service non configuré.' })
  const H = { apikey: svc, Authorization: `Bearer ${svc}`, 'Content-Type': 'application/json' }
  const ring = parseKeyRing(env('DOC_ENCRYPTION_KEYS'), env('DOC_ENCRYPTION_KEY'))
  const get = async <T,>(chemin: string): Promise<T[]> => { const r = await fetch(`${url}/rest/v1/${chemin}`, { headers: H }); return r.ok ? ((await r.json()) as T[]) : [] }
  const rpc = async <T,>(fn: string, args: Record<string, unknown>): Promise<T> => {
    const r = await fetch(`${url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: H, body: JSON.stringify(args) })
    if (!r.ok) throw Object.assign(new Error(`rpc ${fn} ${r.status}`), { detail: await r.text().catch(() => '') })
    const t = await r.text(); return (t ? JSON.parse(t) : null) as T
  }
  const hit = (bucket: string, limit: number, window: number) => rpc<boolean>('portal_hit', { p_bucket: bucket, p_limit: limit, p_window_s: window })
  const evenement = (dossier: string, quoi: string, avant: string | null, apresTxt: string | null) =>
    rpc('dossier_evenement', { p_dossier: dossier, p_quoi: quoi, p_avant: avant, p_apres: apresTxt, p_immediat: true }).catch(() => undefined)

  interface Contact { id: string; prenom: string | null; nom: string | null; entreprise: string | null; telephone: string | null; email: string | null; type: string }
  const nomContact = (c: Contact | undefined) => c ? (c.entreprise || [c.prenom, c.nom].filter(Boolean).join(' ') || 'Technicien') : 'Technicien'
  // photos du constat déjà envoyées par le client (portail) : gros plan, intérieur, plan large
  const slotsClient = async (dossier: string) => (await get<{ step_key: string }>(`photos?dossier_id=eq.${dossier}&origine=eq.client&step_key=in.(cl_bris_1,cl_bris_2,cl_bris_3)&select=step_key`)).map((x) => x.step_key)
  const contactDe = async (id: string) => (await get<Contact>(`contacts?id=eq.${id}&select=id,prenom,nom,entreprise,telephone,email,type&limit=1`))[0]

  /** Le lien du technicien (en clair), relu chiffré ; null s'il n'en a pas */
  async function lienDe(contact: string): Promise<string | null> {
    const [a, c] = await Promise.all([get<{ token_chiffre: string | null }>(`tech_acces?contact_id=eq.${contact}&select=token_chiffre`), contactDe(contact)])
    if (!a[0]?.token_chiffre || !ring) return null
    try { return `${base}/${cheminDe(c?.type ?? '')}/${new TextDecoder().decode(await decryptBytes(ring, unb64(a[0].token_chiffre), `tech:${contact}`))}/` } catch { return null }
  }
  /** E-mail Brevo à un membre de l'équipe terrain (réponse possible vers le bureau) */
  async function envoyerMail(c: Contact | undefined, mail: Mail, tag: string): Promise<boolean> {
    const bkey = env('BREVO_API_KEY'), sender = env('BREVO_SENDER_EMAIL'), bureau = (env('RELANCE_NOTIFY_EMAIL') || env('LEAD_NOTIFY_EMAIL')).trim()
    if (!bkey || !sender || !c?.email) return false
    return await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': bkey, 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: { name: env('BREVO_SENDER_NAME') || 'Eco Habitat', email: sender }, to: [{ email: c.email, name: nomContact(c) }], ...(bureau ? { replyTo: { email: bureau } } : {}),
        subject: mail.subject, htmlContent: mail.html, textContent: mail.text, tags: [tag] }) }).then((m) => m.ok).catch(() => false)
  }
  /** Ce que voit le technicien ou le calibreur d'une intervention (mails) */
  async function interventionDe(dossier: string): Promise<Intervention> {
    const d = (await get<Record<string, string | null>>(`dossiers?id=eq.${dossier}&select=numero,client_prenom,client_nom,rdv_commune,lieu_sinistre,rdv_adresse,client_adresse,marque,modele,plaque,vitrage,elements_endommages,date_intervention,heure_intervention`))[0] ?? {}
    const el = (d as unknown as { elements_endommages?: string[] | null }).elements_endommages ?? []
    const t = d.date_intervention ? parisVersDate(d.date_intervention.slice(0, 10), (d.heure_intervention ?? '09:00').slice(0, 5)) : null
    return { numero: d.numero, client: [d.client_prenom, d.client_nom].filter(Boolean).join(' ') || null, ville: d.rdv_commune || d.lieu_sinistre, adresse: d.rdv_adresse || d.client_adresse,
      vehicule: [d.marque, d.modele].filter(Boolean).join(' ') || null, plaque: d.plaque, vitrage: el.join(', ') || nomVitrage(d.vitrage) || null, quand: t ? quandFr(t) : null, zone: zoneDossier({ vitrage: d.vitrage, elements_endommages: el }) }
  }

  // ===== Conseil météo (SQL 146) : météo du lieu et du créneau → colle et précautions. Un conseil, jamais un blocage. =====
  const COLLES = 'id,nom,marque,type,temp_min,temp_max,liberation_min,application,prise_acceleree,vitrage_lourd,standard,remarque,actif'
  async function geocoder(adr: string | null | undefined): Promise<[number, number] | null> {
    if (!adr) return null
    const g = await fetch(`https://data.geopf.fr/geocodage/search?limit=1&q=${encodeURIComponent(adr)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null) as { features?: { geometry?: { coordinates?: [number, number] } }[] } | null
    const co = g?.features?.[0]?.geometry?.coordinates
    return co ? [co[1], co[0]] : null
  }
  async function conseilDe(d: Record<string, unknown>, cache?: { colles: Colle[]; reglages: Reglages }): Promise<{ meteo: MeteoPose | null; conseil: Conseil; colles: Colle[]; reglages: Reglages }> {
    const [colles, reglages] = cache ? [cache.colles, cache.reglages] : await Promise.all([
      get<Colle>(`colles?actif=eq.true&select=${COLLES}&order=ordre,nom`),
      get<{ reglages: unknown }>('conseil_meteo_reglages?id=eq.1&select=reglages').then((r) => reglagesDe(r[0]?.reglages)),
    ])
    let meteo: MeteoPose | null = null
    const date = typeof d.date_intervention === 'string' ? d.date_intervention.slice(0, 10) : ''
    const auj = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
    const jours = date ? Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${auj}T12:00:00Z`)) / 86400_000) : -1
    if (date && jours >= 0 && jours <= 15) {
      let co: [number, number] | null = typeof d.rdv_lat === 'number' && typeof d.rdv_lon === 'number' ? [d.rdv_lat, d.rdv_lon] : null
      if (!co) co = await geocoder((d.rdv_adresse || d.rdv_commune || d.lieu_sinistre) as string | null)
      if (co) {
        const h = typeof d.heure_intervention === 'string' ? Number(d.heure_intervention.slice(0, 2)) : 9
        const f = typeof d.heure_fin_intervention === 'string' ? Number(d.heure_fin_intervention.slice(0, 2)) : h + 3
        const r = await fetch(meteoPoseUrl(co[0], co[1], date)).catch(() => null)
        meteo = r?.ok ? meteoDuCreneau(await r.json().catch(() => null), h, Math.max(f, h + 1)) : null
      }
    }
    return { meteo, conseil: conseiller({ meteo, colles, reglages, grandVitrage: d.grand_vitrage === true }), colles, reglages }
  }
  const traceConseil = (meteo: MeteoPose | null, c: Conseil) => ({ le: new Date().toISOString(), meteo, niveau: c.niveau, pluie: c.pluie,
    conseillee: c.conseillee ? { id: c.conseillee.id, nom: c.conseillee.nom } : null, plutot_que: c.plutotQue?.nom ?? null, immobilisation_min: c.immobilisationMin, phrase: c.phrase })

  // ===== Moteur de rendez-vous (SQL 148) : la cliente, le technicien et le calibreur sur le même créneau, pose puis calibrage collés.
  // Rien n'est officiel avant « Confirmer » dans le CRM. Technicien et calibreur ne se voient jamais : chacun reçoit seulement ses questions.
  // 15/12/2026 (SQL 157) : tampon_calib_min (pose → calibrage) et calib_whatsapp (le calibreur est consulté par WhatsApp, plus par l'app).
  // « select=* » : la fonction marche aussi avant le SQL 157 (valeurs par défaut).
  type Reg = { duree_pose_min: number; tech_defaut: string | null; calib_defaut: string | null; defaut_jusqua: string | null; relance_h: number; alerte_h: number; tampon_calib_min: number; calib_whatsapp: boolean }
  const reglagesRdv = async (): Promise<Reg> => {
    const r = (await get<Partial<Reg>>('rdv_moteur_reglages?id=eq.1&select=*'))[0]
    return { duree_pose_min: 90, tech_defaut: null, calib_defaut: null, defaut_jusqua: null, relance_h: 3, alerte_h: 48, ...(r ?? {}), tampon_calib_min: r?.tampon_calib_min ?? TAMPON_CALIB_DEFAUT, calib_whatsapp: r?.calib_whatsapp ?? true }
  }
  type RC = Creneau & { dossier_id: string; relance_at?: string | null; accord_notifie_at?: string | null }
  const RC_CHAMPS = 'id,dossier_id,debut_pose,duree_pose_min,debut_calib,calibrage,source,client_ok,tech_ok,calib_ok,calib_rep_at,calib_rep_par,tech_rep_at,tech_demande_at,calib_demande_at,relance_at,accord_notifie_at,annule_at,confirme_at'
  const creneauxDe = (dossier: string) => get<RC>(`rdv_creneaux?dossier_id=eq.${dossier}&annule_at=is.null&confirme_at=is.null&select=${RC_CHAMPS}&order=debut_pose`)
  async function ajouterCreneau(dossier: string, debut: Date, duree: number, calibrage: boolean, source: Creneau['source'], oks: { client_ok?: boolean | null; tech_ok?: boolean | null; calib_ok?: boolean | null }, tampon = 0) {
    const now = new Date().toISOString()
    const ligne = { dossier_id: dossier, debut_pose: debut.toISOString(), duree_pose_min: duree, debut_calib: calibrage ? debutCalibrage(debut, duree, tampon).toISOString() : null, calibrage, source,
      client_ok: oks.client_ok ?? null, tech_ok: oks.tech_ok ?? null, calib_ok: oks.calib_ok ?? null,
      client_rep_at: oks.client_ok != null ? now : null, tech_rep_at: oks.tech_ok != null ? now : null, calib_rep_at: oks.calib_ok != null ? now : null }
    const r = await fetch(`${url}/rest/v1/rdv_creneaux`, { method: 'POST', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify(ligne) })
    if (!r.ok) throw new Error('creneau')
  }
  const missionDe = async (dossier: string) => (await get<{ id: string; contact_id: string; prevu_at: string | null }>(`cal_missions?dossier_id=eq.${dossier}&annule_at=is.null&select=id,contact_id,prevu_at`))[0]
  const hParis = (iso: string) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(':', ' h ')
  // 10/12/2026 : date fixée hors du moteur (« Fixer la date », créneau du technicien validé) → les créneaux du moteur encore ouverts
  // sont annulés (plus de relance ni de « Confirmer » qui écraserait la date) ; l'ancienne heure de fin est effacée par l'appelant
  // (sinon le haut du dossier affichait « 10 h 00 → 11 h 30 » d'un ancien rendez-vous).
  async function annulerMoteurOuvert(dossier: string): Promise<void> {
    await fetch(`${url}/rest/v1/rdv_creneaux?dossier_id=eq.${dossier}&annule_at=is.null&confirme_at=is.null`, { method: 'PATCH', headers: H, body: JSON.stringify({ annule_at: new Date().toISOString() }) }).catch(() => undefined)
  }
  /** 10/12/2026 (audit) : changement ou retrait du technicien / calibreur → ses réponses sur les créneaux encore ouverts sont effacées
   *  (aucune ne dit QUI a répondu : sans ça, le « Oui » de l'ancien comptait pour le nouveau). Le moteur repose ensuite les questions. */
  async function razMoteur(dossier: string, champs: Record<string, null>): Promise<void> {
    await fetch(`${url}/rest/v1/rdv_creneaux?dossier_id=eq.${dossier}&annule_at=is.null&confirme_at=is.null`, { method: 'PATCH', headers: H, body: JSON.stringify(champs) }).catch(() => undefined)
  }
  /** 10/12/2026 (audit) : le technicien du dossier change (ou est retiré) : ses réponses du moteur ne comptent plus, et les messages
   *  programmés « pour le technicien » pas encore partis sont annulés (écrits pour l'ancien, ils seraient partis chez le nouveau). */
  async function oublierTechnicien(dossier: string): Promise<void> {
    await razMoteur(dossier, { ...RAZ_TECH })
    const r = await fetch(`${url}/rest/v1/dossier_messages?dossier_id=eq.${dossier}&pour=eq.technicien&envoyer_at=not.is.null&envoye_at=is.null&annule_at=is.null`, { method: 'PATCH', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify({ annule_at: new Date().toISOString(), annule_par: 'Changement de technicien' }) }).catch(() => null)
    const n = r?.ok ? ((await r.json()) as unknown[]).length : 0
    if (n) await evenement(dossier, 'technicien', null, `${n} message${n > 1 ? 's' : ''} programmé${n > 1 ? 's' : ''} pour l’ancien technicien annulé${n > 1 ? 's' : ''} (changement de technicien)`)
  }
  /** Pose les questions qui manquent (une fois chacune) et prévient le bureau quand un créneau a l'accord de tous.
   *  Relance (10/12/2026, audit) : seuls les créneaux DUS (question sans réponse posée avant `limite`, pas encore relancée) sont redemandés,
   *  et TOUS reçoivent relance_at, même si la question n'a pas pu repartir (plus de technicien / calibreur, créneau refusé) : avant, la tâche
   *  de chaque minute reprenait le dossier sans fin et renvoyait « Rappel » en boucle. `forcer` : bouton « Relancer » du bureau. */
  async function avancerMoteur(dossier: string, relance = false, opts: { limite?: Date; forcer?: boolean } = {}): Promise<void> {
    const cs = await creneauxDe(dossier)
    const rel = relance ? relancesDues(cs, opts.limite ?? new Date(), opts.forcer) : null
    const qs = questions(rel ? rel.creneaux : cs)
    const d = (await get<{ tech_contact_id: string | null; client_prenom: string | null; client_nom: string | null; rdv_commune: string | null; lieu_sinistre: string | null; vitrage: string | null }>(`dossiers?id=eq.${dossier}&select=tech_contact_id,client_prenom,client_nom,rdv_commune,lieu_sinistre,vitrage`))[0]
    const now = new Date().toISOString(), qui = resumeDe(d ?? { client_prenom: null, client_nom: null, rdv_commune: null, vitrage: null }).client ?? 'un client'
    const qc = qs.filter((q) => q.partie === 'calib').map((q) => cs.find((c) => c.id === q.creneau)!), qt = qs.filter((q) => q.partie === 'tech').map((q) => cs.find((c) => c.id === q.creneau)!)
    // 15/12/2026 : calibreur consulté par WhatsApp (texte préparé par la saisie / le CRM, réponse saisie à la main) : ni notification ni e-mail
    const parWhatsapp = qc.length ? (await reglagesRdv()).calib_whatsapp : false
    const m = qc.length && !parWhatsapp ? await missionDe(dossier) : undefined
    if (qc.length && m) {
      // SQL 149 : boutons « Oui, disponible / Non » dans l'e-mail (sans l'app) : un jeton à usage unique par créneau, gardé haché
      const boutons: { libelle: string; url: string }[] = []
      for (const c of qc) {
        const jeton = generateToken()
        await fetch(`${url}/rest/v1/rdv_creneaux?id=eq.${c.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ calib_demande_at: now, calib_jeton: await sha256Hex(jeton), ...(relance ? { relance_at: now } : {}) }) })
        boutons.push({ libelle: `Calibrage ${hParis(c.debut_calib!)}`, url: `${base}/disponibilite-calibrage?c=${c.id}&t=${jeton}` })
      }
      const lignes = boutons.map((x) => x.libelle)
      await prevenirTech(m.contact_id, dossier, { titre: relance ? '📐 Rappel : calibrage, êtes-vous disponible ?' : '📐 Calibrage : êtes-vous disponible ?', corps: `${qui} : ${lignes.join(' · ')}. Répondez Oui ou Non (app ou e-mail).` }, () => '',
        (lien, i, prenom) => mailRdvQuestion({ baseUrl: base, prenom, lien, i, titre: 'Calibrage : êtes-vous disponible ?', phrase: 'Voici les créneaux de calibrage possibles pour ce véhicule. Touchez « Répondre » sous chaque créneau (pas besoin de l’app) :', lignes, boutons })).catch(() => undefined)
    }
    if (qt.length && d?.tech_contact_id) {
      await fetch(`${url}/rest/v1/rdv_creneaux?id=in.(${qt.map((c) => c.id).join(',')})`, { method: 'PATCH', headers: H, body: JSON.stringify({ tech_demande_at: now, ...(relance ? { relance_at: now } : {}) }) })
      const lignes = qt.map((c) => `★ Recommandé : pose ${hParis(c.debut_pose)}`)
      await prevenirTech(d.tech_contact_id, dossier, { titre: relance ? '📅 Rappel : rendez-vous à confirmer' : '📅 Rendez-vous proposé', corps: `${qui} : ${lignes.join(' · ')}. Répondez Oui ou Non dans l’app.` }, () => '',
        (lien, i, prenom) => mailRdvQuestion({ baseUrl: base, prenom, lien, i, titre: 'Rendez-vous proposé', phrase: 'Voici les créneaux de pose recommandés pour ce client :', lignes })).catch(() => undefined)
    }
    // une seule relance par créneau, qu'elle ait pu partir ou non
    if (rel?.dus.length) await fetch(`${url}/rest/v1/rdv_creneaux?id=in.(${rel.dus.join(',')})`, { method: 'PATCH', headers: H, body: JSON.stringify({ relance_at: now }) }).catch(() => undefined)
    for (const c of cs) if (etatCreneau(c).accord && !c.accord_notifie_at) {
      await fetch(`${url}/rest/v1/rdv_creneaux?id=eq.${c.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ accord_notifie_at: now }) })
      await evenement(dossier, 'rdv', null, `✅ Tout le monde est d’accord : ${libelle(c)}. À confirmer dans le CRM (rien n’est officiel avant).`)
    }
  }

  /** Le lien de la personne (créé une seule fois, puis toujours le même) + le code, par e-mail ET SMS : règle du 26/11/2026,
   *  « le tout premier lien + code part par SMS + e-mail » (l'audit du 10/12 l'avait limité au bouton du bureau : remis).
   *  Seule la tâche planifiée l'appelle sans SMS. */
  const codeTech = (): string => { const c = env('TECH_CODE'); if (!/^\d{4}$/.test(c)) throw new Error('Secret TECH_CODE manquant (4 chiffres).'); return c }
  async function nouveauLien(c: Contact, avecSms = true): Promise<{ lien: string; code: string; sms: boolean; email: boolean }> {
    // code d'accès commun à tous les techniciens : secret TECH_CODE (4 chiffres, obligatoire) ; c'est le lien qui reste secret
    const code = codeTech()
    // 28/11/2026 (demande du propriétaire) : UN SEUL lien par personne, pour toujours. S'il existe, on le renvoie tel quel (jamais régénéré).
    let lien = await lienDe(c.id)
    if (!lien) {
      const token = generateToken()
      const ligne = { contact_id: c.id, token_hash: await sha256Hex(token), code_hash: await sha256Hex(`${c.id}:${code}`), cree_at: new Date().toISOString(),
        token_chiffre: ring ? b64(await encryptBytes(ring, new TextEncoder().encode(token), `tech:${c.id}`)) : null, envoye_at: null, ouvert_at: null }
      const r = await fetch(`${url}/rest/v1/tech_acces?on_conflict=contact_id`, { method: 'POST', headers: { ...H, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(ligne) })
      if (!r.ok) throw new Error('tech_acces')
      lien = `${base}/${cheminDe(c.type)}/${token}/`
    }
    const cal = c.type === 'Calibreur'
    const cfg = smsConfig(env), tel = normalizePhone(c.telephone)
    const [sms, email] = await Promise.all([
      avecSms && cfg && tel ? sendAllMySms(cfg, tel, cal ? smsCalibreur('lien', { lien, code }) : smsTechnicien('lien', { lien, code })).catch(() => false) : false,
      envoyerMail(c, (cal ? mailLienCalibreur : mailLienTech)({ baseUrl: base, prenom: c.prenom, lien, code }), cal ? 'app-calibreur' : 'app-technicien'),
    ])
    if (sms || email) await fetch(`${url}/rest/v1/tech_acces?contact_id=eq.${c.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ envoye_at: new Date().toISOString() }) })
    return { lien, code, sms, email }
  }

  /** Notification sur les téléphones du technicien ; SMS si aucun téléphone n'a reçu la notification */
  // 15/12/2026 (propriétaire) : la facture du technicien est lue par l'IA (n° de facture, total) pour la référence du virement.
  // Lue à l'envoi depuis l'app, et à la demande du CRM. Jamais bloquant : sans clé OpenAI ou document illisible, rien ne change.
  async function lireFactureTech(fid: string): Promise<{ ok: boolean; message?: string; lecture?: Record<string, unknown> }> {
    const key = Deno.env.get('OPENAI_API_KEY') ?? ''
    if (!key) return { ok: false, message: 'Lecture automatique non configurée (clé OpenAI absente).' }
    const f = (await get<{ id: string; pdf_path: string | null; numero: string | null }>(`tech_factures?id=eq.${fid}&select=id,pdf_path,numero`))[0]
    if (!f?.pdf_path) return { ok: false, message: 'Facture sans fichier.' }
    const r = await fetch(`${url}/storage/v1/object/factures-tech/${f.pdf_path}`, { headers: H }).catch(() => null)
    if (!r?.ok) return { ok: false, message: 'Fichier indisponible.' }
    const bytes = new Uint8Array(await r.arrayBuffer())
    if (!bytes.length || bytes.length > 10 * 1024 * 1024) return { ok: false, message: 'Fichier vide ou trop lourd (10 Mo maximum).' }
    const ext = f.pdf_path.split('.').pop()?.toLowerCase()
    const mime = (ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : 'image/jpeg') as Mime
    if (!(MIMES as readonly string[]).includes(mime)) return { ok: false, message: 'Format non lisible.' }
    const model = Deno.env.get('OPENAI_MODEL') || 'gpt-6.1-terra'
    const o = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(requeteLecture(model, 'fournisseur', mime, bytesToBase64(bytes), { plaque: null, marque: null, modele: null, annee: null })) }).catch(() => null)
    if (!o?.ok) { console.log(JSON.stringify({ erreur: 'facture-tech-ia', status: o?.status ?? 0 })); return { ok: false, message: 'Lecture impossible pour le moment. Réessayez.' } }
    const brut = parseResponse(await o.json())
    if (!brut) return { ok: false, message: 'Facture illisible : contrôlez-la à la main.' }
    const l = normaliser('fournisseur', brut, null, model, new Date())
    const lecture = { numero: l.numero, fournisseur: l.fournisseur, date: l.date, totalHT: l.totalHT, totalTVA: l.totalTVA, totalTTC: l.totalTTC, remarques: l.remarques.slice(0, 5), lu_le: l.lu_le, modele: model }
    const patch: Record<string, unknown> = { lecture_ia: lecture, lecture_ia_le: new Date().toISOString() }
    if (!f.numero && l.numero) patch.numero = l.numero.slice(0, 60)
    await fetch(`${url}/rest/v1/tech_factures?id=eq.${fid}`, { method: 'PATCH', headers: H, body: JSON.stringify(patch) }).catch(() => undefined)
    return { ok: true, lecture }
  }

  async function prevenirTech(contact: string, dossier: string, t: { titre: string; corps: string }, sms: (lien: string) => string, mail?: (lien: string, i: Intervention, prenom: string | null) => Mail): Promise<{ push: number; sms: boolean; email?: boolean }> {
    const lien = await lienDe(contact)
    // e-mail TOUJOURS envoyé en plus de la notification (demande du 25/11/2026)
    const courriel = mail && lien ? Promise.all([contactDe(contact), interventionDe(dossier)]).then(([c, i]) => envoyerMail(c, mail(`${lien}?id=${dossier}`, i, c?.prenom ?? null), 'equipe-terrain')).catch(() => false) : Promise.resolve(false)
    const abos = await get<{ endpoint: string; p256dh: string; auth: string }>(`tech_push?contact_id=eq.${contact}&select=endpoint,p256dh,auth&limit=20`)
    let push = 0
    const cles = env('VAPID_KEYS')
    if (cles && abos.length && lien) {
      try {
        const serveur = await webpush.ApplicationServer.new({ contactInformation: `mailto:${env('BREVO_SENDER_EMAIL') || 'contact@express-parebrise.fr'}`, vapidKeys: await webpush.importVapidKeys(lireCles(cles), { extractable: false }) })
        const contenu = JSON.stringify({ title: t.titre, body: t.corps, url: `${new URL(lien).pathname}?id=${dossier}`, tag: `tech-${dossier}` })
        await Promise.all(abos.map(async (x) => {
          try { await serveur.subscribe({ endpoint: x.endpoint, keys: { p256dh: x.p256dh, auth: x.auth } }).pushTextMessage(contenu, { ttl: 3 * 86400, urgency: webpush.Urgency.High }); push++ }
          catch (e) {
            const st = (e as { response?: Response }).response?.status
            if (st === 404 || st === 410) await fetch(`${url}/rest/v1/tech_push?endpoint=eq.${encodeURIComponent(x.endpoint)}`, { method: 'DELETE', headers: H }).catch(() => undefined)
            else console.log(JSON.stringify({ erreur: 'tech-push', status: st ?? 'reseau' }))
          }
        }))
      } catch { console.log(JSON.stringify({ erreur: 'tech-push-cles' })) }
    }
    // 26/11/2026 : plus de SMS pour les notifications du technicien / calibreur (notification + e-mail seulement)
    let envoye = false
    if (false as boolean && push === 0 && lien) {
      const c = await contactDe(contact), cfg = smsConfig(env), tel = normalizePhone(c?.telephone)
      if (cfg && tel) envoye = await sendAllMySms(cfg, tel, sms(`${lien}?id=${dossier}`)).catch(() => false)
    }
    return { push, sms: envoye, email: await courriel }
  }
  /** 01/12/2026 (SQL 134) : e-mail + SMS au client (cadeau confirmé, remerciement après la pose) */
  type ClientMsg = { client_prenom: string | null; client_nom: string | null; client_telephone: string | null; client_email: string | null }
  async function prevenirClient(id: string, d: ClientMsg, sms: string, mail: { subject: string; html: string; text: string }, tag: string): Promise<{ sms: boolean; email: boolean }> {
    const cfg = smsConfig(env), tel = normalizePhone(d.client_telephone)
    const [s, e] = await Promise.all([
      cfg && tel ? sendAllMySms(cfg, tel, sms).catch(() => false) : Promise.resolve(false),
      d.client_email ? envoyerMail({ id, prenom: d.client_prenom, nom: d.client_nom, entreprise: null, telephone: null, email: d.client_email, type: 'client' }, mail, tag) : Promise.resolve(false),
    ])
    return { sms: s, email: e }
  }
  const resumeDe = (d: { client_prenom: string | null; client_nom: string | null; rdv_commune: string | null; lieu_sinistre?: string | null; vitrage: string | null }): Resume =>
    ({ client: [d.client_prenom, d.client_nom].filter(Boolean).join(' ') || null, ville: d.rdv_commune || d.lieu_sinistre || null, vitrage: d.vitrage })

  /** 10/12/2026 (SQL 154) : APPEL À FACTURATION, une seule fois par pose. « Appel à facturation : [plaque / dossier] — montant attendu X € (+ colle) »,
   *  notification + e-mail au technicien (jamais de SMS), avec les mentions à porter sur la facture et le délai de paiement du contrat (art. 10).
   *  par = 'auto' (tâche planifiée : pose terminée et justifiée dans l'app) ou 'bureau' (bouton du CRM). Horodaté sur le dossier
   *  (tech_facturation_at : l'app du technicien affiche « 💶 À facturer ») et sur la ligne de la pose (tech_poses.appel_at). */
  async function appelFacturation(id: string, par: 'auto' | 'bureau'): Promise<{ ok: true; push: number; email: boolean } | { ok: false; status: number; error: string }> {
    type DF = { tech_contact_id: string | null; statut: string | null; tech_facturation_at: string | null; date_intervention: string | null; heure_intervention: string | null; client_prenom: string | null; client_nom: string | null; rdv_commune: string | null; lieu_sinistre: string | null; vitrage: string | null; plaque: string | null; numero: string | null }
    const d = (await get<DF>(`dossiers?id=eq.${id}&purged_at=is.null&select=tech_contact_id,statut,tech_facturation_at,date_intervention,heure_intervention,client_prenom,client_nom,rdv_commune,lieu_sinistre,vitrage,plaque,numero`))[0]
    if (!d) return { ok: false, status: 404, error: 'Dossier introuvable.' }
    if (!d.tech_contact_id) return { ok: false, status: 409, error: 'Aucun technicien sur ce dossier.' }
    if (d.statut === 'Annulé') return { ok: false, status: 409, error: 'Dossier annulé.' }
    await rpc('tech_pose_assurer', { p_dossier: id }).catch(() => undefined)
    const pose = (await get<{ montant_du: number | null; avec_expert: boolean | null; appel_at: string | null }>(`tech_poses?dossier_id=eq.${id}&select=montant_du,avec_expert,appel_at`))[0]
    const deja = d.tech_facturation_at || pose?.appel_at
    if (deja) return { ok: false, status: 409, error: `Appel à facturation déjà envoyé le ${new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(deja))} (une seule fois par pose).` }
    // on réserve l'envoi (deux passages en même temps n'envoient qu'un appel)
    const maintenant = new Date().toISOString()
    const r0 = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}&tech_facturation_at=is.null`, { method: 'PATCH', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify({ tech_facturation_at: maintenant }) })
    if (!r0.ok || !((await r0.json()) as unknown[]).length) return { ok: false, status: 409, error: 'Appel à facturation déjà envoyé (une seule fois par pose).' }
    const t = d.date_intervention ? parisVersDate(d.date_intervention.slice(0, 10), (d.heure_intervention ?? '09:00').slice(0, 5)) : null
    const montant = pose?.montant_du != null ? Number(pose.montant_du) : null
    const auj = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
    const delai = delaiPhrase(!!pose?.avec_expert, auj)
    const r = await prevenirTech(d.tech_contact_id, id, texteAppel({ plaque: d.plaque, numero: d.numero, montant, client: [d.client_nom?.toUpperCase(), d.client_prenom].filter(Boolean).join(' ') }), () => '',
      (lien, i, prenom) => mailFacturationTech({ baseUrl: base, prenom, lien, i, quand: t ? `fait le ${quandFr(t)}` : null, montant, delai }))
    const canaux = [r.push ? 'notification' : '', r.email ? 'e-mail' : ''].filter(Boolean).join(' + ')
    if (!canaux && par === 'bureau') {   // personne n'a été prévenu : le bureau peut réessayer (ou prévenir le technicien lui-même)
      await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ tech_facturation_at: null }) })
      return { ok: false, status: 502, error: 'Le technicien n’a ni e-mail ni téléphone avec notifications : prévenez-le vous-même.' }
    }
    await fetch(`${url}/rest/v1/tech_poses?dossier_id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ appel_at: maintenant, appel_par: par, appel_canaux: canaux || 'aucun', ...(par === 'auto' ? { payable_at: maintenant } : {}) }) })
    await fetch(`${url}/rest/v1/audit_log`, { method: 'POST', headers: H, body: JSON.stringify({ dossier_id: id, action: 'appel_facturation', details: { par, push: r.push, email: !!r.email, montant } }) }).catch(() => undefined)
    await evenement(id, 'technicien', null, canaux
      ? `appel à facturation envoyé${par === 'auto' ? ` automatiquement (${APPEL_AUTO_JOURS} jours après la pose)` : ''} : ${canaux}${montant != null ? `, montant attendu ${montant} € (+ colle)` : ''}`
      : 'appel à facturation : technicien injoignable (ni e-mail ni notifications), prévenez-le vous-même')
    return { ok: true, push: r.push, email: !!r.email }
  }

  /** 10/12/2026 (SQL 155) : un message de l'équipe est parti (tout de suite ou à l'heure programmée) → on prévient SON destinataire,
   *  technicien et/ou calibreur, par notification + e-mail (jamais de SMS, jamais le client). Au plus une alerte toutes les 2 min par dossier et par personne.
   *  Écrit au technicien alors que sa conversation est fermée : elle s'ouvre, pour qu'il voie le message dans son app. */
  type DMsg = { tech_contact_id: string | null; tech_messagerie_at: string | null; client_prenom: string | null; client_nom: string | null; rdv_commune: string | null; lieu_sinistre: string | null; vitrage: string | null }
  async function notifierMessage(id: string, pour: string | null | undefined, messageLe?: string): Promise<{ push: number; email: boolean }> {
    const qui = destinataires(pour)
    let push = 0, email = false
    if (!qui.technicien && !qui.calibreur) return { push, email }
    const d = (await get<DMsg>(`dossiers?id=eq.${id}&purged_at=is.null&select=tech_contact_id,tech_messagerie_at,client_prenom,client_nom,rdv_commune,lieu_sinistre,vitrage`))[0]
    if (!d) return { push, email }
    const t = { titre: 'Message du bureau', corps: `${resumeDe(d).client ?? 'Un dossier'} : nouveau message.` }
    if (qui.technicien && d.tech_contact_id) {
      let le = messageLe
      if (!le) le = (await get<{ created_at: string }>(`dossier_messages?dossier_id=eq.${id}&pour=in.(technicien,tous)&annule_at=is.null&or=(envoyer_at.is.null,envoye_at.not.is.null)&select=created_at&order=created_at.desc&limit=1`))[0]?.created_at
      const ouverte = le ? ouvertureConversation(d.tech_messagerie_at, le) : d.tech_messagerie_at
      if (ouverte && ouverte !== d.tech_messagerie_at) await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ tech_messagerie_at: ouverte }) })
      if (await hit(`tech-msg-notif:${id}`, 1, 120)) {
        const r = await prevenirTech(d.tech_contact_id, id, t, (lien) => `Eco Habitat : nouveau message du bureau. ${lien}`, (lien, i, prenom) => mailMessageTech({ baseUrl: base, prenom, lien, i })).catch(() => null)
        push += r?.push ?? 0; email = email || !!r?.email
      }
    }
    if (qui.calibreur) {
      const m = await missionDe(id)
      if (m && (await hit(`cal-msg-notif:${id}`, 1, 120))) {
        const r = await prevenirTech(m.contact_id, id, t, () => '', (lien, i, prenom) => mailMessageTech({ baseUrl: base, prenom, lien, i })).catch(() => null)
        push += r?.push ?? 0; email = email || !!r?.email
      }
    }
    return { push, email }
  }

  try {
    const ip = await ipKey(req.headers.get('x-forwarded-for'), salt)
    const auth = req.headers.get('authorization') ?? ''
    const q = new URL(req.url).searchParams

    // ===================== Tâche planifiée (fonction « rappels », chaque minute) : calibrages =====================
    if (req.headers.has('x-rappels-secret')) {
      const rg = (await get<{ secret: string }>('rappels_reglage?select=secret&limit=1'))[0]?.secret ?? ''
      const recu = req.headers.get('x-rappels-secret') ?? ''
      if (!rg || recu.length !== rg.length || recu !== rg) return json(401, { error: 'Accès refusé.' })
      const maintenant = Date.now()
      type M = { id: string; dossier_id: string; contact_id: string; prevu_at: string | null; envoye_at: string; pris_par: string | null }
      // 15 min après l'heure prévue, pas de rapport : e-mail « répondez en joignant le PDF » (réponse vers le bureau) + notification
      const dus = await get<M>(`cal_missions?annule_at=is.null&rapport_at=is.null&rappel_at=is.null&prevu_at=lte.${new Date(maintenant - 15 * 60_000).toISOString()}&select=id,dossier_id,contact_id,prevu_at,envoye_at,pris_par&limit=20`)
      for (const m of dus) {
        // 10/12/2026 (audit) : dossier annulé → la mission est annulée ; pose suspendue → l'heure du calibrage est libérée ; dossier clos →
        // plus de relance. Dans ces trois cas, jamais de « Rapport de calibrage » réclamé pour un rendez-vous qui n'a pas eu lieu.
        const etat = (await get<{ statut: string | null; pose_suspendue_at: string | null }>(`dossiers?id=eq.${m.dossier_id}&select=statut,pose_suspendue_at`))[0]
        if (!etat || etat.statut === 'Annulé') { await fetch(`${url}/rest/v1/cal_missions?id=eq.${m.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ annule_at: new Date().toISOString() }) }); continue }
        if (etat.pose_suspendue_at) { await fetch(`${url}/rest/v1/cal_missions?id=eq.${m.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ prevu_at: null, confirme_at: null, confirme_par: null }) }); continue }
        await fetch(`${url}/rest/v1/cal_missions?id=eq.${m.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ rappel_at: new Date().toISOString() }) })
        if (etat.statut === 'Clos') continue
        await prevenirTech(m.contact_id, m.dossier_id, { titre: 'Rapport de calibrage', corps: 'Envoyez le rapport PDF : répondez au mail ou déposez-le dans l’app.' },
          (lien) => `Eco Habitat : merci d'envoyer le rapport de calibrage (PDF). Repondez au mail ou deposez-le ici : ${lien}`,
          (lien, i, prenom) => mailRapportCalibreur({ baseUrl: base, prenom, lien, i: { ...i, quand: m.prevu_at ? quandFr(new Date(m.prevu_at)) : i.quand } })).catch(() => undefined)
      }
      // Rendez-vous fixé (technicien + date + heure) pas encore annoncé au technicien : « Intervention confirmée » (SQL 101)
      const auj = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
      type R = { id: string; tech_contact_id: string; date_intervention: string; heure_intervention: string; tech_envoye_at: string | null; tech_rdv_notifie: string | null; client_prenom: string | null; client_nom: string | null; rdv_commune: string | null; lieu_sinistre: string | null; vitrage: string | null }
      const rdvs = (await get<R>(`dossiers?tech_contact_id=not.is.null&date_intervention=gte.${auj}&heure_intervention=not.is.null&purged_at=is.null&statut=not.in.(Annul%C3%A9,Clos)&select=id,tech_contact_id,date_intervention,heure_intervention,tech_envoye_at,tech_rdv_notifie,client_prenom,client_nom,rdv_commune,lieu_sinistre,vitrage&limit=50`))
        .filter((d) => d.tech_rdv_notifie !== `${d.date_intervention.slice(0, 10)} ${d.heure_intervention.slice(0, 5)}`)
      for (const d of rdvs) {
        const cle = `${d.date_intervention.slice(0, 10)} ${d.heure_intervention.slice(0, 5)}`
        const c = await contactDe(d.tech_contact_id)
        if (!c || !TYPES_TECH.includes(c.type)) continue
        await fetch(`${url}/rest/v1/dossiers?id=eq.${d.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ tech_rdv_notifie: cle, ...(d.tech_envoye_at ? {} : { tech_envoye_at: new Date().toISOString() }) }) })
        if (!(await get<{ contact_id: string }>(`tech_acces?contact_id=eq.${c.id}&select=contact_id`))[0]) await nouveauLien(c, false).catch(() => undefined)
        const debut = parisVersDate(cle.slice(0, 10), cle.slice(11, 16)) ?? new Date()
        await prevenirTech(c.id, d.id, texteConfirmee(resumeDe(d), debut), (lien) => smsTechnicien('confirmee', { lien, resume: resumeDe(d), debut }),
          (lien, i, prenom) => mailConfirmeeTech({ baseUrl: base, prenom, lien, i: { ...i, quand: quandFr(debut) } })).catch(() => undefined)
        await evenement(d.id, 'tech_envoye', null, `${nomContact(c)} prévenu : intervention le ${quandFr(debut)}`)
      }
      // Rappels photos (26/11/2026, logique simple, sans IA) : rendez-vous à 14 h → 15 h « n'oubliez pas les photos » ;
      // fin prévue ~16 h → 17 h, s'il en manque encore : « il manque la photo avant, après… ». Notification + e-mail.
      type P = { id: string; tech_contact_id: string; date_intervention: string; heure_intervention: string; tech_photos_rappel: string | null }
      const dujour = await get<P>(`dossiers?tech_contact_id=not.is.null&date_intervention=eq.${auj}&heure_intervention=not.is.null&purged_at=is.null&statut=not.in.(Annul%C3%A9,Clos)&select=id,tech_contact_id,date_intervention,heure_intervention,tech_photos_rappel,photos_client,tech_photos_demandees&limit=100`)
      const LIB_PHASE: Record<string, string> = { constat_impact: 'gros plan des dégâts', constat_compteur: 'compteur', constat_plaque: 'vue d’ensemble avec la plaque', avant: 'avant la pose', repere_trace: 'repère tracé (calque)', pendant: 'pendant la pose', repere_pose: 'repère reposé (calque)', apres: 'après la pose' }
      let rappelsPhotos = 0
      for (const d of dujour) {
        const cle = `${d.date_intervention.slice(0, 10)} ${d.heure_intervention.slice(0, 5)}`
        const debut = parisVersDate(cle.slice(0, 10), cle.slice(11, 16)); if (!debut) continue
        const fait = d.tech_photos_rappel?.startsWith(cle) ? Number(d.tech_photos_rappel.slice(cle.length + 1)) || 0 : 0
        const depuis = maintenant - debut.getTime(), H1 = 3600_000
        const etape = depuis >= 3 * H1 && depuis < 12 * H1 && fait < 2 ? 2 : depuis >= H1 && depuis < 3 * H1 && fait < 1 ? 1 : 0
        if (!etape) continue
        await fetch(`${url}/rest/v1/dossiers?id=eq.${d.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ tech_photos_rappel: `${cle}:${etape}` }) })
        const dem = lireDemandees((d as { tech_photos_demandees?: unknown }).tech_photos_demandees)
        const ont = phasesFaites((await get<{ phase: string }>(`tech_photos?dossier_id=eq.${d.id}&select=phase`)).map((x) => x.phase), await slotsClient(d.id), dem)
        const manque = phasesRequises((d as { photos_client?: string | null }).photos_client, dem).filter((ph) => !ont.has(ph))
        if (!manque.length) continue
        const c = await contactDe(d.tech_contact_id); if (!c) continue
        const qui = c.prenom ? `${c.prenom}, ` : ''
        const t = etape === 1
          ? { titre: '📸 Pensez aux photos', corps: `${qui}n’oubliez pas les photos dans l’app : le constat (impact, compteur, plaque) puis avant, pendant et après la pose.` }
          : { titre: '📸 Photos manquantes', corps: `${qui}il manque ${manque.length > 1 ? 'les photos' : 'la photo'} ${manque.map((ph) => LIB_PHASE[ph] ?? ph).join(', ')}. Ajoutez-${manque.length > 1 ? 'les' : 'la'} dans l’app.` }
        const noms = manque.map((ph) => LIB_PHASE[ph] ?? ph)
        await prevenirTech(c.id, d.id, t, () => '', (lien, i, prenom) => mailPhotosTech({ baseUrl: base, prenom, lien, i, manque: noms, relance: etape === 2 })).catch(() => undefined)
        rappelsPhotos++
      }
      // Conversation automatique (26/11/2026, SQL 111) : le technicien est AJOUTÉ à la conversation du dossier 1 h avant l'intervention,
      // et RETIRÉ 1 h après la fin prévue (intervention ≈ 2 h → plage d'environ 4 h). Notification + e-mail à l'ouverture.
      // tech_msg_auto = « AAAA-MM-JJ HH:MM:ouvert|ferme » : une seule ouverture et une seule fermeture par rendez-vous ;
      // si le bureau le retire à la main pendant la plage, on ne le remet pas.
      // Optimisé (26/11/2026) : pas à chaque minute. Seulement aux demi-heures (xx:00 et xx:30, + 1 min de marge si un passage est manqué) :
      // les rendez-vous sont à l'heure ou à la demi-heure, donc l'ouverture (RDV − 1 h) et la fermeture (RDV + 3 h) tombent pile.
      let convOuvertes = 0, convFermees = 0
      if (new Date(maintenant).getUTCMinutes() % 30 < 2) {
        const hierP = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(maintenant - 86400_000))
        const demainC = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(maintenant + 86400_000))
        type CV = { id: string; tech_contact_id: string; date_intervention: string; heure_intervention: string; tech_messagerie_at: string | null; tech_msg_auto: string | null; client_prenom: string | null; client_nom: string | null; rdv_commune: string | null; lieu_sinistre: string | null; vitrage: string | null }
        const cvs = await get<CV>(`dossiers?tech_contact_id=not.is.null&date_intervention=in.(${hierP},${auj},${demainC})&heure_intervention=not.is.null&purged_at=is.null&statut=not.in.(Annul%C3%A9)&select=id,tech_contact_id,date_intervention,heure_intervention,tech_messagerie_at,tech_msg_auto,client_prenom,client_nom,rdv_commune,lieu_sinistre,vitrage&limit=200`)
        const H1 = 3600_000
        for (const d of cvs) {
          const cle = `${d.date_intervention.slice(0, 10)} ${d.heure_intervention.slice(0, 5)}`
          const debut = parisVersDate(cle.slice(0, 10), cle.slice(11, 16)); if (!debut) continue
          const ouvre = debut.getTime() - H1, ferme = debut.getTime() + 3 * H1
          const etat = d.tech_msg_auto?.startsWith(cle) ? d.tech_msg_auto.slice(cle.length + 1) : ''
          if (maintenant >= ouvre && maintenant < ferme && !etat) {
            await fetch(`${url}/rest/v1/dossiers?id=eq.${d.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ tech_msg_auto: `${cle}:ouvert`, tech_messagerie_at: d.tech_messagerie_at ?? new Date().toISOString() }) })
            if (!d.tech_messagerie_at) {
              await prevenirTech(d.tech_contact_id, d.id, { titre: '💬 Conversation ouverte', corps: `${resumeDe(d).client ?? 'Votre intervention'} : une question, une remarque ? Écrivez au bureau dans la conversation du dossier.` }, () => '',
                (lien, i, prenom) => mailConversationTech({ baseUrl: base, prenom, lien, i })).catch(() => undefined)
            }
            convOuvertes++
          } else if (maintenant >= ferme && etat === 'ouvert') {
            await fetch(`${url}/rest/v1/dossiers?id=eq.${d.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ tech_msg_auto: `${cle}:ferme`, tech_messagerie_at: null }) })
            convFermees++
          }
        }
      }
      // Météo 2 h avant le rendez-vous (26/11/2026), créneau RDV → +2 h, notification + e-mail au technicien, TOUJOURS :
      // beau temps → « tant mieux » ; pluie → « prévoyez un endroit au sec ». Adresse géolocalisée (dossier, sinon Géoplateforme), Open-Meteo.
      let meteoAlertes = 0
      {
        type MT = { id: string; tech_contact_id: string; date_intervention: string; heure_intervention: string; tech_meteo_notifie: string | null; rdv_lat: number | null; rdv_lon: number | null; rdv_adresse: string | null; rdv_commune: string | null; lieu_sinistre: string | null }
        const mts = (await get<MT>(`dossiers?tech_contact_id=not.is.null&date_intervention=eq.${auj}&heure_intervention=not.is.null&purged_at=is.null&statut=not.in.(Annul%C3%A9,Clos)&select=id,tech_contact_id,date_intervention,heure_intervention,tech_meteo_notifie,rdv_lat,rdv_lon,rdv_adresse,rdv_commune,lieu_sinistre&limit=50`))
          .filter((d) => d.tech_meteo_notifie !== `${d.date_intervention.slice(0, 10)} ${d.heure_intervention.slice(0, 5)}`)
        for (const d of mts) {
          const cle = `${d.date_intervention.slice(0, 10)} ${d.heure_intervention.slice(0, 5)}`
          const rdvM = parisVersDate(cle.slice(0, 10), cle.slice(11, 16))
          if (!rdvM || maintenant < rdvM.getTime() - 2 * 3600_000 || maintenant > rdvM.getTime()) continue
          let lat = d.rdv_lat, lon = d.rdv_lon
          const adr = d.rdv_adresse || d.rdv_commune || d.lieu_sinistre
          if ((lat == null || lon == null) && adr) {
            const g = await fetch(`https://data.geopf.fr/geocodage/search?limit=1&q=${encodeURIComponent(adr)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null) as { features?: { geometry?: { coordinates?: [number, number] } }[] } | null
            const co = g?.features?.[0]?.geometry?.coordinates; if (co) { lon = co[0]; lat = co[1] }
          }
          if (lat == null || lon == null) continue
          const h = Number(d.heure_intervention.slice(0, 2))
          const m = await lireMeteo(lat, lon, auj, h, h + 2, SEUILS_DEFAUT, auj).catch(() => null)
          if (!m || m.verdict === 'trop_tot') continue
          await fetch(`${url}/rest/v1/dossiers?id=eq.${d.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ tech_meteo_notifie: cle }) })
          const pluie = m.verdict === 'pluie', hh = d.heure_intervention.slice(0, 5).replace(':00', ' h').replace(':', ' h ')
          await prevenirTech(d.tech_contact_id, d.id, pluie
            ? { titre: '🌧️ Attention, pluie prévue', corps: `Il ne va pas faire beau pour l’intervention de ${hh}. Prévoyez un endroit au sec (parking couvert, garage, abri).` }
            : { titre: '☀️ Beau temps prévu', corps: `Pas de pluie prévue pour l’intervention de ${hh}. Bonne intervention !` }, () => '',
            (lien, i, prenom) => mailMeteoTech({ baseUrl: base, prenom, lien, i, pluie, proba: m.probaMax, mm: m.pluieMm, temp: m.tempMin })).catch(() => undefined)
          meteoAlertes++
        }
      }

      // Veille au soir (09/12/2026, SQL 146) : récapitulatif de la tournée de demain avec le conseil météo (colle, précautions), une fois par date.
      // Notification + e-mail (jamais de SMS au technicien). Un conseil : rien n'est imposé.
      let veilles = 0
      const CONSEIL_METEO = false
      {
        const hP = Number(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', hour12: false }).format(new Date()))
        const demain = new Date(Date.parse(`${auj}T12:00:00Z`) + 86400_000).toISOString().slice(0, 10)
        // 15/12/2026 : conseil météo retiré à la demande du gérant (ni notification, ni app). Récap de la veille coupé.
        const ds = CONSEIL_METEO && hP >= 18 && hP < 21 ? await get<Record<string, unknown> & { id: string; tech_contact_id: string }>(`dossiers?tech_contact_id=not.is.null&date_intervention=eq.${demain}&purged_at=is.null&pose_suspendue_at=is.null&statut=not.in.(Annul%C3%A9,Clos)&or=(tech_conseil_veille.is.null,tech_conseil_veille.neq.${demain})&select=${CHAMPS},tech_contact_id&order=heure_intervention&limit=60`).catch(() => []) : []
        if (ds.length) {
          const [colles, reglages] = await Promise.all([get<Colle>(`colles?actif=eq.true&select=${COLLES}&order=ordre,nom`), get<{ reglages: unknown }>('conseil_meteo_reglages?id=eq.1&select=reglages').then((r) => reglagesDe(r[0]?.reglages))])
          const parTech = new Map<string, typeof ds>()
          for (const d of ds) parTech.set(d.tech_contact_id, [...(parTech.get(d.tech_contact_id) ?? []), d])
          for (const [tech, liste] of parTech) {
            const lignes: { heure: string; client: string; lieu: string; meteo: string; conseil: string; precautions: string[] }[] = []
            for (const d of liste) {
              const r = await conseilDe(d, { colles, reglages }).catch(() => null)
              const m = r?.meteo
              lignes.push({
                heure: typeof d.heure_intervention === 'string' ? d.heure_intervention.slice(0, 5).replace(':', ' h ') : 'heure à fixer',
                client: [d.client_prenom, d.client_nom].filter(Boolean).join(' ') || String(d.numero ?? ''),
                lieu: String(d.rdv_commune || d.lieu_sinistre || ''),
                meteo: m ? [m.temp != null ? `${Math.round(m.temp)} °C` : '', m.probaPluie != null ? `pluie ${m.probaPluie} %` : '', m.humidite != null ? `humidité ${m.humidite} %` : ''].filter(Boolean).join(', ') : 'Météo indisponible',
                conseil: r ? r.conseil.phrase : 'Conseil indisponible',
                precautions: r ? r.conseil.precautions.slice(0, 2) : [],
              })
            }
            const ok = await prevenirTech(tech, liste[0]!.id, { titre: `🧰 Demain : ${liste.length} pose${liste.length > 1 ? 's' : ''}`, corps: lignes.map((l) => `${l.heure} ${l.client} : ${l.meteo}. ${l.conseil}`).join('\n').slice(0, 290) }, () => '',
              (lien, _i, prenom) => mailVeilleTech({ baseUrl: base, prenom, lien: lien.replace(/\?id=.*$/, ''), date: demain, lignes })).catch(() => null)
            if (ok) {
              await fetch(`${url}/rest/v1/dossiers?id=in.(${liste.map((d) => d.id).join(',')})`, { method: 'PATCH', headers: H, body: JSON.stringify({ tech_conseil_veille: demain }) })
              veilles++
            }
          }
        }
      }

      // 09/12/2026 (SQL 148) : moteur de rendez-vous. Relance d'une question restée sans réponse (une fois, après relance_h),
      // puis alerte au bureau si aucun accord après alerte_h (« il manque : … »). Jamais de SMS au technicien.
      let rdvRelances = 0, rdvAlertes = 0
      {
        const reg = await reglagesRdv().catch(() => null)
        if (reg) {
          const limR = new Date(maintenant - reg.relance_h * 3600_000).toISOString()
          // 10/12/2026 (audit) : créneaux refusés exclus ; et avancerMoteur pose relance_at sur tous les créneaux dus (une seule relance, jamais en boucle)
          const sansRep = await get<{ dossier_id: string }>(`rdv_creneaux?annule_at=is.null&confirme_at=is.null&relance_at=is.null&client_ok=not.is.false&tech_ok=not.is.false&calib_ok=not.is.false&debut_pose=gt.${encodeURIComponent(new Date().toISOString())}&or=(and(tech_ok.is.null,tech_demande_at.lt.${encodeURIComponent(limR)}),and(calib_ok.is.null,calib_demande_at.lt.${encodeURIComponent(limR)}))&select=dossier_id&limit=100`).catch(() => [])
          for (const id of new Set(sansRep.map((x) => x.dossier_id))) { await avancerMoteur(id, true, { limite: new Date(limR) }).catch(() => undefined); rdvRelances++ }
          const limA = new Date(maintenant - reg.alerte_h * 3600_000).toISOString()
          const bloques = await get<{ id: string }>(`dossiers?rdv_moteur_at=lt.${encodeURIComponent(limA)}&rdv_moteur_alerte_at=is.null&date_intervention=is.null&purged_at=is.null&statut=not.in.(Annul%C3%A9,Clos)&select=id&limit=50`).catch(() => [])
          for (const b0 of bloques) {
            const cs = classer(await creneauxDe(b0.id))
            const meilleur = cs[0], e = meilleur ? etatCreneau(meilleur) : null
            await fetch(`${url}/rest/v1/dossiers?id=eq.${b0.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ rdv_moteur_alerte_at: new Date().toISOString() }) })
            await evenement(b0.id, 'rdv', null, meilleur && e ? `⚠️ Pas d’accord depuis ${reg.alerte_h} h. Le plus proche : ${libelle(meilleur)}, il manque ${e.manquent.map((x) => (x === 'client' ? 'la cliente' : x === 'tech' ? 'le technicien' : 'le calibreur')).join(', ') || '—'}. Appelez, ou proposez le dépôt du véhicule.`
              : `⚠️ Pas d’accord depuis ${reg.alerte_h} h et plus aucun créneau possible : demandez d’autres dates à la cliente, ou proposez le dépôt du véhicule.`)
            rdvAlertes++
          }
        }
      }

      // 09/12/2026 (SQL 147) : le matin (8 h - 11 h), pièces commandées mais pas encore confirmées → « Avez-vous bien reçu les pièces ? » (une fois par jour)
      let relancesPieces = 0
      {
        const hP = Number(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', hour12: false }).format(new Date()))
        if (hP >= 8 && hP < 11) {
          const ps = await get<{ id: string; tech_contact_id: string; client_prenom: string | null; client_nom: string | null; rdv_commune: string | null; lieu_sinistre: string | null; vitrage: string | null }>(`dossiers?commande_at=lt.${encodeURIComponent(new Date(maintenant - 2 * 3600_000).toISOString())}&pieces_recues_at=is.null&tech_contact_id=not.is.null&purged_at=is.null&tech_done_at=is.null&statut=not.in.(Annul%C3%A9,Clos)&or=(pieces_relance_le.is.null,pieces_relance_le.lt.${auj})&select=id,tech_contact_id,client_prenom,client_nom,rdv_commune,lieu_sinistre,vitrage&limit=50`).catch(() => [])
          for (const d of ps) {
            await fetch(`${url}/rest/v1/dossiers?id=eq.${d.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ pieces_relance_le: auj }) })
            await prevenirTech(d.tech_contact_id, d.id, { titre: '📦 Avez-vous bien reçu les pièces ?', corps: `${resumeDe(d).client ?? 'Votre client'} : si les pièces sont arrivées, touchez « J’ai bien reçu les pièces » dans l’app (une photo si possible).` }, () => '',
              (lien, i, prenom) => mailPiecesTech({ baseUrl: base, prenom, lien, i, relance: true })).catch(() => undefined)
            relancesPieces++
          }
        }
      }

      // Annonce au client (26/11/2026), SMS + e-mail : RDV le matin → la veille 18 h ; l'après-midi → le jour même 9 h. Jusqu'à 1 h avant le RDV.
      type A = { id: string; date_intervention: string; heure_intervention: string; client_rdv_annonce: string | null; client_prenom: string | null; client_nom: string | null; client_telephone: string | null; client_email: string | null; marque: string | null; modele: string | null; rdv_adresse: string | null; rdv_commune: string | null; vitrage: string | null }
      const demainP = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(maintenant + 86400_000))
      const aAnnoncer = (await get<A>(`dossiers?date_intervention=in.(${auj},${demainP})&heure_intervention=not.is.null&purged_at=is.null&pose_suspendue_at=is.null&statut=not.in.(Annul%C3%A9,Clos)&select=id,date_intervention,heure_intervention,client_rdv_annonce,client_prenom,client_nom,client_telephone,client_email,marque,modele,rdv_adresse,rdv_commune,vitrage&limit=100`))
        .filter((d) => d.client_rdv_annonce !== `${d.date_intervention.slice(0, 10)} ${d.heure_intervention.slice(0, 5)}`)
      let annonces = 0
      for (const d of aAnnoncer) {
        const date = d.date_intervention.slice(0, 10), heure = d.heure_intervention.slice(0, 5), cle = `${date} ${heure}`
        const dec = declencheur(date, heure), depart = parisVersDate(dec.date, dec.heure), rdv = parisVersDate(date, heure)
        if (!depart || !rdv || maintenant < depart.getTime() || maintenant > rdv.getTime() - 3600_000) continue
        await fetch(`${url}/rest/v1/dossiers?id=eq.${d.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ client_rdv_annonce: cle }) })
        const cfg = smsConfig(env), tel = normalizePhone(d.client_telephone)
        const sms = cfg && tel ? await sendAllMySms(cfg, tel, smsAnnonce({ prenom: d.client_prenom, heure })).catch(() => false) : false
        const mail = d.client_email ? await envoyerMail({ id: d.id, prenom: d.client_prenom, nom: d.client_nom, entreprise: null, telephone: null, email: d.client_email, type: 'client' },
          mailAnnonce({ baseUrl: base, prenom: d.client_prenom, heure, vehicule: [d.marque, d.modele].filter(Boolean).join(' ') || null, adresse: d.rdv_adresse || d.rdv_commune }), 'annonce-rdv-client') : false
        await evenement(d.id, 'rdv', null, `client prévenu (${[sms ? 'SMS' : '', mail ? 'e-mail' : ''].filter(Boolean).join(' + ') || 'échec'}) : le technicien l’appellera`).catch(() => undefined)
        annonces++
      }
      // Confirmation au client (26/11/2026) : 1 h après que la date est fixée, SMS + e-mail « confirmée le …, adresse … ».
      // Si l'annonce (veille 18 h / jour 9 h) doit déjà partir à ce moment-là, on ne double pas : l'annonce suffit.
      type CF = { id: string; date_intervention: string; heure_intervention: string; client_rdv_vu: string | null; client_rdv_vu_at: string | null; client_rdv_confirme: string | null; client_prenom: string | null; client_nom: string | null; client_telephone: string | null; client_email: string | null; marque: string | null; modele: string | null; rdv_adresse: string | null; rdv_commune: string | null }
      const cfs = (await get<CF>(`dossiers?date_intervention=gte.${auj}&heure_intervention=not.is.null&purged_at=is.null&statut=not.in.(Annul%C3%A9,Clos)&select=id,date_intervention,heure_intervention,client_rdv_vu,client_rdv_vu_at,client_rdv_confirme,client_prenom,client_nom,client_telephone,client_email,marque,modele,rdv_adresse,rdv_commune&limit=200`))
      let confirmations = 0
      for (const d of cfs) {
        const date = d.date_intervention.slice(0, 10), heure = d.heure_intervention.slice(0, 5), cle = `${date} ${heure}`
        if (d.client_rdv_confirme === cle) continue
        if (d.client_rdv_vu !== cle) { await fetch(`${url}/rest/v1/dossiers?id=eq.${d.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ client_rdv_vu: cle, client_rdv_vu_at: new Date().toISOString() }) }); continue }
        if (!d.client_rdv_vu_at || maintenant < new Date(d.client_rdv_vu_at).getTime() + 3600_000) continue
        await fetch(`${url}/rest/v1/dossiers?id=eq.${d.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ client_rdv_confirme: cle }) })
        const dec = declencheur(date, heure), depart = parisVersDate(dec.date, dec.heure)
        if (depart && maintenant >= depart.getTime()) continue   // l'annonce part (ou est partie) : pas de doublon
        const adresse = d.rdv_adresse || d.rdv_commune
        const cfg = smsConfig(env), tel = normalizePhone(d.client_telephone)
        const sms = cfg && tel ? await sendAllMySms(cfg, tel, smsConfirmation({ prenom: d.client_prenom, date, heure, adresse })).catch(() => false) : false
        const mail = d.client_email ? await envoyerMail({ id: d.id, prenom: d.client_prenom, nom: d.client_nom, entreprise: null, telephone: null, email: d.client_email, type: 'client' },
          mailConfirmationRdv({ baseUrl: base, prenom: d.client_prenom, date, heure, adresse, vehicule: [d.marque, d.modele].filter(Boolean).join(' ') || null }), 'confirmation-rdv-client') : false
        await evenement(d.id, 'rdv', null, `rendez-vous confirmé au client (${[sms ? 'SMS' : '', mail ? 'e-mail' : ''].filter(Boolean).join(' + ') || 'échec'})`).catch(() => undefined)
        confirmations++
      }
      // 02/12/2026 (SQL 137) : adresse d'intervention manquante, intervention dans les 48 h → le client est relancé (48 h, 24 h, le matin même),
      // jamais le soir ni la nuit ; dès qu'il l'a donnée : « adresse bien enregistrée ».
      let adresses = 0
      try {
        const demain2 = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(maintenant + 3 * 86400_000))
        type AD = { id: string; date_intervention: string; heure_intervention: string; rdv_adresse: string | null; client_adresse: string | null; client_prenom: string | null; client_nom: string | null; client_telephone: string | null; client_email: string | null; adresse_relance_n: number; adresse_relance_at: string | null; adresse_confirmee_at: string | null }
        const ads = await get<AD>(`dossiers?date_intervention=gte.${auj}&date_intervention=lte.${demain2}&heure_intervention=not.is.null&purged_at=is.null&pose_suspendue_at=is.null&statut=not.in.(Annul%C3%A9,Clos,Pos%C3%A9,Factur%C3%A9,Pay%C3%A9)&select=id,date_intervention,heure_intervention,rdv_adresse,client_adresse,client_prenom,client_nom,client_telephone,client_email,adresse_relance_n,adresse_relance_at,adresse_confirmee_at&limit=100`)
        for (const d of ads) {
          const rdv = parisVersDate(d.date_intervention.slice(0, 10), d.heure_intervention.slice(0, 5)); if (!rdv) continue
          const adresse = (d.rdv_adresse || d.client_adresse || '').trim(), quand = quandFr(rdv)
          const client = { id: d.id, prenom: d.client_prenom, nom: d.client_nom, entreprise: null, telephone: null, email: d.client_email, type: 'client' }
          const cfg = smsConfig(env), tel = normalizePhone(d.client_telephone)
          if (adresse) {
            if (d.adresse_relance_n > 0 && !d.adresse_confirmee_at) {   // le client vient de la donner après une relance : confirmation
              await fetch(`${url}/rest/v1/dossiers?id=eq.${d.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ adresse_confirmee_at: new Date().toISOString() }) })
              const [sOk, mOk] = await Promise.all([cfg && tel ? sendAllMySms(cfg, tel, smsAdresseOk({ prenom: d.client_prenom, adresse, quand })).catch(() => false) : false,
                d.client_email ? envoyerMail(client, mailAdresseOk({ baseUrl: base, prenom: d.client_prenom, adresse, quand }), 'adresse-ok-client') : false])
              await evenement(d.id, 'rdv', null, `adresse d’intervention reçue du client : ${adresse.slice(0, 80)} (confirmation ${[sOk ? 'SMS' : '', mOk ? 'e-mail' : ''].filter(Boolean).join(' + ') || 'non envoyée'})`).catch(() => undefined)
              adresses++
            }
            continue
          }
          const n = relanceAdresseDue({ rdv, now: new Date(maintenant), n: d.adresse_relance_n ?? 0, dernier: d.adresse_relance_at ? new Date(d.adresse_relance_at) : null })
          if (!n) continue
          const ok = await fetch(`${url}/rest/v1/dossiers?id=eq.${d.id}&adresse_relance_n=eq.${d.adresse_relance_n ?? 0}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify({ adresse_relance_n: n, adresse_relance_at: new Date().toISOString() }) })
          if (!ok.ok || !((await ok.json()) as unknown[]).length) continue
          // le lien de son espace, ouvert directement sur l'étape « adresse »
          let lien = ''
          const tk = (await get<{ id: string; token_chiffre: string | null }>(`client_tokens?dossier_id=eq.${d.id}&kind=eq.portail&revoked_at=is.null&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&token_chiffre=not.is.null&select=id,token_chiffre&order=created_at.desc&limit=1`))[0]
          if (tk?.token_chiffre && ring) { try { lien = `${portalLink(base, new TextDecoder().decode(await decryptBytes(ring, unb64(tk.token_chiffre), `portail:${tk.id}`)))}?adresse=1` } catch { /* illisible */ } }
          if (!lien) { await evenement(d.id, 'rdv', null, 'adresse d’intervention manquante : pas de lien client actif, appelez le client').catch(() => undefined); continue }
          const [sOk, mOk] = await Promise.all([cfg && tel ? sendAllMySms(cfg, tel, smsAdresse({ prenom: d.client_prenom, quand, lien, n })).catch(() => false) : false,
            d.client_email ? envoyerMail(client, mailAdresse({ baseUrl: base, prenom: d.client_prenom, quand, lien, n }), 'adresse-relance-client') : false])
          await evenement(d.id, 'rdv', null, `adresse d’intervention manquante : relance ${n}/3 au client (${[sOk ? 'SMS' : '', mOk ? 'e-mail' : ''].filter(Boolean).join(' + ') || 'échec'})`).catch(() => undefined)
          adresses++
        }
      } catch (e) { console.log(JSON.stringify({ erreur: 'adresse-relance', detail: String((e as Error).message).slice(0, 80) })) }
      // 10/12/2026 (SQL 154) : APPEL À FACTURATION AUTOMATIQUE. Dès que la pose est terminée ET justifiée dans l'app (toutes les étapes et
      // photos, contrat art. 6), le technicien reçoit une fois « Appel à facturation : … — montant attendu X € (+ colle) ».
      // Toutes les 5 minutes ; seulement les poses terminées après l'application du SQL 154 (et des 30 derniers jours).
      let appelsFacturation = 0
      if (new Date(maintenant).getUTCMinutes() % 5 === 0) {
        try {
          const rf = (await get<{ appel_auto: boolean; appel_auto_depuis: string }>('tech_factures_reglages?id=eq.1&select=appel_auto,appel_auto_depuis'))[0]
          if (rf?.appel_auto) {
            // 15/12/2026 (demande du propriétaire) : l'appel part tout seul APPEL_AUTO_JOURS (15) jours après la pose (pose faite, non suspendue,
            // non annulée), photos complètes ou non ; avant, c'est le bureau ou la saisie qui le demande (bouton). Poses depuis le SQL 154, 60 jours max.
            const jour = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(ms))
            const jusque = jour(maintenant - APPEL_AUTO_JOURS * 86400_000)
            const depuis = jour(Math.max(Date.parse(rf.appel_auto_depuis), maintenant - 60 * 86400_000))
            const fas = await get<{ id: string }>(`dossiers?date_intervention=gte.${depuis}&date_intervention=lte.${jusque}&tech_contact_id=not.is.null&tech_facturation_at=is.null&pose_suspendue_at=is.null&purged_at=is.null&statut=not.in.(Annul%C3%A9)&or=(tech_done_at.not.is.null,statut.in.(Pos%C3%A9,Clos,Factur%C3%A9,Pay%C3%A9))&select=id&order=date_intervention&limit=20`)
            for (const d of fas) {
              const r = await appelFacturation(d.id, 'auto').catch(() => null)
              if (r?.ok) appelsFacturation++
            }
          }
        } catch (e) { console.log(JSON.stringify({ erreur: 'appel-facturation', detail: String((e as Error).message).slice(0, 80) })) }
        // 15/12/2026 (demande du propriétaire) : appel à facturation envoyé mais facture pas déposée → rappel au technicien
        // par NOTIFICATION seulement (pas d'e-mail, pas de harcèlement) : 2 rappels au plus, à 3 jours d'écart, vers 10 h (heure de Paris).
        try {
          const hP = Number(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', hour12: false }).format(new Date(maintenant)))
          if (hP === 10) {
            const ps = await get<{ dossier_id: string; contact_id: string | null; appel_at: string; montant_du: number | null }>(`tech_poses?appel_at=lte.${encodeURIComponent(new Date(maintenant - 3 * 86400_000).toISOString())}&appel_at=gte.${encodeURIComponent(new Date(maintenant - 30 * 86400_000).toISOString())}&facture_id=is.null&contact_id=not.is.null&select=dossier_id,contact_id,appel_at,montant_du&limit=30`)
            for (const p of ps) {
              const d = (await get<{ tech_contact_id: string | null; statut: string | null; plaque: string | null; numero: string | null; client_nom: string | null; client_prenom: string | null }>(`dossiers?id=eq.${p.dossier_id}&purged_at=is.null&select=tech_contact_id,statut,plaque,numero,client_nom,client_prenom`))[0]
              if (!d || d.statut === 'Annulé' || d.tech_contact_id !== p.contact_id) continue
              if (!(await hit(`relance-facture:${p.dossier_id}`, 1, 3 * 86400 - 3600).catch(() => false))) continue
              if (!(await hit(`relance-facture-max:${p.dossier_id}`, 2, 40 * 86400).catch(() => false))) continue
              const ref = referenceFacture({ plaque: d.plaque, numero: d.numero, client: [d.client_nom?.toUpperCase(), d.client_prenom].filter(Boolean).join(' ') })
              await prevenirTech(p.contact_id!, p.dossier_id, { titre: '💶 Votre facture est attendue', corps: `Appel à facturation fait sur ${ref}, mais votre facture n’est pas encore déposée. Envoyez-la dans l’app (« Envoyer ma facture »).` }, () => '').catch(() => null)
              await evenement(p.dossier_id, 'technicien', null, 'rappel au technicien : facture pas encore déposée (notification)').catch(() => undefined)
            }
          }
        } catch (e) { console.log(JSON.stringify({ erreur: 'relance-facture', detail: String((e as Error).message).slice(0, 80) })) }
      }
      // 10/12/2026 (SQL 155) : messages programmés arrivés à l'heure → partis (une seule fois chacun), destinataire prévenu
      let programmes = 0
      try {
        const partis = await rpc<{ id: number; dossier_id: string; pour: string | null; created_at: string }[]>('messages_programmes_envoyer', { p_limit: 50 })
        for (const m of partis ?? []) { await notifierMessage(m.dossier_id, m.pour, m.created_at).catch(() => undefined); programmes++ }
      } catch (e) { console.log(JSON.stringify({ erreur: 'messages-programmes', detail: String((e as Error).message ?? '').slice(0, 60) })) }
      // 10/12/2026 (audit, SQL 156) : message de l'équipe au technicien / calibreur parti tout de suite mais dont le destinataire n'a pas été
      // prévenu par le navigateur : écrit hors ligne puis rejoué au retour du réseau, ou programmé puis rejoué après son heure (la base l'envoie
      // alors tout de suite). Prévenu ici, une seule fois (dest_prevenu_at réservé avant), 1 min après l'écriture (le navigateur passe d'abord).
      let rattrapes = 0
      try {
        type MR = { id: number; dossier_id: string; pour: string; created_at: string }
        const ms = await get<MR>(`dossier_messages?dest_prevenu_at=is.null&annule_at=is.null&envoyer_at=is.null&pour=in.(technicien,calibreur,tous)&author_role=in.(admin,operateur,saisie)&created_at=gte.${encodeURIComponent(new Date(maintenant - 6 * 3600_000).toISOString())}&created_at=lte.${encodeURIComponent(new Date(maintenant - 60_000).toISOString())}&select=id,dossier_id,pour,created_at&order=created_at&limit=50`)
        for (const m of ms) {
          const w = await fetch(`${url}/rest/v1/dossier_messages?id=eq.${m.id}&dest_prevenu_at=is.null`, { method: 'PATCH', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify({ dest_prevenu_at: new Date().toISOString() }) })
          if (!w.ok || !((await w.json()) as unknown[]).length) continue
          await notifierMessage(m.dossier_id, m.pour, m.created_at).catch(() => undefined); rattrapes++
        }
      } catch (e) { console.log(JSON.stringify({ erreur: 'messages-rattrapes', detail: String((e as Error).message ?? '').slice(0, 60) })) }
      return json(200, { ok: true, messages_programmes: programmes, messages_rattrapes: rattrapes, rapports: dus.length, rdv: rdvs.length, rappels_photos: rappelsPhotos, annonces, meteo: meteoAlertes, veilles, pieces: relancesPieces, moteur: { relances: rdvRelances, alertes: rdvAlertes }, confirmations, adresses, conversations: { ouvertes: convOuvertes, fermees: convFermees }, appels_facturation: appelsFacturation })
    }

    // ===================== CRM (personnel connecté) =====================
    if (!q.has('upload') && /^Bearer\s+\S+$/.test(auth) && auth !== `Bearer ${anon}`) {
      const raw = await req.text()
      if (raw.length > 4000) return json(400, { error: 'Requête invalide.' })
      let b: Record<string, unknown>; try { b = JSON.parse(raw) as Record<string, unknown> } catch { return json(400, { error: 'Requête invalide.' }) }
      if (typeof b.action === 'string' && b.action.startsWith('crm_')) {
        const moi = { apikey: anon, Authorization: auth, 'Content-Type': 'application/json' }
        // appel interne de la fonction saisie (Noam écrit au technicien, moteur de rendez-vous, « Confirmer » compris) : clé de service
        const interne = !!svc && auth === `Bearer ${svc}` && (b.action === 'crm_message_notif' || b.action === 'crm_cadeau' || b.action === 'crm_terminer' || b.action === 'crm_facturer' || ['crm_rdv_voir', 'crm_rdv_lancer', 'crm_rdv_ajouter', 'crm_rdv_client', 'crm_rdv_calib', 'crm_rdv_annuler', 'crm_rdv_relancer', 'crm_rdv_confirmer', 'crm_rdv_fixer'].includes(String(b.action)))
        if (!interne) {
          const [u, st] = await Promise.all([fetch(`${url}/auth/v1/user`, { headers: moi }), fetch(`${url}/rest/v1/rpc/is_staff`, { method: 'POST', headers: moi, body: '{}' })])
          const user = u.ok ? ((await u.json()) as { id?: string }) : {}
          if (!user.id || !st.ok || (await st.json()) !== true) return json(403, { error: 'Accès refusé.' })
        }
        const uuid = (k: string) => (typeof b[k] === 'string' && UUID.test(b[k] as string) ? (b[k] as string).toLowerCase() : '')
        // 15/12/2026 : « Horaire fixe » depuis la saisie (la cliente impose son heure) = « Fixer la date » du CRM
        if (b.action === 'crm_rdv_fixer') b = { ...b, action: 'crm_fixer', horaire_fixe: true }

        // 30/11/2026 : après la pose (ou dossier annulé), le serveur refuse envoi, retrait, créneaux, date et photos du constat
        if (['crm_envoyer', 'crm_retirer', 'crm_fixer', 'crm_redemander', 'crm_photos', 'crm_valider', 'crm_suspendre'].includes(String(b.action))) {
          let did = uuid('dossier')
          if (b.action === 'crm_valider' && uuid('creneau')) did = (await get<{ dossier_id: string }>(`tech_creneaux?id=eq.${uuid('creneau')}&select=dossier_id`))[0]?.dossier_id ?? ''
          const etat = did ? (await get<{ statut: string | null; etape_bureau: string | null; tech_done_at: string | null }>(`dossiers?id=eq.${did}&select=statut,etape_bureau,tech_done_at`))[0] : undefined
          const non = etat ? blocageTech(etat) : null
          if (non) return json(409, { error: non })
        }

        // 28/11/2026 : voir le lien ACTUEL (sans le changer ni l'envoyer) : relu chiffré
        if (b.action === 'crm_voir_lien') {
          const c = uuid('contact') ? await contactDe(uuid('contact')) : undefined
          if (!c || !TYPES_LIEN.includes(c.type)) return json(404, { error: 'Personne introuvable.' })
          const lien = await lienDe(c.id)
          if (!lien) return json(404, { error: 'Pas de lien enregistré : cliquez sur « Envoyer son lien et son code ».' })
          return json(200, { lien, code: codeTech() })
        }
        if (b.action === 'crm_lien') {
          const c = uuid('contact') ? await contactDe(uuid('contact')) : undefined
          if (!c || !TYPES_LIEN.includes(c.type)) return json(404, { error: 'Personne introuvable.' })
          return json(200, await nouveauLien(c, true))   // bouton explicite du bureau : SMS + e-mail
        }
        if (b.action === 'crm_envoyer') {
          const id = uuid('dossier'), c = uuid('contact') ? await contactDe(uuid('contact')) : undefined
          if (!id || !c || !TYPES_TECH.includes(c.type)) return json(400, { error: 'Choisissez un technicien.' })
          const d = (await get<{ id: string; tech_contact_id: string | null; client_prenom: string | null; client_nom: string | null; rdv_commune: string | null; lieu_sinistre: string | null; vitrage: string | null; calibrage_reponse: string | null }>(`dossiers?id=eq.${id}&purged_at=is.null&select=id,tech_contact_id,client_prenom,client_nom,rdv_commune,lieu_sinistre,vitrage,calibrage_reponse`))[0]
          if (!d) return json(404, { error: 'Dossier introuvable.' })
          // 28/11/2026 : « Un calibrage est-il nécessaire ? » obligatoire avant d'envoyer au technicien (SQL 129)
          const cal = b.calibrage === 'oui' || b.calibrage === 'non' ? b.calibrage : d.calibrage_reponse
          if (cal !== 'oui' && cal !== 'non') return json(400, { error: 'Répondez d’abord : un calibrage est-il nécessaire ?' })
          // photos du client (SQL 130) : null = automatique (complément si une photo manque), oui = reçues autrement (WhatsApp…), non = à compléter
          // SQL 132 : photos choisies une par une par le bureau (tableau) ; absent = automatique
          const dem = lireDemandees(b.photos_demandees)
          const phc = dem ? (dem.length ? 'non' : 'oui') : b.photos_client === 'oui' || b.photos_client === 'non' ? b.photos_client : null
          const change = !!d.tech_contact_id && d.tech_contact_id !== c.id
          if (change) {   // changement de technicien : ses créneaux sont écartés
            await fetch(`${url}/rest/v1/tech_creneaux?dossier_id=eq.${id}&annule_at=is.null`, { method: 'PATCH', headers: H, body: JSON.stringify({ annule_at: new Date().toISOString() }) })
            await oublierTechnicien(id)
          }
          // 10/12/2026 (audit) : nouveau technicien → conversation remise à zéro (il ne voit jamais ce que l'ancien a écrit ni ce qu'on lui a écrit)
          const p = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ tech_contact_id: c.id, tech_envoye_at: new Date().toISOString(), calibrage_reponse: cal, calibrage_requis: cal === 'oui', photos_client: phc, tech_photos_demandees: dem, ...(change ? { tech_messagerie_at: null, tech_msg_auto: null } : {}) }) })
          if (!p.ok) return json(502, { error: 'Envoi impossible. Réessayez.' })
          const acces = (await get<{ contact_id: string }>(`tech_acces?contact_id=eq.${c.id}&select=contact_id`))[0]
          const premier = acces ? null : await nouveauLien(c)   // premier envoi : le technicien reçoit d'abord son lien et son code
          const r = await prevenirTech(c.id, id, texteNouvelle(resumeDe(d)), (lien) => smsTechnicien('nouvelle', { lien, resume: resumeDe(d) }), (lien, i, prenom) => mailNouvelleTech({ baseUrl: base, prenom, lien, i: { ...i, quand: null } }))
          await evenement(id, 'tech_envoye', null, nomContact(c))
          // 10/12/2026 (audit) : recherche de rendez-vous en cours → le nouveau technicien est interrogé tout de suite (pas à la relance, 3 h plus tard)
          if (d.tech_contact_id !== c.id) await avancerMoteur(id).catch(() => undefined)
          return json(200, { ok: true, push: r.push, sms: r.sms, email: r.email, lien: premier })
        }
        if (b.action === 'crm_photos') {   // 29/11/2026 (SQL 132) : le bureau (re)demande au technicien des photos précises du constat
          const id = uuid('dossier'); if (!id) return json(400, { error: 'Requête invalide.' })
          const dem = lireDemandees(b.photos_demandees)
          if (!dem) return json(400, { error: 'Requête invalide.' })
          const d = (await get<{ id: string; tech_contact_id: string | null; tech_envoye_at: string | null; client_prenom: string | null; client_nom: string | null; rdv_commune: string | null; lieu_sinistre: string | null; vitrage: string | null }>(`dossiers?id=eq.${id}&purged_at=is.null&select=id,tech_contact_id,tech_envoye_at,client_prenom,client_nom,rdv_commune,lieu_sinistre,vitrage`))[0]
          if (!d) return json(404, { error: 'Dossier introuvable.' })
          const p = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ tech_photos_demandees: dem, photos_client: dem.length ? 'non' : 'oui' }) })
          if (!p.ok) return json(502, { error: 'Enregistrement impossible. Réessayez.' })
          if (!dem.length || !d.tech_contact_id || !d.tech_envoye_at) return json(200, { ok: true, prevenu: false })
          const liste = dem.map((x) => NOM_PHASE[x].toLowerCase()).join(', ')
          const r = await prevenirTech(d.tech_contact_id, id, { titre: 'Photos demandées par le bureau', corps: `${resumeDe(d).client ?? 'Votre client'}\nÀ prendre avec l’app : ${liste}.` }, (lien) => `Eco Habitat : photos à prendre pour ${resumeDe(d).client ?? 'votre client'} (${liste}). Ouvrez votre app : ${lien}`,
            // 30/11/2026 : e-mail aussi (comme tous les autres envois) : un téléphone sans notification (Huawei, notifications refusées) est quand même prévenu
            (lien, i, prenom) => mailPhotosTech({ baseUrl: base, prenom, lien, i, manque: dem.map((x) => NOM_PHASE[x]), relance: false }))
          await evenement(id, 'photo_tech', null, `Photos redemandées au technicien : ${liste}`)
          return json(200, { ok: true, prevenu: r.push > 0 || !!r.email || r.sms, push: r.push, sms: r.sms, email: !!r.email })
        }
        if (b.action === 'crm_retirer') {
          const id = uuid('dossier'); if (!id) return json(400, { error: 'Requête invalide.' })
          await fetch(`${url}/rest/v1/tech_creneaux?dossier_id=eq.${id}&annule_at=is.null&choisi_at=is.null`, { method: 'PATCH', headers: H, body: JSON.stringify({ annule_at: new Date().toISOString() }) })
          await oublierTechnicien(id)
          const p = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ tech_contact_id: null, tech_envoye_at: null, tech_messagerie_at: null, tech_msg_auto: null }) })
          return p.ok ? json(200, { ok: true }) : json(502, { error: 'Impossible. Réessayez.' })
        }
        if (b.action === 'crm_valider') {
          const cr = uuid('creneau'); if (!cr) return json(400, { error: 'Créneau introuvable.' })
          let v: { dossier: string; contact: string; debut: string; statut: string }
          try { v = await rpc('tech_creneau_valider', { p_creneau: cr }) } catch { return json(409, { error: 'Ce créneau n’est plus disponible.' }) }
          const d = (await get<{ client_prenom: string | null; client_nom: string | null; rdv_commune: string | null; lieu_sinistre: string | null; vitrage: string | null }>(`dossiers?id=eq.${v.dossier}&select=client_prenom,client_nom,rdv_commune,lieu_sinistre,vitrage`))[0]
          const debut = new Date(v.debut)
          const r = d ? await prevenirTech(v.contact, v.dossier, texteConfirmee(resumeDe(d), debut), (lien) => smsTechnicien('confirmee', { lien, resume: resumeDe(d), debut }), (lien, i, prenom) => mailConfirmeeTech({ baseUrl: base, prenom, lien, i: { ...i, quand: quandFr(debut) } })) : { push: 0, sms: false }
          const loc = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(debut)
          await fetch(`${url}/rest/v1/dossiers?id=eq.${v.dossier}`, { method: 'PATCH', headers: H, body: JSON.stringify({ tech_rdv_notifie: loc.slice(0, 16), heure_fin_intervention: null, ...SANS_SUSPENSION }) })
          await annulerMoteurOuvert(v.dossier)
          return json(200, { ok: true, statut: v.statut, quand: quandFr(debut), push: r.push, sms: r.sms, email: r.email })
        }
        if (b.action === 'crm_fixer') {   // 26/11/2026 : le bureau fixe lui-même la date d'après le planning du technicien → confirmée d'office
          const id = uuid('dossier'); if (!id) return json(400, { error: 'Requête invalide.' })
          const jour = typeof b.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : '', h = typeof b.heure === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(b.heure) ? b.heure : ''
          if (!jour || !h) return json(400, { error: 'Choisissez un jour et une heure.' })
          const debut = parisVersDate(jour, h); if (!debut || debut.getTime() < Date.now() - 3600_000) return json(400, { error: 'Cette date est déjà passée.' })
          const d = (await get<{ tech_contact_id: string | null; tech_envoye_at: string | null; calibrage_reponse: string | null; client_prenom: string | null; client_nom: string | null; rdv_commune: string | null; lieu_sinistre: string | null; vitrage: string | null }>(`dossiers?id=eq.${id}&purged_at=is.null&select=tech_contact_id,tech_envoye_at,calibrage_reponse,client_prenom,client_nom,rdv_commune,lieu_sinistre,vitrage`))[0]
          if (!d) return json(404, { error: 'Dossier introuvable.' })
          // 15/12/2026 : « Horaire fixe » (la cliente impose son heure) : sans technicien, celui par défaut (comme « Lancer la recherche »)
          const regF = await reglagesRdv()
          const defautOkF = !regF.defaut_jusqua || new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()) <= regF.defaut_jusqua
          if (!d.tech_contact_id && b.horaire_fixe && defautOkF && regF.tech_defaut) {
            const t = await contactDe(regF.tech_defaut)
            if (t) {
              await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ tech_contact_id: t.id, tech_envoye_at: new Date().toISOString(), calibrage_requis: d.calibrage_reponse === 'oui' }) })
              if (!(await get<{ contact_id: string }>(`tech_acces?contact_id=eq.${t.id}&select=contact_id`))[0]) await nouveauLien(t)
              await evenement(id, 'tech_envoye', null, nomContact(t))
              d.tech_contact_id = t.id
            }
          }
          if (!d.tech_contact_id) return json(404, { error: 'Envoyez d’abord le dossier à un technicien.' })
          // les dates proposées par le technicien sont annulées, Y COMPRIS celle validée avant (01/12/2026 : sinon l'ancien créneau
          // « validé », ex. jeudi 11 h 30, restait affiché dans le CRM alors que le rendez-vous était passé à 15 h)
          await fetch(`${url}/rest/v1/tech_creneaux?dossier_id=eq.${id}&annule_at=is.null`, { method: 'PATCH', headers: H, body: JSON.stringify({ annule_at: new Date().toISOString() }) })
          const p = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ date_intervention: jour, heure_intervention: `${h}:00`, heure_fin_intervention: null, tech_demande: null, tech_rdv_notifie: `${jour} ${h}`, ...SANS_SUSPENSION }) })
          if (!p.ok) return json(502, { error: 'Date non enregistrée. Réessayez.' })
          await annulerMoteurOuvert(id)
          let statut = ''
          try { statut = String(await rpc('tech_avancer', { p_dossier: id, p_statut: 'Planifié' }) ?? '') } catch { /* statut inchangé (plaque manquante…) */ }
          await fetch(`${url}/rest/v1/audit_log`, { method: 'POST', headers: H, body: JSON.stringify({ dossier_id: id, action: 'tech_date_fixee_bureau', details: { debut: debut.toISOString() } }) }).catch(() => undefined)
          const r = await prevenirTech(d.tech_contact_id, id, texteConfirmee(resumeDe(d), debut), (lien) => smsTechnicien('confirmee', { lien, resume: resumeDe(d), debut }), (lien, i, prenom) => mailConfirmeeTech({ baseUrl: base, prenom, lien, i: { ...i, quand: quandFr(debut) } }))
          // 15/12/2026 : avec calibrage, l'heure du calibreur = fin de pose + tampon (à lui confirmer par WhatsApp) ; mission créée au besoin
          let calib: string | null = null
          if (d.calibrage_reponse === 'oui') {
            const cal = debutCalibrage(debut, regF.duree_pose_min, regF.tampon_calib_min)
            calib = cal.toISOString()
            await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ heure_fin_intervention: `${paris(debutCalibrage(debut, regF.duree_pose_min)).heure}:00` }) }).catch(() => undefined)
            const mF = await missionDe(id)
            if (mF) await fetch(`${url}/rest/v1/cal_missions?id=eq.${mF.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ prevu_at: calib }) }).catch(() => undefined)
            else if (b.horaire_fixe && defautOkF && regF.calib_defaut) {
              const c = await contactDe(regF.calib_defaut)
              if (c) {
                await fetch(`${url}/rest/v1/cal_missions`, { method: 'POST', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ dossier_id: id, contact_id: c.id, prevu_at: calib, pris_par: nomContact(c).slice(0, 40), pris_at: new Date().toISOString() }) }).catch(() => undefined)
                await evenement(id, 'calibrage', null, `Envoyé à ${nomContact(c)} (calibrage ${quandFr(cal)}, à confirmer par WhatsApp)`)
              }
            }
          }
          return json(200, { ok: true, statut, quand: quandFr(debut), calib, push: r.push, sms: r.sms, email: r.email })
        }
        // 01/12/2026 (SQL 133) : pose suspendue avec la raison → rendez-vous libéré, technicien prévenu (notification + e-mail)
        if (b.action === 'crm_suspendre') {
          const id = uuid('dossier'); if (!id) return json(400, { error: 'Requête invalide.' })
          if (!estRaisonSuspension(b.raison)) return json(400, { error: 'Choisissez la raison.' })
          const note = typeof b.note === 'string' ? b.note.replace(/\s+/g, ' ').trim().slice(0, 300) : ''
          if (b.raison === 'autre' && !note) return json(400, { error: 'Précisez la raison.' })
          const d = (await get<{ tech_contact_id: string | null; date_intervention: string | null; heure_intervention: string | null; etape_bureau: string | null; client_prenom: string | null; client_nom: string | null; rdv_commune: string | null; lieu_sinistre: string | null; vitrage: string | null }>(`dossiers?id=eq.${id}&purged_at=is.null&select=tech_contact_id,date_intervention,heure_intervention,etape_bureau,client_prenom,client_nom,rdv_commune,lieu_sinistre,vitrage`))[0]
          if (!d) return json(404, { error: 'Dossier introuvable.' })
          const avant = d.date_intervention ? parisVersDate(d.date_intervention.slice(0, 10), (d.heure_intervention ?? '09:00').slice(0, 5)) : null
          const rdvTxt = avant ? quandFr(avant) : null
          const raison = RAISONS_SUSPENSION[b.raison]
          // e-mail au technicien AVANT d'effacer la date (la fiche du mail montre encore le rendez-vous annulé)
          const r = d.tech_contact_id
            ? await prevenirTech(d.tech_contact_id, id, { titre: '⏸ Pose suspendue', corps: `${resumeDe(d).client ?? 'Votre client'} : ${raison}${note ? ` (${note})` : ''}${rdvTxt ? `. Rendez-vous du ${rdvTxt} annulé.` : ''}` },
              () => '', (lien, i, prenom) => mailSuspendueTech({ baseUrl: base, prenom, lien, i, raison: raison.toLowerCase(), note, rdv: rdvTxt }))
            : { push: 0, sms: false, email: false }
          await fetch(`${url}/rest/v1/tech_creneaux?dossier_id=eq.${id}&annule_at=is.null`, { method: 'PATCH', headers: H, body: JSON.stringify({ annule_at: new Date().toISOString() }) })
          // 10/12/2026 (audit) : le calibreur aussi est prévenu (notification + e-mail, jamais de SMS) et l'heure de son calibrage est libérée
          // (sinon il se déplaçait pour rien et recevait « Rapport de calibrage » 15 min après)
          const mC = await missionDe(id)
          if (mC) {
            const rdvC = mC.prevu_at ? quandFr(new Date(mC.prevu_at)) : null
            await prevenirTech(mC.contact_id, id, { titre: '⏸ Calibrage suspendu', corps: `${resumeDe(d).client ?? 'Le véhicule'} : la pose est suspendue${rdvC ? `. Calibrage du ${rdvC} annulé : ne vous déplacez pas.` : '.'}` },
              () => '', (lien, i, prenom) => mailSuspendueTech({ baseUrl: base, prenom, lien, i, raison: raison.toLowerCase(), note, rdv: rdvC })).catch(() => undefined)
            await fetch(`${url}/rest/v1/cal_missions?id=eq.${mC.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ prevu_at: null, confirme_at: null, confirme_par: null, rappel_at: null }) })
          }
          const etape = ['intervention_en_cours', 'intervention_terminee'].includes(d.etape_bureau ?? '') ? { etape_bureau: 'intervention' } : {}
          const p = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ pose_suspendue_at: new Date().toISOString(), pose_suspendue_raison: b.raison, pose_suspendue_note: note || null, ...(rdvTxt ? { pose_suspendue_rdv: rdvTxt } : {}),
            // 02/12/2026 (SQL 138) : la date prévue est gardée pour l'agenda (« prévue mais suspendue ») et l'alerte de la veille ; une re-suspension garde la date d'origine
            ...(d.date_intervention ? { pose_suspendue_date: d.date_intervention.slice(0, 10), pose_suspendue_heure: d.heure_intervention ?? null, pose_suspendue_alerte: null } : {}),
            date_intervention: null, heure_intervention: null, tech_rdv_notifie: null, tech_demande: null, ...etape }) })
          if (!p.ok) return json(502, { error: 'Suspension non enregistrée. Réessayez.' })
          await fetch(`${url}/rest/v1/audit_log`, { method: 'POST', headers: H, body: JSON.stringify({ dossier_id: id, action: 'pose_suspendue', details: { raison: b.raison, note: note || null, rdv: rdvTxt } }) }).catch(() => undefined)
          await evenement(id, 'pose', rdvTxt, `Pose suspendue : ${raison}${note ? ` (${note})` : ''}`)
          return json(200, { ok: true, push: r.push, email: r.email, tech: !!d.tech_contact_id })
        }
        // 01/12/2026 (SQL 135) : appel à facturation → le technicien reçoit « Vous pouvez nous facturer ce client » (notification + e-mail).
        // 10/12/2026 (SQL 154) : montant attendu + mentions, UNE seule fois par pose (sinon l'envoi automatique et le bouton feraient doublon).
        // 15/12/2026 : lecture IA d'une facture du technicien (n°, total), à la demande du CRM (facture déposée par le bureau, ou relire)
        if (b.action === 'crm_facture_lire') {
          const fid = uuid('facture'); if (!fid) return json(400, { error: 'Requête invalide.' })
          if (!(await hit(`facture-lire:${fid}`, 5, 3600))) return json(429, { error: 'Trop d’essais cette heure-ci.' })
          const r = await lireFactureTech(fid)
          return json(200, r)
        }
        // 15/12/2026 : facture du technicien marquée « Payée » au CRM → le technicien est prévenu (notification + e-mail), une seule fois par facture
        if (b.action === 'crm_facture_payee') {
          const fid = uuid('facture'); if (!fid) return json(400, { error: 'Requête invalide.' })
          const f = (await get<{ id: string; contact_id: string; numero: string | null; payee_le: string | null; paye_montant: number | null; montant: number | null; payee_prevenu_at: string | null }>(`tech_factures?id=eq.${fid}&select=id,contact_id,numero,payee_le,paye_montant,montant,payee_prevenu_at`))[0]
          if (!f?.payee_le) return json(409, { error: 'Facture pas encore marquée payée.' })
          if (f.payee_prevenu_at) return json(200, { ok: true, deja: true })
          const pose = (await get<{ dossier_id: string }>(`tech_poses?facture_id=eq.${fid}&select=dossier_id&limit=1`))[0]
          const d = pose ? (await get<{ id: string; plaque: string | null; numero: string | null; client_nom: string | null; client_prenom: string | null }>(`dossiers?id=eq.${pose.dossier_id}&select=id,plaque,numero,client_nom,client_prenom`))[0] : undefined
          const ref = referenceVirement({ facture: f.numero, plaque: d?.plaque, numero: d?.numero, client: d ? [d.client_nom?.toUpperCase(), d.client_prenom].filter(Boolean).join(' ') : null })
          const montant = Number(f.paye_montant ?? f.montant ?? 0)
          const jour = new Date(`${f.payee_le}T12:00:00Z`).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'long' })
          const titre = '✅ Votre facture est payée', corps = `Virement de ${montant.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} € fait le ${jour}. Référence : ${ref}.`
          const r = d ? await prevenirTech(f.contact_id, d.id, { titre, corps }, () => '', (lien, _i, prenom) => mailFacturePayeeTech({ baseUrl: base, prenom, lien: lien.replace(/\?id=.*$/, ''), corps, ref })).catch(() => null) : null
          await fetch(`${url}/rest/v1/tech_factures?id=eq.${fid}`, { method: 'PATCH', headers: H, body: JSON.stringify({ payee_prevenu_at: new Date().toISOString() }) }).catch(() => undefined)
          if (d) await evenement(d.id, 'technicien', null, `facture du technicien payée (${montant} €) : technicien prévenu`).catch(() => undefined)
          return json(200, { ok: true, push: r?.push ?? 0, email: !!r?.email })
        }
        if (b.action === 'crm_facturer') {
          const id = uuid('dossier'); if (!id) return json(400, { error: 'Requête invalide.' })
          if (!(await hit(`facturer:${id}`, 3, 3600))) return json(429, { error: 'Trop d’essais cette heure-ci.' })
          const r = await appelFacturation(id, 'bureau')
          return r.ok ? json(200, r) : json(r.status, { error: r.error })
        }
        // Lever la suspension. 02/12/2026 (demande du propriétaire) : la pose revient À SA DATE PRÉVUE (si elle n'est pas passée),
        // réapparaît dans le planning, et le technicien est prévenu (notification + e-mail). Date passée : suspension levée, date à refixer.
        if (b.action === 'crm_reprendre') {
          const id = uuid('dossier'); if (!id) return json(400, { error: 'Requête invalide.' })
          const d = (await get<{ tech_contact_id: string | null; pose_suspendue_date: string | null; pose_suspendue_heure: string | null; client_prenom: string | null; client_nom: string | null; rdv_commune: string | null; lieu_sinistre: string | null; vitrage: string | null }>(`dossiers?id=eq.${id}&purged_at=is.null&select=tech_contact_id,pose_suspendue_date,pose_suspendue_heure,client_prenom,client_nom,rdv_commune,lieu_sinistre,vitrage`))[0]
          if (!d) return json(404, { error: 'Dossier introuvable.' })
          const jour = d.pose_suspendue_date?.slice(0, 10) ?? '', h = (d.pose_suspendue_heure ?? '').slice(0, 5)
          const debut = jour && h ? parisVersDate(jour, h) : null
          const remise = !!debut && debut.getTime() > Date.now() - 3600_000
          const p = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ ...SANS_SUSPENSION,
            ...(remise ? { date_intervention: jour, heure_intervention: `${h}:00`, tech_demande: null, tech_rdv_notifie: `${jour} ${h}` } : {}) }) })
          if (!p.ok) return json(502, { error: 'Impossible. Réessayez.' })
          let statut = ''
          if (remise) { try { statut = String(await rpc('tech_avancer', { p_dossier: id, p_statut: 'Planifié' }) ?? '') } catch { /* statut inchangé */ } }
          await fetch(`${url}/rest/v1/audit_log`, { method: 'POST', headers: H, body: JSON.stringify({ dossier_id: id, action: 'pose_reprise', details: { remise: remise ? debut!.toISOString() : null } }) }).catch(() => undefined)
          await evenement(id, 'pose', remise ? quandFr(debut!) : null, remise ? `Suspension levée : pose remise au ${quandFr(debut!)}` : 'Suspension de la pose levée')
          let r: { push: number; sms: boolean; email?: boolean } = { push: 0, sms: false, email: false }
          if (d.tech_contact_id) {
            if (remise) {
              const t = texteConfirmee(resumeDe(d), debut!)
              r = await prevenirTech(d.tech_contact_id, id, { titre: `▶️ Pose maintenue : ${quandFr(debut!)}`, corps: `La suspension est levée. ${t.corps}` }, () => '',
                (lien, i, prenom) => mailConfirmeeTech({ baseUrl: base, prenom, lien, i: { ...i, quand: quandFr(debut!) } }))
            } else {
              r = await prevenirTech(d.tech_contact_id, id, { titre: '▶️ Pose reprise', corps: `${resumeDe(d).client ?? 'Votre client'} : la suspension est levée. Une nouvelle date va être fixée.` }, () => '')
            }
          }
          return json(200, { ok: true, statut, remise: remise ? quandFr(debut!) : null, tech: !!d.tech_contact_id, push: r.push, email: r.email ?? false })
        }
        // 01/12/2026 : le bureau déclare la pose terminée → « Terminée » dans l'app du technicien, statut Posé, étape « Intervention terminée »
        if (b.action === 'crm_terminer') {
          const id = uuid('dossier'); if (!id) return json(400, { error: 'Requête invalide.' })
          const d = (await get<{ statut: string | null; etape_bureau: string | null }>(`dossiers?id=eq.${id}&purged_at=is.null&select=statut,etape_bureau`))[0]
          if (!d) return json(404, { error: 'Dossier introuvable.' })
          if (d.statut === 'Annulé') return json(409, { error: 'Dossier annulé.' })
          await fetch(`${url}/rest/v1/tech_creneaux?dossier_id=eq.${id}&annule_at=is.null&choisi_at=is.null`, { method: 'PATCH', headers: H, body: JSON.stringify({ annule_at: new Date().toISOString() }) })
          const etape = ['intervention_terminee', 'attente_facturation', 'termine_paye'].includes(d.etape_bureau ?? '') ? {} : { etape_bureau: 'intervention_terminee' }
          // acquis + plus de rappel « remerciement à envoyer » (le remerciement part juste après, sur ce clic)
          const p = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ ...SANS_SUSPENSION, ...etape, tech_demande: null, merci_a_envoyer: false }) })
          if (!p.ok) return json(502, { error: 'Impossible. Réessayez.' })
          await fetch(`${url}/rest/v1/dossiers?id=eq.${id}&acquis_at=is.null`, { method: 'PATCH', headers: H, body: JSON.stringify({ acquis_at: new Date().toISOString() }) })
          await fetch(`${url}/rest/v1/dossiers?id=eq.${id}&tech_done_at=is.null`, { method: 'PATCH', headers: H, body: JSON.stringify({ tech_done_at: new Date().toISOString() }) })
          let statut = ''
          try { statut = String(await rpc('tech_avancer', { p_dossier: id, p_statut: 'Posé' }) ?? '') } catch { /* statut inchangé (plaque manquante…) */ }
          // 01/12/2026 (SQL 134) : bouton = client ACQUIS (s'il ne l'était pas déjà) + remerciement e-mail + SMS, cadeau rappelé, lien avis Google
          const c = (await get<ClientMsg & { merci_envoye_at: string | null; cadeau_id: string | null }>(`dossiers?id=eq.${id}&select=client_prenom,client_nom,client_telephone,client_email,merci_envoye_at,cadeau_id`))[0]
          let merci: { sms: boolean; email: boolean } | null = null
          if (c && !c.merci_envoye_at) {
            const cadeau = cadeauDe(c.cadeau_id) ?? null, avis = env('GOOGLE_AVIS_URL').trim() || AVIS_GOOGLE
            merci = await prevenirClient(id, c, smsMerci({ prenom: c.client_prenom, cadeau, avis }), mailMerci({ baseUrl: base, prenom: c.client_prenom, cadeau, avis }), 'merci-pose')
            if (merci.sms || merci.email) await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ merci_envoye_at: new Date().toISOString(), merci_a_envoyer: false }) })
          }
          await fetch(`${url}/rest/v1/audit_log`, { method: 'POST', headers: H, body: JSON.stringify({ dossier_id: id, action: 'pose_terminee_bureau', details: { merci } }) }).catch(() => undefined)
          await evenement(id, 'pose', null, `Pose terminée : client acquis${merci ? ` · remerciement ${[merci.sms ? 'SMS' : '', merci.email ? 'e-mail' : ''].filter(Boolean).join(' + ') || 'non envoyé'}` : ''}`)
          return json(200, { ok: true, statut, merci })
        }
        // 01/12/2026 (SQL 134) : cadeau choisi avec le client (saisie ou bureau) → enregistré + confirmation e-mail + SMS au client
        if (b.action === 'crm_cadeau') {
          const id = uuid('dossier'); if (!id) return json(400, { error: 'Requête invalide.' })
          const par = typeof b.par === 'string' ? b.par.replace(/\s+/g, ' ').trim().slice(0, 60) : ''
          if (b.cadeau === null || b.cadeau === '') {
            const p = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ cadeau_id: null, cadeau_nom: null, cadeau_type: null, cadeau_valeur: null, cadeau_choisi_at: null, cadeau_choisi_par: null }) })
            return p.ok ? json(200, { ok: true }) : json(502, { error: 'Impossible. Réessayez.' })
          }
          const k: CadeauChoix | undefined = cadeauDe(b.cadeau)
          if (!k) return json(400, { error: 'Choisissez un cadeau.' })
          if (!(await hit(`cadeau:${id}`, 5, 3600))) return json(429, { error: 'Trop de changements de cadeau cette heure-ci. Réessayez plus tard.' })
          const d = (await get<ClientMsg & { statut: string | null; etape_bureau: string | null; tech_done_at: string | null; acquis_at: string | null; date_intervention: string | null; heure_intervention: string | null }>(`dossiers?id=eq.${id}&purged_at=is.null&select=client_prenom,client_nom,client_telephone,client_email,statut,etape_bureau,tech_done_at,acquis_at,date_intervention,heure_intervention`))[0]
          if (!d) return json(404, { error: 'Dossier introuvable.' })
          if (d.statut === 'Annulé') return json(409, { error: 'Dossier annulé.' })
          const p = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ cadeau_id: k.id, cadeau_nom: k.nom, cadeau_type: k.type, cadeau_valeur: k.valeur, cadeau_choisi_at: new Date().toISOString(), cadeau_choisi_par: par || null }) })
          if (!p.ok) return json(502, { error: 'Cadeau non enregistré. Réessayez.' })
          // 02/12/2026 : la personne a répondu « l'intervention est-elle déjà faite ? » ; sinon, ce que dit le dossier
          const fait = typeof b.fait === 'boolean' ? b.fait : !!d.acquis_at || poseFaite(d)
          const t = d.date_intervention ? parisVersDate(d.date_intervention.slice(0, 10), (d.heure_intervention ?? '09:00').slice(0, 5)) : null
          const quand = t && t.getTime() > Date.now() ? quandFr(t) : null
          const r = await prevenirClient(id, d, smsCadeau({ prenom: d.client_prenom, cadeau: k, quand, fait }), mailCadeau({ baseUrl: base, prenom: d.client_prenom, cadeau: k, quand, fait }), 'cadeau-client')
          if (r.sms || r.email) await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ cadeau_annonce_at: new Date().toISOString() }) })
          await fetch(`${url}/rest/v1/audit_log`, { method: 'POST', headers: H, body: JSON.stringify({ dossier_id: id, action: 'cadeau_choisi', details: { cadeau: k.id, par: par || null, sms: r.sms, email: r.email } }) }).catch(() => undefined)
          await evenement(id, 'cadeau', null, `Cadeau : ${k.nom}${par ? ` (${par})` : ''} · client prévenu ${[r.sms ? 'SMS' : '', r.email ? 'e-mail' : ''].filter(Boolean).join(' + ') || 'non (ni portable ni e-mail valide)'}`)
          return json(200, { ok: true, sms: r.sms, email: r.email, cadeau: k.nom })
        }
        if (b.action === 'crm_redemander') {
          const id = uuid('dossier'); if (!id) return json(400, { error: 'Requête invalide.' })
          const note = (typeof b.note === 'string' ? b.note.replace(/\s+/g, ' ').trim().slice(0, 250) : '') || 'Le client n’est pas disponible à ces dates. Proposez-en d’autres.'
          const d = (await get<{ tech_contact_id: string | null; date_intervention: string | null; client_prenom: string | null; client_nom: string | null; rdv_commune: string | null; lieu_sinistre: string | null; vitrage: string | null }>(`dossiers?id=eq.${id}&purged_at=is.null&select=tech_contact_id,date_intervention,client_prenom,client_nom,rdv_commune,lieu_sinistre,vitrage`))[0]
          if (!d?.tech_contact_id) return json(404, { error: 'Aucun technicien sur ce dossier.' })
          if (d.date_intervention) return json(409, { error: 'Une date est déjà fixée : changez-la dans « Rendez-vous ».' })
          await fetch(`${url}/rest/v1/tech_creneaux?dossier_id=eq.${id}&annule_at=is.null&choisi_at=is.null`, { method: 'PATCH', headers: H, body: JSON.stringify({ annule_at: new Date().toISOString() }) })
          await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ tech_demande: note }) })
          const r = await prevenirTech(d.tech_contact_id, id, texteRedemande(resumeDe(d), note), (lien) => smsTechnicien('redemande', { lien, resume: resumeDe(d) }), (lien, i, prenom) => mailAutresDatesTech({ baseUrl: base, prenom, lien, i: { ...i, quand: null }, note }))
          return json(200, { ok: true, push: r.push, sms: r.sms, email: r.email })
        }
        if (b.action === 'crm_messagerie') {   // ouvrir (ou fermer) la conversation du dossier au technicien
          const id = uuid('dossier'); if (!id) return json(400, { error: 'Requête invalide.' })
          const ouvrir = b.ouvrir !== false
          const d = (await get<{ tech_contact_id: string | null; tech_messagerie_at: string | null; client_prenom: string | null; client_nom: string | null; rdv_commune: string | null; lieu_sinistre: string | null; vitrage: string | null }>(`dossiers?id=eq.${id}&purged_at=is.null&select=tech_contact_id,tech_messagerie_at,client_prenom,client_nom,rdv_commune,lieu_sinistre,vitrage`))[0]
          if (!d?.tech_contact_id) return json(404, { error: 'Envoyez d’abord le dossier à un technicien (onglet Infos).' })
          const p = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ tech_messagerie_at: ouvrir ? (d.tech_messagerie_at ?? new Date().toISOString()) : null }) })
          if (!p.ok) return json(502, { error: 'Impossible. Réessayez.' })
          if (!ouvrir) return json(200, { ok: true })
          const r = await prevenirTech(d.tech_contact_id, id, { titre: 'Message du bureau', corps: `${resumeDe(d).client ?? 'Un dossier'} : le bureau vous écrit. Répondez dans l’app.` }, (lien) => `Eco Habitat : le bureau vous a ecrit sur un dossier. Repondez ici : ${lien}`, (lien, i, prenom) => mailMessageTech({ baseUrl: base, prenom, lien, i }))
          return json(200, { ok: true, push: r.push, sms: r.sms, email: r.email })
        }
        if (b.action === 'crm_message_notif') {   // l'équipe a écrit : notification + e-mail au technicien et/ou au calibreur (10/12/2026 : selon « pour », SQL 155)
          const id = uuid('dossier'); if (!id) return json(400, { error: 'Requête invalide.' })
          // anciens appels (sans « pour ») : le technicien, comme avant
          const pour = typeof b.pour === 'string' ? b.pour : 'technicien'
          // 10/12/2026 (audit, SQL 156) : marqués « destinataire prévenu » (sinon la tâche planifiée les rattraperait une minute plus tard)
          if (['technicien', 'calibreur', 'tous'].includes(pour)) await fetch(`${url}/rest/v1/dossier_messages?dossier_id=eq.${id}&pour=eq.${pour}&dest_prevenu_at=is.null&envoyer_at=is.null`, { method: 'PATCH', headers: H, body: JSON.stringify({ dest_prevenu_at: new Date().toISOString() }) }).catch(() => undefined)
          const r = await notifierMessage(id, pour)
          return json(200, { ok: true, push: r.push, email: r.email })
        }
        // ===== Moteur de rendez-vous (SQL 148) =====
        if (b.action === 'crm_rdv_lancer') {   // souhaits de la cliente → technicien (et calibreur) par défaut → questions
          const id = uuid('dossier'); if (!id) return json(400, { error: 'Requête invalide.' })
          const d = (await get<{ calibrage_reponse: string | null; tech_contact_id: string | null; tech_envoye_at: string | null; plaque: string | null; client_prenom: string | null; client_nom: string | null; rdv_commune: string | null; lieu_sinistre: string | null; vitrage: string | null; statut: string | null; etape_bureau: string | null; tech_done_at: string | null }>(`dossiers?id=eq.${id}&purged_at=is.null&select=calibrage_reponse,tech_contact_id,tech_envoye_at,plaque,client_prenom,client_nom,rdv_commune,lieu_sinistre,vitrage,statut,etape_bureau,tech_done_at`))[0]
          if (!d) return json(404, { error: 'Dossier introuvable.' })
          if (blocageTech(d)) return json(409, { error: blocageTech(d)! })
          if (d.calibrage_reponse !== 'oui' && d.calibrage_reponse !== 'non') return json(400, { error: 'Répondez d’abord : ce dossier nécessite-t-il un calibrage ?' })
          const calibrage = d.calibrage_reponse === 'oui'
          const reg = await reglagesRdv()
          const auj = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
          const defautOk = !reg.defaut_jusqua || auj <= reg.defaut_jusqua
          const souhaits = (Array.isArray(b.souhaits) ? b.souhaits : []).slice(0, 5).map((x) => {
            const o = (x ?? {}) as Record<string, unknown>, jour = typeof o.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.date) ? o.date : '', h = heureSouhait(typeof o.moment === 'string' ? o.moment : '')
            return jour && h ? parisVersDate(jour, h) : null
          }).filter((x): x is Date => !!x && x.getTime() > Date.now() + 3600_000)
          if (!souhaits.length) return json(400, { error: 'Notez au moins un souhait de la cliente (jour et moment), dans le futur.' })
          // technicien : celui du dossier, sinon celui par défaut (règle du propriétaire, jusqu'à la date prévue)
          const techId = d.tech_contact_id ?? (defautOk ? reg.tech_defaut : null)
          if (!techId) return json(400, { error: 'Aucun technicien : choisissez-en un (Envoyer au technicien).' })
          if (!d.tech_contact_id || !d.tech_envoye_at) {
            const t = await contactDe(techId); if (!t) return json(400, { error: 'Technicien par défaut introuvable.' })
            await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ tech_contact_id: t.id, tech_envoye_at: new Date().toISOString(), calibrage_requis: calibrage }) })
            if (!(await get<{ contact_id: string }>(`tech_acces?contact_id=eq.${t.id}&select=contact_id`))[0]) await nouveauLien(t)
            await evenement(id, 'tech_envoye', null, nomContact(t))
          }
          // calibreur : celui du dossier, sinon celui par défaut ; nouvelle intervention → notification + e-mail + UN SMS « nouveau client »
          // (seule exception validée le 02/12/2026 ; 10/12/2026 : le lien part par e-mail seulement, plus de 2e SMS)
          if (calibrage && !(await missionDe(id))) {
            const cId = defautOk ? reg.calib_defaut : null
            const c = cId ? await contactDe(cId) : undefined
            if (!c) return json(400, { error: 'Aucun calibreur par défaut : envoyez d’abord le véhicule à un calibreur.' })
            const ins = await fetch(`${url}/rest/v1/cal_missions`, { method: 'POST', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ dossier_id: id, contact_id: c.id, prevu_at: null, pris_par: nomContact(c).slice(0, 40), pris_at: new Date().toISOString() }) })
            if (!ins.ok) return json(502, { error: 'Calibreur non prévenu. Réessayez.' })
            if (!(await get<{ contact_id: string }>(`tech_acces?contact_id=eq.${c.id}&select=contact_id`))[0]) await nouveauLien(c)
            const lienC = await lienDe(c.id), cfgS = smsConfig(env), telC = normalizePhone(c.telephone)
            if (!reg.calib_whatsapp && lienC && cfgS && telC) await sendAllMySms(cfgS, telC, smsCalibreur('nouvelle', { lien: `${lienC}?id=${id}`, quand: null, plaque: d.plaque })).catch(() => false)
            await evenement(id, 'calibrage', null, `Envoyé à ${nomContact(c)} (dates à convenir)`)
          }
          const cs0 = await creneauxDe(id)
          for (const deb of souhaits) if (!cs0.some((c) => Date.parse(c.debut_pose) === deb.getTime())) await ajouterCreneau(id, deb, reg.duree_pose_min, calibrage, 'client', { client_ok: true }, reg.tampon_calib_min)
          await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ rdv_moteur_at: new Date().toISOString(), rdv_moteur_alerte_at: null }) })
          await avancerMoteur(id)
          return json(200, { ok: true, calibrage })
        }
        if (b.action === 'crm_rdv_ajouter') {   // le bureau ajoute un créneau (par ex. après un échange avec la cliente)
          const id = uuid('dossier'); if (!id) return json(400, { error: 'Requête invalide.' })
          // 15/12/2026 : « heure_calib » = l'horaire donné par le calibreur (WhatsApp) ; la pose est calculée à rebours (durée de pose + tampon)
          const jour = typeof b.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : '', h = heureSouhait(typeof b.heure === 'string' ? b.heure : '')
          const hCal = heureSouhait(typeof b.heure_calib === 'string' ? b.heure_calib : '')
          const d = (await get<{ calibrage_reponse: string | null }>(`dossiers?id=eq.${id}&select=calibrage_reponse`))[0]
          if (d?.calibrage_reponse !== 'oui' && d?.calibrage_reponse !== 'non') return json(400, { error: 'Répondez d’abord : calibrage oui ou non ?' })
          const reg = await reglagesRdv()
          if (hCal && d.calibrage_reponse !== 'oui') return json(400, { error: 'Ce dossier n’a pas de calibrage.' })
          const cal = jour && hCal ? parisVersDate(jour, hCal) : null
          const deb = cal ? debutPosePourCalib(cal, reg.duree_pose_min, reg.tampon_calib_min) : jour && h ? parisVersDate(jour, h) : null
          if (!deb || deb.getTime() < Date.now() + 3600_000) return json(400, { error: hCal ? 'Avec cet horaire de calibrage, la pose commencerait dans moins d’une heure (ou est passée).' : 'Choisissez un jour et une heure de pose à venir.' })
          await ajouterCreneau(id, deb, reg.duree_pose_min, d.calibrage_reponse === 'oui', hCal ? 'calibreur' : 'bureau', { client_ok: b.client === true ? true : null, ...(hCal ? { calib_ok: true } : {}) }, reg.tampon_calib_min)
          if (hCal) await evenement(id, 'calibrage', null, `Horaire du calibreur saisi (WhatsApp) : calibrage ${quandFr(cal!)}`)
          await avancerMoteur(id)
          return json(200, { ok: true })
        }
        if (b.action === 'crm_rdv_client' || b.action === 'crm_rdv_annuler' || b.action === 'crm_rdv_calib') {   // la cliente (ou le calibreur, réponse WhatsApp) est d'accord ou non ; créneau retiré
          const cid = uuid('creneau'); if (!cid) return json(400, { error: 'Requête invalide.' })
          const c = (await get<{ dossier_id: string; calibrage: boolean }>(`rdv_creneaux?id=eq.${cid}&select=dossier_id,calibrage`))[0]; if (!c) return json(404, { error: 'Créneau introuvable.' })
          if (b.action === 'crm_rdv_calib' && !c.calibrage) return json(400, { error: 'Pas de calibrage sur ce créneau.' })
          const rep = b.ok === true ? true : b.ok === false ? false : null, le = new Date().toISOString()
          const patch = b.action === 'crm_rdv_annuler' ? { annule_at: le }
            : b.action === 'crm_rdv_calib' ? { calib_ok: rep, calib_rep_at: rep == null ? null : le, calib_rep_par: rep == null ? null : `${b.par === 'Saisie' ? 'Saisie' : 'Bureau'} (WhatsApp)` }
            : { client_ok: rep, client_rep_at: le }
          await fetch(`${url}/rest/v1/rdv_creneaux?id=eq.${cid}`, { method: 'PATCH', headers: H, body: JSON.stringify(patch) })
          await avancerMoteur(c.dossier_id)
          return json(200, { ok: true })
        }
        if (b.action === 'crm_rdv_relancer') {   // relance tout de suite ceux qui n'ont pas répondu
          const id = uuid('dossier'); if (!id) return json(400, { error: 'Requête invalide.' })
          await avancerMoteur(id, true, { forcer: true })   // 10/12/2026 : le bureau relance à la main (relance_at ignoré), une fois par clic
          return json(200, { ok: true })
        }
        if (b.action === 'crm_rdv_confirmer') {   // LE clic du bureau : c'est officiel (pose puis calibrage collés)
          const cid = uuid('creneau'); if (!cid) return json(400, { error: 'Requête invalide.' })
          const c = (await get<RC>(`rdv_creneaux?id=eq.${cid}&annule_at=is.null&confirme_at=is.null&select=${RC_CHAMPS}`))[0]
          if (!c) return json(404, { error: 'Créneau introuvable ou déjà traité.' })
          const e = etatCreneau(c)
          if (!e.accord) return json(409, { error: e.refuse ? 'Quelqu’un a dit non pour ce créneau.' : `Pas encore d’accord : il manque ${e.manquent.map((x) => (x === 'client' ? 'la cliente' : x === 'tech' ? 'le technicien' : 'le calibreur')).join(', ')}.` })
          if (Date.parse(c.debut_pose) < Date.now()) return json(409, { error: 'Ce créneau est déjà passé.' })
          const id = c.dossier_id, debut = new Date(c.debut_pose)
          const parQui = b.par === 'Saisie' ? 'Saisie' : 'Bureau'   // 10/12/2026 : la saisie confirme aussi (le CRM peut toujours)
          // 10/12/2026 : date et heures de Paris calculées par le moteur (pur, testé) : date AAAA-MM-JJ de Paris, heures 00-23
          // (avant : « hour12: false » pouvait donner « 24:00 » à minuit selon le moteur JS), fin de pose = début du calibrage
          const champs = champsRdvConfirme(c)
          const d = (await get<{ tech_contact_id: string | null; client_prenom: string | null; client_nom: string | null; rdv_commune: string | null; lieu_sinistre: string | null; vitrage: string | null; plaque: string | null }>(`dossiers?id=eq.${id}&select=tech_contact_id,client_prenom,client_nom,rdv_commune,lieu_sinistre,vitrage,plaque`))[0]
          if (!d?.tech_contact_id) return json(409, { error: 'Pas de technicien sur ce dossier.' })
          // 10/12/2026 (audit) : calibrage sans calibreur (retiré entre-temps) → jamais de confirmation où personne n'est prévenu pour le calibrage
          const m = c.calibrage ? await missionDe(id) : undefined
          if (c.calibrage && !m) return json(409, { error: 'Plus de calibreur sur ce dossier : envoyez d’abord le véhicule à un calibreur.' })
          // 10/12/2026 (audit) : RÉSERVATION d'abord, atomique. Deux « Confirmer » en même temps (CRM + saisie, ou requête renvoyée) ne confirment
          // plus deux créneaux ni n'envoient deux fois les messages : SQL 156 (verrou sur le dossier) confirme ce créneau et écarte les autres
          // d'un seul coup ; sans le SQL 156, mise à jour conditionnelle (le même créneau n'est confirmé qu'une fois). Le second reçoit 409.
          const now = new Date().toISOString()
          let reserve: 'ok' | 'pris' | 'absent' = 'absent'
          const rr = await fetch(`${url}/rest/v1/rpc/rdv_creneau_reserver`, { method: 'POST', headers: H, body: JSON.stringify({ p_creneau: cid, p_par: parQui, p_le: now }) })
          if (rr.ok) reserve = (await rr.json()) === true ? 'ok' : 'pris'
          else if (rr.status !== 404) return json(502, { error: 'Confirmation impossible. Réessayez.' })
          if (reserve === 'absent') {
            const w = await fetch(`${url}/rest/v1/rdv_creneaux?id=eq.${cid}&annule_at=is.null&confirme_at=is.null`, { method: 'PATCH', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify({ confirme_at: now, confirme_par: parQui }) })
            reserve = w.ok && ((await w.json()) as unknown[]).length ? 'ok' : 'pris'
            if (reserve === 'ok') await fetch(`${url}/rest/v1/rdv_creneaux?dossier_id=eq.${id}&id=neq.${cid}&annule_at=is.null&confirme_at=is.null`, { method: 'PATCH', headers: H, body: JSON.stringify({ annule_at: now }) })
          }
          if (reserve !== 'ok') return json(409, { error: 'Ce rendez-vous vient déjà d’être confirmé (ou ce créneau a été écarté) : rechargez.' })
          const p = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ ...champs, tech_demande: null, ...SANS_SUSPENSION }) })
          if (!p.ok) {   // on défait la réservation : rien n'est confirmé
            await fetch(`${url}/rest/v1/rdv_creneaux?id=eq.${cid}`, { method: 'PATCH', headers: H, body: JSON.stringify({ confirme_at: null, confirme_par: null }) }).catch(() => undefined)
            await fetch(`${url}/rest/v1/rdv_creneaux?dossier_id=eq.${id}&annule_at=eq.${encodeURIComponent(now)}`, { method: 'PATCH', headers: H, body: JSON.stringify({ annule_at: null }) }).catch(() => undefined)
            return json(502, { error: 'Date non enregistrée. Réessayez.' })
          }
          await fetch(`${url}/rest/v1/tech_creneaux?dossier_id=eq.${id}&annule_at=is.null`, { method: 'PATCH', headers: H, body: JSON.stringify({ annule_at: now }) })
          let statut = ''
          try { statut = String(await rpc('tech_avancer', { p_dossier: id, p_statut: 'Planifié' }) ?? '') } catch { /* statut inchangé */ }
          const rt = await prevenirTech(d.tech_contact_id, id, texteConfirmee(resumeDe(d), debut), (lien) => smsTechnicien('confirmee', { lien, resume: resumeDe(d), debut }), (lien, i, prenom) => mailConfirmeeTech({ baseUrl: base, prenom, lien, i: { ...i, quand: quandFr(debut) } }))
          let calib: { push: number; email?: boolean; sms: boolean } | null = null
          if (c.calibrage && m) {
            await fetch(`${url}/rest/v1/cal_missions?id=eq.${m.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ prevu_at: c.debut_calib, confirme_at: now, confirme_par: parQui }) })
            const quandC = quandFr(new Date(c.debut_calib!))
            // Notification + e-mail, et SMS au calibreur : exception validée par le propriétaire le 09/12/2026 (SMS « nouvelle intervention »
            // ET « calibrage confirmé »). L'audit du 10/12 l'avait retiré par erreur : remis.
            const r2 = await prevenirTech(m.contact_id, id, { titre: `✅ Calibrage confirmé : ${quandC}`, corps: [d.plaque, 'Toutes les infos du véhicule dans l’app'].filter(Boolean).join(' · ') }, () => '',
              (lien, i, prenom) => mailNouvelleCalibreur({ baseUrl: base, prenom, lien, i: { ...i, quand: quandC }, confirme: true })).catch(() => null)
            const lienC = await lienDe(m.contact_id), cc = await contactDe(m.contact_id), cfgS = smsConfig(env), telC = normalizePhone(cc?.telephone)
            const sms = !!(lienC && cfgS && telC) && await sendAllMySms(cfgS!, telC!, `Eco Habitat : calibrage CONFIRME le ${quandC}${d.plaque ? ` (${d.plaque})` : ''}. Details dans votre boite mail et votre app : ${lienC}?id=${id}`).catch(() => false)
            calib = { push: r2?.push ?? 0, email: r2?.email, sms }
          }
          await evenement(id, 'rdv', null, `📅 Rendez-vous CONFIRMÉ par ${parQui === 'Saisie' ? 'la saisie' : 'le bureau'} : ${libelle(c)}`)   // 10/12/2026 : la saisie confirme aussi
          return json(200, { ok: true, statut, quand: libelle(c), tech: { push: rt.push, email: rt.email }, calib })
        }
        if (b.action === 'crm_commande') {   // 09/12/2026 (SQL 147) : commande des pièces (VSF ou normale) ; le technicien confirmera la réception
          const id = uuid('dossier'); if (!id) return json(400, { error: 'Requête invalide.' })
          const type = b.type === 'vsf' || b.type === 'normale' ? b.type : null
          const p = await fetch(`${url}/rest/v1/dossiers?id=eq.${id}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify(type ? { commande_type: type, commande_at: new Date().toISOString(), pieces_recues_at: null, pieces_relance_le: null } : { commande_type: null, commande_at: null, pieces_recues_at: null, pieces_relance_le: null }) })
          const d = p.ok ? ((await p.json()) as { tech_contact_id: string | null; client_prenom: string | null; client_nom: string | null; rdv_commune: string | null; lieu_sinistre: string | null; vitrage: string | null }[])[0] : undefined
          if (!d) return json(502, { error: 'Enregistrement impossible. Réessayez.' })
          await evenement(id, 'technicien', null, type ? `Pièces commandées (${type === 'vsf' ? 'commande VSF' : 'commande Distrib/Breeze'})` : 'Commande des pièces annulée')
          let r: { push: number; email?: boolean } | null = null
          if (type && d.tech_contact_id) r = await prevenirTech(d.tech_contact_id, id, { titre: '📦 Pièces commandées', corps: `${resumeDe(d).client ?? 'Votre client'} : les pièces sont commandées. Dès réception, touchez « J’ai bien reçu les pièces » dans l’app.` }, () => '',
            (lien, i, prenom) => mailPiecesTech({ baseUrl: base, prenom, lien, i, relance: false })).catch(() => null)
          return json(200, { ok: true, push: r?.push ?? 0, email: r?.email ?? false })
        }
        if (b.action === 'crm_cal_envoyer') {   // envoyer le véhicule à une entreprise de calibrage (tous ses téléphones sont prévenus)
          const id = uuid('dossier'), c = uuid('contact') ? await contactDe(uuid('contact')) : undefined
          if (!id || !c || c.type !== 'Calibreur') return json(400, { error: 'Choisissez un calibreur.' })
          const d = (await get<{ date_intervention: string | null; heure_intervention: string | null; plaque: string | null; client_prenom: string | null; client_nom: string | null }>(`dossiers?id=eq.${id}&purged_at=is.null&select=date_intervention,heure_intervention,plaque,client_prenom,client_nom`))[0]
          if (!d) return json(404, { error: 'Dossier introuvable.' })
          // 02/12/2026 : le bureau choisit la date et l'heure du calibrage (sinon : celles de l'intervention)
          const jourC = typeof b.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : '', hC = typeof b.heure === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(b.heure) ? b.heure : ''
          if ((jourC && !hC) || (!jourC && hC)) return json(400, { error: 'Choisissez le jour et l’heure du calibrage.' })
          const prevu = jourC ? parisVersDate(jourC, hC) : d.date_intervention ? parisVersDate(d.date_intervention.slice(0, 10), (d.heure_intervention ?? '09:00').slice(0, 5)) : null
          if (jourC && (!prevu || prevu.getTime() < Date.now() - 3600_000)) return json(400, { error: 'Cette date de calibrage est déjà passée.' })
          // 10/12/2026 (audit) : autre calibreur (ou aucun avant) → les réponses de l'ancien sur les créneaux du moteur sont effacées, avec le jeton
          // des boutons de son e-mail (son lien ne marche plus) ; le nouveau est interrogé juste après
          const ancien = await missionDe(id)
          const changeC = ancien?.contact_id !== c.id
          await fetch(`${url}/rest/v1/cal_missions?dossier_id=eq.${id}&annule_at=is.null`, { method: 'PATCH', headers: H, body: JSON.stringify({ annule_at: new Date().toISOString() }) })
          if (changeC) await razMoteur(id, { ...RAZ_CALIB })
          // 09/12/2026 (SQL 147) : le calibreur confirme la date d'intervention, depuis l'app OU le bouton de l'e-mail (jeton à usage unique, gardé haché)
          // SQL 149 : une seule façon de confirmer = le bureau. Ici la date est convenue au téléphone : elle est confirmée par le bureau à l'envoi.
          const ins = await fetch(`${url}/rest/v1/cal_missions`, { method: 'POST', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ dossier_id: id, contact_id: c.id, prevu_at: prevu?.toISOString() ?? null, pris_par: nomContact(c).slice(0, 40), pris_at: new Date().toISOString(), ...(prevu ? { confirme_at: new Date().toISOString(), confirme_par: 'Bureau' } : {}) }) })
          if (!ins.ok) return json(502, { error: 'Envoi impossible. Réessayez.' })
          const acc = (await get<{ contact_id: string }>(`tech_acces?contact_id=eq.${c.id}&select=contact_id`))[0]
          const premier = acc ? null : await nouveauLien(c)   // premier envoi : l'entreprise reçoit d'abord son lien et son code
          const quand = prevu ? quandFr(prevu) : null
          const r = await prevenirTech(c.id, id, { titre: quand ? `Calibrage à faire : ${quand}` : 'Calibrage à faire', corps: [d.plaque, 'Toutes les infos du véhicule dans l’app'].filter(Boolean).join(' · ') },
            (lien) => smsCalibreur('nouvelle', { lien, quand, plaque: d.plaque }), (lien, i, prenom) => mailNouvelleCalibreur({ baseUrl: base, prenom, lien, i: { ...i, quand: quand ?? i.quand }, confirme: !!quand }))
          // 02/12/2026 (demande du propriétaire) : le calibreur reçoit AUSSI un SMS pour chaque nouveau client (les autres notifications restent sans SMS)
          let smsOk = r.sms
          const lienC = await lienDe(c.id), cfgS = smsConfig(env), telC = normalizePhone(c.telephone)
          if (!smsOk && lienC && cfgS && telC) smsOk = await sendAllMySms(cfgS, telC, smsCalibreur('nouvelle', { lien: `${lienC}?id=${id}`, quand, plaque: d.plaque, client: [d.client_prenom, d.client_nom].filter(Boolean).join(' ') })).catch(() => false)
          await evenement(id, 'calibrage', quand, `Envoyé à ${nomContact(c)}${quand ? ` pour le ${quand}` : ''}`)
          if (changeC) await avancerMoteur(id).catch(() => undefined)
          return json(200, { ok: true, push: r.push, sms: smsOk, email: r.email, lien: premier })
        }
        if (b.action === 'crm_cal_retirer') {
          const id = uuid('dossier'); if (!id) return json(400, { error: 'Requête invalide.' })
          const p = await fetch(`${url}/rest/v1/cal_missions?dossier_id=eq.${id}&annule_at=is.null`, { method: 'PATCH', headers: H, body: JSON.stringify({ annule_at: new Date().toISOString() }) })
          if (!p.ok) return json(502, { error: 'Impossible. Réessayez.' })
          await razMoteur(id, { ...RAZ_CALIB })   // 10/12/2026 (audit) : ses réponses ne comptent plus, son lien d'e-mail non plus
          return json(200, { ok: true })
        }
        if (b.action === 'crm_photo') {
          const ph = (await get<{ path: string }>(`tech_photos?id=eq.${uuid('photo') || '00000000-0000-0000-0000-000000000000'}&select=path`))[0]
          if (!ph) return json(404, { error: 'Photo introuvable.' })
          const f = await fetch(`${url}/storage/v1/object/photos/${ph.path}`, { headers: H })
          if (!f.ok) return json(404, { error: 'Photo introuvable.' })
          return new Response(await f.arrayBuffer(), { status: 200, headers: { ...CORS, 'Content-Type': 'image/jpeg', 'Content-Disposition': 'inline', 'Cache-Control': 'no-store' } })
        }
        return json(400, { error: 'Requête invalide.' })
      }
      return json(400, { error: 'Requête invalide.' })
    }

    // ===================== App du technicien (lien + code) =====================
    if (!(await hit(`tech-ip:${ip}`, 300, 3600))) return json(429, { error: 'Trop de demandes. Réessayez dans quelques minutes.' })
    /** Le technicien du lien ; null si le lien n'existe plus */
    const acces = async (token: string) => (await get<{ contact_id: string; token_hash: string; code_hash: string }>(`tech_acces?token_hash=eq.${await sha256Hex(token)}&select=contact_id,token_hash,code_hash`))[0] ?? null
    const refus = async () => { if (!(await hit(`tech-bad:${ip}`, 10, 3600))) return json(429, { error: 'Trop de demandes. Réessayez plus tard.' }); return json(404, { error: 'Ce lien n’est plus valable. Demandez un nouveau lien à Eco Habitat.' }) }

    // Photo pour l'expert (POST binaire) : jeton et session dans les en-têtes, jamais dans l'adresse
    if (q.get('upload') === 'rapport') {   // calibreur : rapport de calibrage (PDF, ou photo du rapport) → documents du dossier
      const id = (q.get('id') ?? '').toLowerCase()
      if (!UUID.test(id)) return json(400, { error: 'Requête invalide.' })
      const a = await acces(req.headers.get('x-tech-jeton') ?? '')
      if (!a) return await refus()
      if (!(await sessionValide(secret, a.contact_id, a.token_hash, req.headers.get('x-tech-session') ?? ''))) return json(401, { error: 'Entrez votre code.', session: false })
      if (!(await hit(`cal-rapport:${a.contact_id}`, 60, 3600))) return json(429, { error: 'Trop d’envois. Réessayez plus tard.' })
      const m = (await get<{ id: string; dossier_id: string; pris_par: string | null }>(`cal_missions?id=eq.${id}&contact_id=eq.${a.contact_id}&annule_at=is.null&select=id,dossier_id,pris_par`))[0]
      if (!m) return json(404, { error: 'Intervention introuvable.' })
      const bytes = await lireCorps(req)
      if (!bytes) return json(413, { error: 'Fichier trop lourd.' })
      const pdf = bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46
      if (!pdf && !looksLikeJpeg(bytes)) return json(415, { error: 'Envoyez le rapport en PDF (ou une photo).' })
      const ext = pdf ? 'pdf' : 'jpg', mime = pdf ? 'application/pdf' : 'image/jpeg'
      const did = crypto.randomUUID(), path = `${m.dossier_id}/${did}.${ext}`
      const up = await fetch(`${url}/storage/v1/object/dossier-docs/${path}`, { method: 'POST', headers: { ...H, 'Content-Type': mime, 'x-upsert': 'false' }, body: new Uint8Array(bytes).buffer as ArrayBuffer })
      if (!up.ok) { console.log(JSON.stringify({ erreur: 'cal-rapport-stockage', status: up.status })); return json(502, { error: 'Envoi impossible. Réessayez.' }) }
      const c = await contactDe(a.contact_id)
      const qui = (q.get('nom') ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || m.pris_par
      const sha = hex(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)))
      const ins = await fetch(`${url}/rest/v1/dossier_documents`, { method: 'POST', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ id: did, dossier_id: m.dossier_id, kind: 'rapport_calibrage',
        label: `Rapport de calibrage · ${[qui, nomContact(c)].filter(Boolean).join(', ')}`.slice(0, 200), path, sha256: sha, mime, size: bytes.length }) })
      if (!ins.ok) { console.log(JSON.stringify({ erreur: 'cal-rapport-doc', status: ins.status })); return json(502, { error: 'Envoi impossible. Réessayez.' }) }
      await fetch(`${url}/rest/v1/cal_missions?id=eq.${m.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ rapport_doc_id: did, rapport_at: new Date().toISOString(), pris_par: qui, pris_at: new Date().toISOString() }) })
      apres(evenement(m.dossier_id, 'calibrage', qui, `Rapport de calibrage reçu de ${[qui, nomContact(c)].filter(Boolean).join(', ')}`))
      return json(200, { ok: true })
    }
    // 15/12/2026 (demande du propriétaire) : le TECHNICIEN dépose sa facture dans son app, une fois l'appel à facturation reçu (« à facturer »).
    // PDF ou photo → factures-tech, ligne tech_factures (n° et montant saisis par lui, date du jour), rattachée à la pose → « en attente de paiement ».
    // Une seule facture par pose ; le bureau la voit dans la fiche (CRM) et la marque payée après le virement.
    if (q.get('upload') === 'facture') {
      const id = (q.get('id') ?? '').toLowerCase()
      if (!UUID.test(id)) return json(400, { error: 'Requête invalide.' })
      const a = await acces(req.headers.get('x-tech-jeton') ?? '')
      if (!a) return await refus()
      if (!(await sessionValide(secret, a.contact_id, a.token_hash, req.headers.get('x-tech-session') ?? ''))) return json(401, { error: 'Entrez votre code.', session: false })
      if (!(await hit(`tech-facture:${a.contact_id}`, 30, 3600))) return json(429, { error: 'Trop d’envois. Réessayez plus tard.' })
      const d = (await get<{ id: string; tech_facturation_at: string | null; plaque: string | null; numero: string | null; client_nom: string | null; client_prenom: string | null }>(`dossiers?id=eq.${id}&tech_contact_id=eq.${a.contact_id}&purged_at=is.null&statut=neq.Annul%C3%A9&select=id,tech_facturation_at,plaque,numero,client_nom,client_prenom`))[0]
      if (!d) return json(404, { error: 'Intervention introuvable.' })
      if (!d.tech_facturation_at) return json(409, { error: 'Attendez l’appel à facturation du bureau avant d’envoyer votre facture.' })
      await rpc('tech_pose_assurer', { p_dossier: id }).catch(() => undefined)
      const pose = (await get<{ facture_id: string | null; montant_du: number | null; colle: number | null }>(`tech_poses?dossier_id=eq.${id}&select=facture_id,montant_du,colle`))[0]
      if (pose?.facture_id) return json(409, { error: 'Votre facture pour cette intervention est déjà enregistrée.' })
      const numero = (q.get('numero') ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || null
      const mq = Number((q.get('montant') ?? '').replace(',', '.'))
      const montant = Number.isFinite(mq) && mq > 0 && mq <= 100000 ? Math.round(mq * 100) / 100 : pose?.montant_du != null ? Number(pose.montant_du) + Number(pose.colle ?? 0) : null
      if (montant == null) return json(400, { error: 'Indiquez le montant de votre facture.' })
      const bytes = await lireCorps(req)
      if (!bytes) return json(413, { error: 'Fichier trop lourd.' })
      const pdf = bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46
      if (!pdf && !looksLikeJpeg(bytes)) return json(415, { error: 'Envoyez votre facture en PDF (ou une photo).' })
      const ext = pdf ? 'pdf' : 'jpg', mime = pdf ? 'application/pdf' : 'image/jpeg'
      const fid = crypto.randomUUID(), path = `${a.contact_id}/${fid}.${ext}`
      const up = await fetch(`${url}/storage/v1/object/factures-tech/${path}`, { method: 'POST', headers: { ...H, 'Content-Type': mime, 'x-upsert': 'false' }, body: new Uint8Array(bytes).buffer as ArrayBuffer })
      if (!up.ok) { console.log(JSON.stringify({ erreur: 'tech-facture-stockage', status: up.status })); return json(502, { error: 'Envoi impossible. Réessayez.' }) }
      const ref = referenceFacture({ plaque: d.plaque, numero: d.numero, client: [d.client_nom?.toUpperCase(), d.client_prenom].filter(Boolean).join(' ') })
      const auj = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
      const ins = await fetch(`${url}/rest/v1/tech_factures`, { method: 'POST', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ id: fid, contact_id: a.contact_id, numero, date_emission: auj, montant, pdf_path: path, pdf_nom: `facture-${(d.numero ?? id).slice(0, 40)}.${ext}`, note: `Déposée par le technicien dans l’app · Réf. ${ref}`.slice(0, 500) }) })
      if (!ins.ok) { await fetch(`${url}/storage/v1/object/factures-tech/${path}`, { method: 'DELETE', headers: H }).catch(() => undefined); console.log(JSON.stringify({ erreur: 'tech-facture-ligne', status: ins.status })); return json(502, { error: 'Envoi impossible. Réessayez.' }) }
      const li = await fetch(`${url}/rest/v1/tech_poses?dossier_id=eq.${id}&facture_id=is.null`, { method: 'PATCH', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify({ facture_id: fid }) })
      if (!li.ok || !((await li.json()) as unknown[]).length) {   // deux envois en même temps : on garde le premier
        await fetch(`${url}/rest/v1/tech_factures?id=eq.${fid}`, { method: 'DELETE', headers: H }).catch(() => undefined)
        await fetch(`${url}/storage/v1/object/factures-tech/${path}`, { method: 'DELETE', headers: H }).catch(() => undefined)
        return json(409, { error: 'Votre facture pour cette intervention est déjà enregistrée.' })
      }
      apres(lireFactureTech(fid).catch(() => null))   // 15/12/2026 : n° et total lus par l'IA, pour la référence du virement
      apres(evenement(id, 'technicien', nomContact(await contactDe(a.contact_id)), `facture du technicien reçue dans l’app${numero ? ` (n° ${numero})` : ''} : ${montant} € · en attente de paiement`))
      return json(200, { ok: true })
    }
    // 28/11/2026 : jeton d'horodatage (phase 2 : avant / pendant / après) demandé à l'ouverture de l'appareil photo
    if (q.has('horodatage')) {
      const phase = q.get('horodatage'), id = (q.get('id') ?? '').toLowerCase()
      if (!estPhase(phase) || !estHorodatee(phase) || !UUID.test(id)) return json(400, { error: 'Requête invalide.' })
      const a = await acces(req.headers.get('x-tech-jeton') ?? '')
      if (!a) return await refus()
      if (!(await sessionValide(secret, a.contact_id, a.token_hash, req.headers.get('x-tech-session') ?? ''))) return json(401, { error: 'Entrez votre code.', session: false })
      const d = (await get<{ id: string; numero: string | null; plaque: string | null }>(`dossiers?id=eq.${id}&tech_contact_id=eq.${a.contact_id}&tech_envoye_at=not.is.null&purged_at=is.null&statut=neq.Annul%C3%A9&select=id,numero,plaque`))[0]
      if (!d) return json(404, { error: 'Intervention introuvable.' })
      const t = new Date().toISOString()
      return json(200, { t, sig: await jetonHorodatage(secret, id, phase, t), numero: d.numero, plaque: d.plaque })
    }
    if (q.has('upload')) {
      const phase = q.get('upload'), id = (q.get('id') ?? '').toLowerCase()
      if (!estPhase(phase) || !UUID.test(id)) return json(400, { error: 'Requête invalide.' })
      const a = await acces(req.headers.get('x-tech-jeton') ?? '')
      if (!a) return await refus()
      if (!(await sessionValide(secret, a.contact_id, a.token_hash, req.headers.get('x-tech-session') ?? ''))) return json(401, { error: 'Entrez votre code.', session: false })
      // phase 2 : la photo doit porter un horodatage du serveur valable (prise dans l'app, juste après le jeton)
      const horoT = req.headers.get('x-horo-t') ?? '', horoSig = req.headers.get('x-horo-sig') ?? '', horoPris = req.headers.get('x-horo-pris') ?? ''
      if (estHorodatee(phase) && !(await horodatageValide(secret, id, phase, horoT, horoSig, horoPris))) return json(400, { error: 'Photo trop ancienne : reprenez-la avec l’appareil photo de l’app.' })
      if (!(await hit(`tech-photo:${a.contact_id}`, 120, 3600))) return json(429, { error: 'Trop de photos envoyées. Réessayez plus tard.' })
      const d = (await get<{ id: string; photos_client: string | null; tech_photos_demandees: string[] | null }>(`dossiers?id=eq.${id}&tech_contact_id=eq.${a.contact_id}&tech_envoye_at=not.is.null&purged_at=is.null&statut=neq.Annul%C3%A9&select=id,photos_client,tech_photos_demandees`))[0]
      if (!d) return json(404, { error: 'Intervention introuvable.' })
      const dem = lireDemandees(d.tech_photos_demandees)
      const requises = phasesRequises(d.photos_client, dem)
      const bytes = await lireCorps(req)
      const pieces = phase === 'pieces', defauts = phase === PHASE_DEFAUTS
      if (!bytes) return json(413, { error: 'Photo trop lourde (8 Mo maximum).' })
      if (!looksLikeJpeg(bytes)) return json(415, { error: 'Format de photo non pris en charge.' })
      // 15/12/2026 (SQL 159) : défauts déjà présents, 6 photos au plus par technicien et par dossier (facultatif, jamais exigé)
      if (defauts && (await get<{ id: string }>(`tech_photos?dossier_id=eq.${id}&contact_id=eq.${a.contact_id}&phase=eq.${PHASE_DEFAUTS}&select=id`).catch(() => [])).length >= MAX_DEFAUTS)
        return json(409, { error: `${MAX_DEFAUTS} photos de défauts au plus : c’est suffisant, passez à la suite.` })
      let noteDefauts: string | null = null
      if (defauts) { try { noteDefauts = lireNoteDefauts(decodeURIComponent(req.headers.get('x-note') ?? '')) } catch { noteDefauts = null } }
      const pid = crypto.randomUUID(), path = `${id}/tech/${pid}.jpg`
      const up = await fetch(`${url}/storage/v1/object/photos/${path}`, { method: 'POST', headers: { ...H, 'Content-Type': 'image/jpeg', 'x-upsert': 'false' }, body: new Uint8Array(bytes).buffer as ArrayBuffer })
      if (!up.ok) { console.log(JSON.stringify({ erreur: 'tech-photo-stockage', status: up.status })); return json(502, { error: 'Envoi impossible. Réessayez.' }) }
      const sha = hex(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)))
      // 28/11/2026 : lieu de la prise (GPS du téléphone, si autorisé), enregistré en silence
      const gLat = Number(req.headers.get('x-geo-lat')), gLon = Number(req.headers.get('x-geo-lon')), gAcc = Number(req.headers.get('x-geo-acc'))
      const geo = Number.isFinite(gLat) && Number.isFinite(gLon) && Math.abs(gLat) <= 90 && Math.abs(gLon) <= 180 && (gLat !== 0 || gLon !== 0) && req.headers.has('x-geo-lat')
        ? { geo_lat: gLat, geo_lon: gLon, geo_precision: Number.isFinite(gAcc) && gAcc >= 0 ? Math.min(gAcc, 100000) : null } : {}
      const horo = estHorodatee(phase) ? { horo_at: new Date(Date.parse(horoPris)).toISOString(), horo_ref: refLisible(await sha256Hex(horoSig)), signature: await signe(secret, `photo:${sha}:${id}:${phase}:${horoPris}`) } : {}
      const ins = await fetch(`${url}/rest/v1/tech_photos`, { method: 'POST', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ id: pid, dossier_id: id, contact_id: a.contact_id, phase, path, sha256: sha, taille: bytes.length, ...horo, ...geo, ...(noteDefauts ? { note: noteDefauts } : {}) }) })
      if (!ins.ok) {
        // SQL 159 pas encore appliqué : la base refuse la phase « defauts » (ou la colonne note). On retire le fichier et on le dit clairement.
        if (defauts) {
          await fetch(`${url}/storage/v1/object/photos/${path}`, { method: 'DELETE', headers: H }).catch(() => null)
          console.log(JSON.stringify({ erreur: 'tech-photo-defauts', status: ins.status }))
          return json(503, { error: 'Les photos de défauts ne sont pas encore activées sur le serveur. Ce n’est pas bloquant : continuez la pose et prévenez le bureau.' })
        }
        return json(502, { error: 'Envoi impossible. Réessayez.' })
      }
      if (defauts) {   // SQL 159 : rien d'autre (ni statut, ni fin d'intervention, ni facturation)
        apres(evenement(id, 'photo_tech', nomContact(await contactDe(a.contact_id)), `défaut déjà présent relevé avant la pose (photo horodatée)${noteDefauts ? ` : « ${noteDefauts} »` : ''}`))
        return json(200, { ok: true, statut: null, complet: false })
      }
      if (pieces) {   // SQL 147 : photo des pièces reçues → « pièces reçues », rien d'autre (ni statut ni fin d'intervention)
        await fetch(`${url}/rest/v1/dossiers?id=eq.${id}&pieces_recues_at=is.null`, { method: 'PATCH', headers: H, body: JSON.stringify({ pieces_recues_at: new Date().toISOString() }) })
        apres(evenement(id, 'technicien', null, `${nomContact(await contactDe(a.contact_id))} : pièces bien reçues (avec photo)`))
        return json(200, { ok: true, statut: null, complet: false })
      }
      const faites = phasesFaites((await get<{ phase: string }>(`tech_photos?dossier_id=eq.${id}&select=phase`)).map((x) => x.phase), await slotsClient(id), dem)
      const cible = STATUT_PHASE[phase]
      const statut = cible ? await rpc<string | null>('tech_avancer', { p_dossier: id, p_statut: cible }).catch(() => null) : null
      const complet = requises.every((p) => faites.has(p))
      if (complet) await fetch(`${url}/rest/v1/dossiers?id=eq.${id}&tech_done_at=is.null`, { method: 'PATCH', headers: H, body: JSON.stringify({ tech_done_at: new Date().toISOString() }) })
      const c = await contactDe(a.contact_id)
      apres(evenement(id, 'photo_tech', nomContact(c), complet ? `les ${requises.length} photos (intervention terminée)` : NOM_PHASE[phase]))
      return json(200, { ok: true, statut, complet })
    }

    const brut = await req.text()
    // 09/12/2026 (SQL 149) : UNE seule façon de faire. Le calibreur dit s'il est disponible, depuis l'app OU les boutons de l'e-mail (sans l'app ni le code) ;
    // seul le bureau confirme. Page /disponibilite-calibrage : « voir » affiche le créneau, « repondre » enregistre (un clic volontaire :
    // les antivirus de messagerie qui ouvrent les liens ne répondent rien). La première réponse de l'équipe compte.
    if (/"action"\s*:\s*"cal_dispo_(voir|repondre)"/.test(brut.slice(0, 200))) {
      let o: { action?: string; c?: string; t?: string; ok?: unknown } = {}
      try { o = JSON.parse(brut) } catch { return json(400, { error: 'Requête invalide.' }) }
      if (!(await hit(`cal-dispo-ip:${ip}`, 40, 3600))) return json(429, { error: 'Trop d’essais. Réessayez plus tard.' })
      const c0 = typeof o.c === 'string' && UUID.test(o.c) ? o.c.toLowerCase() : '', t0 = typeof o.t === 'string' && TOKEN_RE.test(o.t) ? o.t : ''
      if (!c0 || !t0) return json(400, { error: 'Lien invalide.' })
      const c = (await get<{ id: string; dossier_id: string; debut_calib: string | null; calib_ok: boolean | null; calib_rep_at: string | null; calib_rep_par: string | null; calib_jeton: string | null; annule_at: string | null; confirme_at: string | null }>(`rdv_creneaux?id=eq.${c0}&select=id,dossier_id,debut_calib,calib_ok,calib_rep_at,calib_rep_par,calib_jeton,annule_at,confirme_at`))[0]
      if (!c || !c.calib_jeton || c.calib_jeton !== (await sha256Hex(t0)) || !c.debut_calib) return json(404, { error: 'Lien invalide ou remplacé par un e-mail plus récent.' })
      // 10/12/2026 (audit) : plus de calibreur sur le véhicule (retiré, ou dossier annulé) → le lien ne montre plus rien et sa réponse ne compte pas.
      // (Changement de calibreur : le jeton est effacé à l'envoi au nouveau, l'ancien lien tombe sur « Lien invalide ».)
      const mDispo = await missionDe(c.dossier_id)
      const dz = mDispo ? (await get<{ plaque: string | null; marque: string | null; modele: string | null; rdv_commune: string | null; lieu_sinistre: string | null }>(`dossiers?id=eq.${c.dossier_id}&purged_at=is.null&statut=neq.Annul%C3%A9&select=plaque,marque,modele,rdv_commune,lieu_sinistre`))[0] : undefined
      if (!dz) return json(409, { error: 'Ce véhicule ne vous est plus confié : rien à faire.' })
      const info = { quand: quandFr(new Date(c.debut_calib)), plaque: dz?.plaque ?? null, vehicule: [dz?.marque, dz?.modele].filter(Boolean).join(' ') || null, ville: dz?.rdv_commune || dz?.lieu_sinistre || null,
        reponse: c.calib_ok, repondu_at: c.calib_rep_at, repondu_par: c.calib_rep_par, ferme: !!(c.annule_at || c.confirme_at) }
      if (o.action === 'cal_dispo_voir') return json(200, { ok: true, ...info })
      if (info.ferme) return json(409, { error: 'Ce créneau n’est plus d’actualité : regardez le dernier e-mail reçu.' })
      if (c.calib_ok != null) return json(200, { ok: true, ...info, deja: true })
      if (typeof o.ok !== 'boolean') return json(400, { error: 'Répondez oui ou non.' })
      const nomC = nomContact(await contactDe(mDispo!.contact_id))
      const w = await fetch(`${url}/rest/v1/rdv_creneaux?id=eq.${c.id}&calib_ok=is.null`, { method: 'PATCH', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify({ calib_ok: o.ok, calib_rep_at: new Date().toISOString(), calib_rep_par: 'e-mail' }) })
      if (!w.ok || !((await w.json()) as unknown[]).length) return json(200, { ok: true, ...info, deja: true })
      apres(evenement(c.dossier_id, 'calibrage', null, `${nomC} : ${o.ok ? 'disponible' : 'pas disponible'} pour le calibrage ${info.quand} (depuis l’e-mail)`))
      await avancerMoteur(c.dossier_id)
      return json(200, { ok: true, ...info, reponse: o.ok, repondu_at: new Date().toISOString(), repondu_par: 'e-mail' })
    }
    const p = parseRequete(brut)
    if (!p.ok) return json(400, { error: p.error })
    const a = await acces(p.req.token)
    if (!a) return await refus()
    const contact = a.contact_id
    if (p.req.action === 'info') { const c = await contactDe(contact); return json(200, { ok: true, nom: nomContact(c), role: c?.type === 'Calibreur' ? 'calibreur' : 'technicien' }) }
    if (p.req.action === 'login') {
      if (!(await hit(`tech-code:${contact}`, 8, 900)) || !(await hit(`tech-code-ip:${ip}`, 8, 900))) return json(429, { error: 'Trop d’essais. Réessayez dans 15 minutes.' })
      if ((await sha256Hex(`${contact}:${p.req.code}`)) !== a.code_hash) return json(401, { error: 'Code incorrect.' })
      await fetch(`${url}/rest/v1/tech_acces?contact_id=eq.${contact}`, { method: 'PATCH', headers: H, body: JSON.stringify({ ouvert_at: new Date().toISOString() }) })
      return json(200, await creerSession(secret, contact, a.token_hash))
    }
    if (!(await sessionValide(secret, contact, a.token_hash, p.req.session))) return json(401, { error: 'Entrez votre code.', session: false })

    if (p.req.action === 'config') return json(200, { vapid: env('VAPID_PUBLIC_KEY'), nom: nomContact(await contactDe(contact)) })
    if (p.req.action === 'abonner') {
      const r = await fetch(`${url}/rest/v1/tech_push?on_conflict=endpoint`, { method: 'POST', headers: { ...H, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ ...p.req.sub, contact_id: contact }) })
      return r.ok ? json(200, { ok: true }) : json(502, { error: 'Activation impossible. Réessayez.' })
    }
    // 30/11/2026 : notification test, pour vérifier la réception sur le téléphone après installation (pas d'e-mail)
    if (p.req.action === 'test') {
      if (!(await hit(`tech-test:${contact}`, 6, 3600))) return json(429, { error: 'Trop d’essais. Réessayez plus tard.' })
      const r = await prevenirTech(contact, '', { titre: '🔔 Notification test', corps: 'Les notifications arrivent bien sur ce téléphone.' }, () => '')
      return json(200, { ok: true, push: r.push })
    }

    // 29/11/2026 : guide d'intervention (technicien seulement), une page WebP, jamais en cache ni en pièce jointe ; le filigrane est dessiné par l'app
    if (p.req.action === 'guide') {
      if ((await contactDe(contact))?.type === 'Calibreur') return json(403, { error: 'Guide réservé aux techniciens.' })
      if (!(await hit(`tech-guide:${contact}`, 120, 3600))) return json(429, { error: 'Trop de demandes. Réessayez plus tard.' })
      const b64 = GUIDE_PAGES[p.req.page - 1]
      if (!b64) return json(404, { error: 'Page introuvable.' })
      if (p.req.page === 1) console.log(JSON.stringify({ guide: 'ouvert', contact }))
      return new Response(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), { status: 200, headers: { ...CORS, 'Content-Type': 'image/webp', 'Content-Disposition': 'inline', 'Cache-Control': 'no-store, private', 'X-Guide-Pages': String(GUIDE_PAGES.length), 'Access-Control-Expose-Headers': 'X-Guide-Pages' } })
    }

    // ===== Calibreur : ses véhicules à calibrer (missions de l'entreprise), « Je la prends », « Je ne peux plus » =====
    /** 10/12/2026 (audit) : dossier encore actif (ni purgé ni annulé) : sinon aucune action ni donnée du client pour l'équipe terrain */
    const dossierOuvert = async (id: string) => !!(await get<{ id: string }>(`dossiers?id=eq.${id}&purged_at=is.null&statut=neq.Annul%C3%A9&select=id`))[0]
    const moiC = await contactDe(contact)
    if (moiC?.type === 'Calibreur') {
      if (p.req.action === 'liste') {
        const ms = await get<{ id: string; dossier_id: string; envoye_at: string; prevu_at: string | null; pris_par: string | null; pris_at: string | null; rapport_at: string | null; confirme_at?: string | null; confirme_par?: string | null }>(`cal_missions?contact_id=eq.${contact}&annule_at=is.null&select=id,dossier_id,envoye_at,prevu_at,pris_par,pris_at,rapport_at,confirme_at,confirme_par&order=envoye_at.desc&limit=100`)
        // 10/12/2026 (audit) : un dossier annulé disparaît de la liste du calibreur (plus de nom, téléphone, adresse, avis d’impôt du client)
        const ds = ms.length ? await get<Record<string, string | null> & { id: string }>(`dossiers?id=in.(${ms.map((m) => m.dossier_id).join(',')})&purged_at=is.null&statut=neq.Annul%C3%A9&select=id,numero,client_prenom,client_nom,client_telephone,client_adresse,rdv_adresse,rdv_commune,lieu_sinistre,marque,modele,plaque,vin,vitrage,ref_pare_brise,equipements,date_intervention,heure_intervention,annee,finition`) : []
        const rcs = ms.length ? await get<RC>(`rdv_creneaux?dossier_id=in.(${ms.map((m) => m.dossier_id).join(',')})&annule_at=is.null&confirme_at=is.null&select=${RC_CHAMPS}`) : []
        // 10/12/2026 (SQL 155) : la conversation avec le bureau, par véhicule. SEULEMENT ses messages + ceux de l'équipe (bureau, saisie) adressés
        // au calibreur et déjà partis, depuis l'envoi du véhicule. Jamais le technicien, Réseau Glace, les appels.
        type CM = { id: number; dossier_id: string; author_nom: string | null; author_role: string | null; body: string; created_at: string; vocal?: string | null; pour?: string | null; envoyer_at?: string | null; envoye_at?: string | null; annule_at?: string | null }
        const cms = ms.length ? (await get<CM>(`dossier_messages?dossier_id=in.(${ms.map((m) => m.dossier_id).join(',')})&or=(author_role.eq.calibreur_app,and(author_role.in.(admin,operateur,saisie),pour.in.(calibreur,tous)))&select=id,dossier_id,author_nom,author_role,body,created_at,vocal,pour,envoyer_at,envoye_at,annule_at&order=created_at&limit=1000`)).filter(voitCalibreur) : []
        const signeVocal = async (path: string) => { const r = await fetch(`${url}/storage/v1/object/sign/dossier-docs/${path}`, { method: 'POST', headers: H, body: JSON.stringify({ expiresIn: 3600 }) }).catch(() => null); const j = r?.ok ? ((await r.json()) as { signedURL?: string }) : null; return j?.signedURL ? `${url}/storage/v1${j.signedURL}` : null }
        const vocaux = new Map(await Promise.all(cms.filter((x) => x.vocal).map(async (x) => [x.id, await signeVocal(x.vocal!)] as const)))
        const messagesDe = (m: { dossier_id: string; envoye_at: string }) => cms.filter((x) => x.dossier_id === m.dossier_id && Date.parse(x.created_at) >= Date.parse(m.envoye_at))
          .map((x) => ({ id: x.id, author_nom: x.author_nom, author_role: x.author_role, body: x.body, created_at: x.created_at, audio: vocaux.get(x.id) ?? null }))
        return json(200, { missions: ms.map((m) => {
          const d = ds.find((x) => x.id === m.dossier_id); if (!d) return null
          const rdv = m.rapport_at ? [] : pourCalibreur(rcs.filter((c) => c.dossier_id === m.dossier_id))
          const pris = true   // 25/11/2026 : plus de « Je la prends », le calibreur voit tout et dépose son rapport
          return { ...m, rdv, messages: messagesDe(m), numero: d.numero, vehicule: [d.marque, d.modele].filter(Boolean).join(' '), plaque: d.plaque, vin: pris ? d.vin : null, vitrage: nomVitrage(d.vitrage), ville: d.rdv_commune || d.lieu_sinistre,
            client: pris ? [d.client_prenom, d.client_nom].filter(Boolean).join(' ') : null, telephone: pris ? d.client_telephone : null, adresse: pris ? d.rdv_adresse || d.client_adresse : null,
            // 02/12/2026 : le dossier du client pour le calibreur (référence du vitrage, caméra, date de la pose)
            annee: d.annee, finition: d.finition, ref_vitrage: d.ref_pare_brise, camera: (d.equipements as unknown as Record<string, string> | null)?.camera_adas ?? null, pose: d.date_intervention ? `${d.date_intervention.slice(0, 10)}${d.heure_intervention ? ` ${d.heure_intervention.slice(0, 5)}` : ''}` : null }
        }).filter(Boolean) })
      }
      // 02/12/2026 : l’avis d’impôt du véhicule (dernière reçue du client), pour le calibreur de la mission
      if (p.req.action === 'carte_grise') {
        const m = (await get<{ dossier_id: string }>(`cal_missions?id=eq.${p.req.id}&contact_id=eq.${contact}&annule_at=is.null&select=dossier_id`))[0]
        if (!m || !(await dossierOuvert(m.dossier_id))) return json(404, { error: 'Intervention introuvable.' })
        const row = (await get<{ id: string; path: string; bucket: string | null; enc: string | null; mime: string }>(`dossier_documents?dossier_id=eq.${m.dossier_id}&kind=eq.carte_grise_client&order=created_at.desc&limit=1&select=id,path,bucket,enc,mime`))[0]
        if (!row) return json(404, { error: 'Pas de avis d’impôt dans ce dossier.' })
        const f = await fetch(`${url}/storage/v1/object/${row.enc ? 'client-docs' : row.bucket || 'dossier-docs'}/${row.path}`, { headers: H })
        if (!f.ok) return json(404, { error: 'Avis d’impôt indisponible.' })
        const brut = new Uint8Array(await f.arrayBuffer())
        const ring = parseKeyRing(env('DOC_ENCRYPTION_KEYS'), env('DOC_ENCRYPTION_KEY'))
        let octets: Uint8Array | null = null
        try { octets = row.enc ? (ring ? await decryptBytes(ring, brut, row.id) : null) : brut } catch { octets = null }
        if (!octets) return json(404, { error: 'Avis d’impôt indisponible.' })
        return new Response(new Uint8Array(octets).buffer as ArrayBuffer, { status: 200, headers: { ...CORS, 'Content-Type': row.mime === 'application/pdf' ? 'application/pdf' : 'image/jpeg', 'Content-Disposition': 'inline', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })
      }
      if (p.req.action === 'message') {   // 10/12/2026 (SQL 155) : le calibreur écrit au bureau (id = la mission) ; le bureau est prévenu (déclencheur 91)
        const m = (await get<{ dossier_id: string }>(`cal_missions?id=eq.${p.req.id}&contact_id=eq.${contact}&annule_at=is.null&select=dossier_id`))[0]
        if (!m || !(await dossierOuvert(m.dossier_id))) return json(404, { error: 'Intervention introuvable.' })
        if (!(await hit(`cal-msg:${contact}`, 60, 3600))) return json(429, { error: 'Trop de messages. Réessayez plus tard.' })
        try { await rpc('calibreur_message', { p_dossier: m.dossier_id, p_body: p.req.texte, p_nom: nomContact(moiC) }) } catch { return json(502, { error: 'Message non envoyé. Réessayez.' }) }
        return json(200, { ok: true })
      }
      if (p.req.action === 'rdv_repondre' || p.req.action === 'rdv_proposer') {   // SQL 148 : le calibreur répond (ou propose l'heure de SON calibrage)
        const q = p.req
        const m = (await get<{ dossier_id: string }>(`cal_missions?id=eq.${q.id}&contact_id=eq.${contact}&annule_at=is.null&select=dossier_id`))[0]
        if (!m || !(await dossierOuvert(m.dossier_id))) return json(404, { error: 'Intervention introuvable.' })
        if (q.action === 'rdv_repondre') {
          // un collègue a peut-être déjà répondu : la première réponse compte
          const w = await fetch(`${url}/rest/v1/rdv_creneaux?id=eq.${q.creneau}&dossier_id=eq.${m.dossier_id}&calibrage=is.true&calib_ok=is.null&annule_at=is.null&confirme_at=is.null`, { method: 'PATCH', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify({ calib_ok: q.ok, calib_rep_at: new Date().toISOString(), calib_rep_par: 'app' }) })
          if (!w.ok || !((await w.json()) as unknown[]).length) return json(409, { error: 'Un collègue a déjà répondu pour ce créneau : rien à faire.' })
          apres(evenement(m.dossier_id, 'calibrage', null, `${nomContact(moiC)} : ${q.ok ? 'disponible' : 'pas disponible'} pour un créneau proposé`))
        } else {
          const cal = parisVersDate(q.date, q.heure), reg = await reglagesRdv()
          if (!cal || cal.getTime() < Date.now() + 2 * 3600_000) return json(400, { error: 'Choisissez une date à venir.' })
          await ajouterCreneau(m.dossier_id, debutPosePourCalib(cal, reg.duree_pose_min, reg.tampon_calib_min), reg.duree_pose_min, true, 'calibreur', { calib_ok: true }, reg.tampon_calib_min)
          apres(evenement(m.dossier_id, 'calibrage', null, `${nomContact(moiC)} propose un calibrage ${quandFr(cal)}`))
        }
        await avancerMoteur(m.dossier_id)
        return json(200, { ok: true })
      }
      if (p.req.action === 'prendre' || p.req.action === 'lacher') {
        const m = (await get<{ id: string; dossier_id: string; pris_par: string | null }>(`cal_missions?id=eq.${p.req.id}&contact_id=eq.${contact}&annule_at=is.null&select=id,dossier_id,pris_par`))[0]
        if (!m) return json(404, { error: 'Intervention introuvable.' })
        if (p.req.action === 'prendre') {
          // le premier qui touche l'a : mise à jour seulement si personne ne l'a prise
          const r = await fetch(`${url}/rest/v1/cal_missions?id=eq.${m.id}&pris_par=is.null`, { method: 'PATCH', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify({ pris_par: p.req.nom, pris_at: new Date().toISOString() }) })
          const ok = r.ok && ((await r.json()) as unknown[]).length === 1
          if (!ok) return json(409, { error: `Déjà confirmé par ${m.pris_par ?? 'un collègue'}.` })
          apres(evenement(m.dossier_id, 'calibrage', null, `Date du calibrage confirmée par ${p.req.nom} (${nomContact(moiC)})`))
          return json(200, { ok: true })
        }
        await fetch(`${url}/rest/v1/cal_missions?id=eq.${m.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ pris_par: null, pris_at: null, alerte_at: null }) })
        apres(evenement(m.dossier_id, 'calibrage', m.pris_par, `${m.pris_par ?? 'Le calibreur'} ne peut plus : de nouveau libre (${nomContact(moiC)})`))
        return json(200, { ok: true })
      }
      return json(400, { error: 'Requête invalide.' })
    }

    type Dos = Record<string, unknown> & { id: string }
    const avecSuivi = async (ds: Dos[]) => {
      if (!ds.length) return []
      const ids = ds.map((d) => d.id).join(',')
      const [crs, phs, cl, fac] = await Promise.all([
        get<{ id: string; dossier_id: string; debut: string; choisi_at: string | null }>(`tech_creneaux?dossier_id=in.(${ids})&contact_id=eq.${contact}&annule_at=is.null&select=id,dossier_id,debut,choisi_at&order=debut`),
        // 10/12/2026 (audit) : seulement SES photos (un technicien qui reprend un dossier ne voit pas celles de l'ancien)
        get<{ id: string; dossier_id: string; phase: Phase; created_at: string; horo_at: string | null; horo_ref: string | null }>(`tech_photos?dossier_id=in.(${ids})&contact_id=eq.${contact}&select=id,dossier_id,phase,created_at,horo_at,horo_ref&order=created_at.desc`),
        get<{ dossier_id: string; step_key: string }>(`photos?dossier_id=in.(${ids})&origine=eq.client&step_key=in.(cl_bris_1,cl_bris_2,cl_bris_3)&select=dossier_id,step_key`),
        // 15/12/2026 : où en est SA facture pour chaque pose (reçue → en attente de paiement → payée), jamais le PDF ni les montants des autres
        get<{ dossier_id: string; contact_id: string | null; tech_factures: { payee_le: string | null } | null }>(`tech_poses?dossier_id=in.(${ids})&facture_id=not.is.null&select=dossier_id,contact_id,tech_factures(payee_le)`).catch(() => []),
      ])
      const factureDe = (id: string) => { const f = fac.find((x) => x.dossier_id === id && x.contact_id === contact)?.tech_factures; return f ? (f.payee_le ? { facture: 'payee', payee_le: f.payee_le } : { facture: 'attente' }) : { facture: null } }
      return ds.map((d) => ({ ...d, ...factureDe(d.id), creneaux: crs.filter((c) => c.dossier_id === d.id), photos: phs.filter((x) => x.dossier_id === d.id), client: [...new Set(cl.filter((x) => x.dossier_id === d.id).map((x) => x.step_key))] }))
    }
    if (!('id' in p.req)) {   // « liste »
      const ds = await get<Dos>(`dossiers?tech_contact_id=eq.${contact}&tech_envoye_at=not.is.null&purged_at=is.null&statut=neq.Annul%C3%A9&select=${CHAMPS}&order=tech_envoye_at.desc&limit=100`)
      return json(200, { dossiers: await avecSuivi(ds) })
    }
    // 10/12/2026 (audit) : dossier annulé → plus de fiche (coordonnées du client) ni d'action, même depuis une ancienne notification
    const d = (await get<Dos>(`dossiers?id=eq.${p.req.id}&tech_contact_id=eq.${contact}&tech_envoye_at=not.is.null&purged_at=is.null&statut=neq.Annul%C3%A9&select=${CHAMPS}`))[0]
    if (!d) return json(404, { error: 'Intervention introuvable.' })
    if (p.req.action === 'fiche') {
      // messagerie ouverte : SEULEMENT ses messages + ceux du bureau (CRM) / saisie (Noam) adressés au technicien (pour = technicien|tous, SQL 112). Jamais Réseau Glace (bot), appels, calibreur ; messages sans rôle exclus aussi
      const messages = d.tech_messagerie_at
        // 10/12/2026 (SQL 155) : seulement l'équipe (bureau, saisie), et seulement les messages partis (un message programmé n'apparaît qu'à son heure, un message annulé jamais)
        ? (await get<{ id: number; author_nom: string | null; author_role: string | null; body: string; created_at: string; vocal?: string | null; audio?: string | null; pour?: string | null; envoyer_at?: string | null; envoye_at?: string | null; annule_at?: string | null }>(`dossier_messages?dossier_id=eq.${d.id}&created_at=gte.${encodeURIComponent(String(d.tech_messagerie_at))}&or=(author_role.eq.technicien_app,and(author_role.in.(admin,operateur,saisie),pour.in.(technicien,tous)))&select=id,author_nom,author_role,body,created_at,vocal,pour,envoyer_at,envoye_at,annule_at&order=created_at&limit=300`))
          .filter(voitTechnicien).map(({ pour: _p, envoyer_at: _e, envoye_at: _v, annule_at: _a, ...m }) => m)
        : null
      // messages vocaux du bureau : lien d'écoute signé 1 h (le chemin du fichier n'est jamais envoyé)
      if (messages) for (const m of messages) {
        if (m.vocal) {
          const r = await fetch(`${url}/storage/v1/object/sign/dossier-docs/${m.vocal}`, { method: 'POST', headers: H, body: JSON.stringify({ expiresIn: 3600 }) }).catch(() => null)
          const j = r?.ok ? ((await r.json()) as { signedURL?: string }) : null
          m.audio = j?.signedURL ? `${url}/storage/v1${j.signedURL}` : null
        }
        delete m.vocal
      }
      const rdv = d.date_intervention ? [] : pourTechnicien(await creneauxDe(d.id))   // SQL 148 : créneaux à confirmer (« ★ Recommandé »)
      return json(200, { dossier: { ...(await avecSuivi([d]))[0], messages, rdv } })
    }
    if (p.req.action === 'message') {
      if (!d.tech_messagerie_at) return json(403, { error: 'La messagerie n’est pas ouverte pour ce dossier.' })
      if (!(await hit(`tech-msg:${contact}`, 60, 3600))) return json(429, { error: 'Trop de messages. Réessayez plus tard.' })
      try { await rpc('tech_message', { p_dossier: d.id, p_body: p.req.texte, p_nom: nomContact(await contactDe(contact)) }) } catch { return json(502, { error: 'Message non envoyé. Réessayez.' }) }
      return json(200, { ok: true })
    }
    // 09/12/2026 (SQL 148) : moteur de rendez-vous, réponse du technicien (Oui / Non) ou autre date proposée
    if (p.req.action === 'rdv_repondre' || p.req.action === 'rdv_proposer') {
      const q = p.req
      if (d.date_intervention) return json(409, { error: 'Le rendez-vous est déjà confirmé par le bureau.' })
      const nonT = blocageTech(d as { statut?: string | null; etape_bureau?: string | null; tech_done_at?: string | null }); if (nonT) return json(409, { error: nonT })
      if (q.action === 'rdv_repondre') {
        const w = await fetch(`${url}/rest/v1/rdv_creneaux?id=eq.${q.creneau}&dossier_id=eq.${d.id}&annule_at=is.null&confirme_at=is.null`, { method: 'PATCH', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify({ tech_ok: q.ok, tech_rep_at: new Date().toISOString() }) })
        if (!w.ok || !((await w.json()) as unknown[]).length) return json(404, { error: 'Créneau introuvable ou déjà réglé.' })
        apres(evenement(d.id, 'technicien', null, `${nomContact(await contactDe(contact))} : ${q.ok ? 'disponible' : 'pas disponible'} pour un créneau proposé`))
      } else {
        const deb = parisVersDate(q.date, q.heure), reg = await reglagesRdv()
        if (!deb || deb.getTime() < Date.now() + 2 * 3600_000) return json(400, { error: 'Choisissez une date à venir.' })
        if (d.calibrage_reponse !== 'oui' && d.calibrage_reponse !== 'non') return json(409, { error: 'Le bureau doit d’abord préciser le dossier. Réessayez plus tard.' })
        await ajouterCreneau(d.id, deb, reg.duree_pose_min, d.calibrage_reponse === 'oui', 'technicien', { tech_ok: true }, reg.tampon_calib_min)
        apres(evenement(d.id, 'technicien', null, `${nomContact(await contactDe(contact))} propose une pose ${quandFr(deb)}`))
      }
      await avancerMoteur(d.id)
      return json(200, { ok: true })
    }
    // 09/12/2026 (SQL 147) : « J'ai bien reçu les pièces » (sans photo ; avec photo : envoi ?upload=pieces)
    if (p.req.action === 'pieces') {
      if (!d.commande_at) return json(409, { error: 'Aucune commande de pièces enregistrée pour ce dossier.' })
      if (!d.pieces_recues_at) {
        await fetch(`${url}/rest/v1/dossiers?id=eq.${d.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ pieces_recues_at: new Date().toISOString() }) })
        apres(evenement(d.id, 'technicien', null, `${nomContact(await contactDe(contact))} : pièces bien reçues`))
      }
      return json(200, { ok: true })
    }
    // 15/12/2026 (SQL 159) : étape « Défauts déjà présents » terminée (photos prises) ou passée (« Aucun défaut / Passer »). Jamais bloquant.
    if (p.req.action === 'defauts') {
      const note = p.req.note
      const faites = await get<{ id: string }>(`tech_photos?dossier_id=eq.${d.id}&contact_id=eq.${contact}&phase=eq.${PHASE_DEFAUTS}&select=id`).catch(() => [])
      // la note va sur ses photos de défauts encore sans note (sans le SQL 159, la colonne n'existe pas : on garde la note dans l'historique)
      if (note && faites.length) await fetch(`${url}/rest/v1/tech_photos?dossier_id=eq.${d.id}&contact_id=eq.${contact}&phase=eq.${PHASE_DEFAUTS}&note=is.null`, { method: 'PATCH', headers: H, body: JSON.stringify({ note }) }).catch(() => null)
      apres(evenement(d.id, 'technicien', null, `${nomContact(await contactDe(contact))} : ${faites.length ? `${faites.length} défaut${faites.length > 1 ? 's' : ''} déjà présent${faites.length > 1 ? 's' : ''} relevé${faites.length > 1 ? 's' : ''} avant la pose (photos)` : 'aucun défaut relevé avant la pose (étape passée)'}${note ? ` · note : « ${note} »` : ''}`))
      return json(200, { ok: true, photos: faites.length })
    }
    // 09/12/2026 (SQL 146) : conseil météo (colle, précautions) ; recalculé à chaque ouverture (date, heure ou adresse changées = nouveau conseil)
    if (p.req.action === 'conseil') {
      const r = await conseilDe(d).catch(() => null)
      if (!r) return json(200, { ok: false, meteo: null })
      await fetch(`${url}/rest/v1/dossiers?id=eq.${d.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ colle_conseil: traceConseil(r.meteo, r.conseil) }) }).catch(() => null)
      const zn = zoneDossier(d as { vitrage?: string | null; elements_endommages?: string[] | null })
      const lib = typeof d.liberation_at === 'string' ? new Date(d.liberation_at) : null
      return json(200, { ok: true, meteo: r.meteo, conseil: r.conseil, colles: r.colles, reglages: r.reglages,
        choix: { colle_id: d.colle_utilisee_id ?? null, colle_nom: d.colle_utilisee_nom ?? null, pourquoi: d.colle_pourquoi ?? null, fin_pose_at: d.fin_pose_at ?? null, liberation_at: d.liberation_at ?? null },
        message: lib ? messageClient({ prenom: d.client_prenom as string | null, liberation: lib, adhesifsH: r.reglages.adhesifsH, quoi: zn.court, feminin: zn.feminin }) : null })
    }
    if (p.req.action === 'colle') {
      const q = p.req
      const r = await conseilDe(d).catch(() => null)
      const c = q.colle ? r?.colles.find((x) => x.id === q.colle) : undefined
      if (p.req.colle && !c) return json(400, { error: 'Colle introuvable dans le catalogue.' })
      const nom = c ? (c.marque ? `${c.nom} (${c.marque})` : c.nom) : (p.req.autre || null)
      if (!nom) return json(400, { error: 'Choisissez la colle utilisée.' })
      const auj = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
      const fin = parisVersDate(auj, p.req.fin)
      if (!fin || fin.getTime() > Date.now() + 15 * 60_000) return json(400, { error: 'Heure de fin de pose invalide (pas dans le futur).' })
      const niveau = r?.conseil.niveau ?? 'inconnu'
      const minutes = c ? immobilisation(c, niveau, r!.reglages) : Math.max(p.req.delai ?? 0, r?.conseil.immobilisationMin ?? 180)
      const lib = heureLiberation(fin, minutes)
      const patch = { colle_utilisee_id: c?.id ?? null, colle_utilisee_nom: nom, colle_pourquoi: p.req.pourquoi || null, fin_pose_at: fin.toISOString(), liberation_at: lib.toISOString(),
        ...(r ? { colle_conseil: traceConseil(r.meteo, r.conseil) } : {}) }
      const w = await fetch(`${url}/rest/v1/dossiers?id=eq.${d.id}`, { method: 'PATCH', headers: H, body: JSON.stringify(patch) })
      if (!w.ok) return json(502, { error: 'Enregistrement impossible. Réessayez.' })
      await evenement(d.id, 'technicien', null, `${nomContact(await contactDe(contact))} · colle : ${nom}${r?.conseil.conseillee && r.conseil.conseillee.id !== c?.id ? ` (conseillée : ${r.conseil.conseillee.nom}${p.req.pourquoi ? ` ; pourquoi : ${p.req.pourquoi}` : ''})` : ''} · fin de pose ${heureParis(fin)} · client libéré à ${heureParis(lib)} (${dureeTexte(minutes)})`).catch(() => null)
      const zn = zoneDossier(d as { vitrage?: string | null; elements_endommages?: string[] | null })
      return json(200, { ok: true, liberation_at: lib.toISOString(), minutes, message: messageClient({ prenom: d.client_prenom as string | null, liberation: lib, adhesifsH: r?.reglages.adhesifsH, quoi: zn.court, feminin: zn.feminin }) })
    }
    if (p.req.action === 'photo') {
      const ph = (await get<{ path: string }>(`tech_photos?id=eq.${p.req.photo}&dossier_id=eq.${d.id}&contact_id=eq.${contact}&select=path`))[0]
      const f = ph ? await fetch(`${url}/storage/v1/object/photos/${ph.path}`, { headers: H }) : null
      if (!f?.ok) return json(404, { error: 'Photo introuvable.' })
      return new Response(await f.arrayBuffer(), { status: 200, headers: { ...CORS, 'Content-Type': 'image/jpeg', 'Content-Disposition': 'inline', 'Cache-Control': 'no-store' } })
    }
    if (p.req.action === 'creneaux') {
      if (d.date_intervention) return json(409, { error: 'L’intervention a déjà une date validée par le bureau.' })
      const nonC = blocageTech(d as { statut?: string | null; etape_bureau?: string | null; tech_done_at?: string | null }); if (nonC) return json(409, { error: nonC })
      // les créneaux proposés avant (non choisis) sont remplacés
      await fetch(`${url}/rest/v1/tech_creneaux?dossier_id=eq.${d.id}&contact_id=eq.${contact}&annule_at=is.null&choisi_at=is.null`, { method: 'PATCH', headers: H, body: JSON.stringify({ annule_at: new Date().toISOString() }) })
      const ins = await fetch(`${url}/rest/v1/tech_creneaux`, { method: 'POST', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify(p.req.creneaux.map((x) => ({ dossier_id: d.id, contact_id: contact, debut: x }))) })
      if (!ins.ok) return json(502, { error: 'Envoi impossible. Réessayez.' })
      if (d.tech_demande) await fetch(`${url}/rest/v1/dossiers?id=eq.${d.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ tech_demande: null }) })
      const c = await contactDe(contact)
      apres(evenement(d.id, 'creneaux', nomContact(c), p.req.creneaux.map((x) => quandFr(new Date(x))).join(' ; ')))
      return json(200, { ok: true })
    }
    return json(400, { error: 'Requête invalide.' })
  } catch (e) {
    console.log(JSON.stringify({ erreur: 'technicien', detail: String((e as Error).message ?? '').slice(0, 60) }))
    return json(500, { error: 'Une erreur est survenue. Réessayez.' })
  }
})
