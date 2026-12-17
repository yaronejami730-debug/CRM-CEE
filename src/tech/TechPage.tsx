import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { nomsPhasesTech, photosTech, vueTech, zoneDossier } from '../../supabase/functions/_shared/photos-vitrage'
import Lecteur from '../ui/Lecteur'
import { referenceFacture } from '../../supabase/functions/_shared/factures-tech'
import { OuiNon } from '../ui/Choix'
import { DocViewerHost, openViewer } from '../lib/docViewer'
import { preparerPiece } from '../lib/pieceFichier'
import { abonnerPush, android, installee, iPhone, pushPossible } from '../saisie/webApp'
import { CRENEAUX, jourParis, parisVersDate, plusJours } from '../../supabase/functions/_shared/rappel-temps'
import { MAX_CRENEAUX, MAX_DEFAUTS, MAX_NOTE_DEFAUTS, MIN_CRENEAUX, NOM_PHASE, PHASE_DEFAUTS, PHASES_CONSTAT, RAISONS_SUSPENSION, SLOT_CLIENT, estHorodatee, nomVitrage, phasesFaites as fusion, phasesRequises, poseFaite, refLisible, type Phase, type RaisonSuspension } from '../../supabase/functions/technicien/lib'
import GuideCalibrage from './GuideCalibrage'
import CameraLive from './CameraLive'
import GuideIntervention from './GuideIntervention'
import InstallerApp from '../saisie/InstallerApp'
import { useRetourFerme } from './retourFerme'
import DateChamp from '../ui/DateChamp'
import './photos-familles.css'

// Web app du technicien (/tech/:jeton), 25/11/2026. Le technicien et sa secrétaire ouvrent le même lien, entrent le code à 4 chiffres,
// et voient les interventions envoyées par le bureau : ils proposent 1 à 3 dates, puis prennent les photos pour l'expert : le constat (impact, compteur, plaque), puis avant / pendant / après la pose (horodatées).
const FN_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/technicien`
const token = () => location.pathname.split('/')[2] ?? ''
/** Lien d'un calibreur (/calibreur/<jeton>, SQL 95) : même app, écran du calibreur */
const CAL = location.pathname.startsWith('/calibreur/')
const CLE = () => `tech-session:${token().slice(0, 12)}`
const lireSession = (): string => { try { const v = JSON.parse(localStorage.getItem(CLE()) ?? 'null') as { session: string; exp: number } | null; return v && v.exp > Date.now() ? v.session : '' } catch { return '' } }
const ecrireSession = (v: { session: string; exp: number } | null) => { try { if (v) localStorage.setItem(CLE(), JSON.stringify(v)); else localStorage.removeItem(CLE()) } catch { /* navigation privée */ } }

interface Creneau { id: string; debut: string; choisi_at: string | null }
interface Photo { id: string; phase: Phase; created_at: string; horo_at?: string | null; horo_ref?: string | null }
interface Msg { id: number; author_nom: string | null; author_role: string | null; body: string; created_at: string; /** message vocal : lien d'écoute (1 h) */ audio?: string | null }
interface Inter {
  /** 15/12/2026 : n° Réseau Glace (étiquette QR) */ rg_dossier?: string | null
  id: string; numero: string | null; statut: string; client_prenom: string | null; client_nom: string | null; client_telephone: string | null; client_email?: string | null
  client_adresse: string | null; rdv_adresse: string | null; rdv_commune: string | null; lieu_sinistre: string | null
  marque: string | null; modele: string | null; plaque: string | null; vin: string | null; vitrage: string | null; elements_endommages: string[] | null
  /** SQL 148 : moteur de rendez-vous */ rdv_moteur_at?: string | null; rdv?: { id: string; debut_pose: string; duree_pose_min: number; recommande: boolean; reponse: boolean | null }[]
  /** SQL 147 : commande des pièces (VSF ou Distrib/Breeze ; valeur « normale » en base) et réception confirmée par le technicien */ commande_type?: string | null; commande_at?: string | null; pieces_recues_at?: string | null
  date_intervention: string | null; heure_intervention: string | null; tech_envoye_at: string; tech_demande?: string | null; tech_messagerie_at?: string | null
  equipements?: Record<string, string> | null
  messages?: Msg[] | null
  creneaux: Creneau[]; photos: Photo[]; /** photos du constat déjà envoyées par le client (portail) */ client?: string[]
  /** le bureau a répondu « Oui » à « Un calibrage est-il nécessaire ? » (SQL 129) */ calibrage_requis?: boolean | null
  /** « Le client a-t-il envoyé toutes les photos ? » (SQL 130) */ photos_client?: string | null
  /** photos du constat choisies par le bureau (SQL 132) ; null = automatique */ tech_photos_demandees?: string[] | null
  /** 01/12/2026 : fin déclarée (photos complètes ou bureau) et pose suspendue par le bureau (SQL 133) */
  etape_bureau?: string | null; tech_done_at?: string | null; /** 01/12/2026 (SQL 135) : le bureau dit « vous pouvez nous facturer » */ tech_facturation_at?: string | null
  /** 15/12/2026 : sa facture pour cette pose : reçue (en attente de paiement) ou payée */ facture?: 'attente' | 'payee' | null; payee_le?: string | null
  pose_suspendue_at?: string | null; pose_suspendue_raison?: string | null; pose_suspendue_note?: string | null; pose_suspendue_rdv?: string | null
}

// Aperçu local (dev uniquement, ?apercu=1) : faux dossier pour régler l'affichage, sans serveur
const APERCU = import.meta.env.DEV && new URLSearchParams(location.search).has('apercu')
const FAUX: Inter = { id: 'f1', numero: 'D-26-0031', statut: 'Planifié', client_prenom: 'Mickaël', client_nom: 'Bod', client_telephone: '06 12 34 56 78', client_email: 'client@exemple.fr',
  client_adresse: '12 rue des Lilas, 91130 Ris-Orangis', rdv_adresse: null, rdv_commune: null, lieu_sinistre: null, marque: 'Peugeot', modele: '3008', plaque: 'AB-123-CD', vin: 'VF3MCYHZRKS123456',
  vitrage: 'pare_brise', elements_endommages: ['Pare-brise'], date_intervention: '2026-11-30', heure_intervention: '10:00', tech_envoye_at: new Date().toISOString(), equipements: { joint: 'non', capteur_pluie: 'oui' },
  messages: null, creneaux: [], photos: [{ id: 'p1', phase: 'constat_impact', created_at: new Date().toISOString() }], client: ['cl_bris_2'], calibrage_requis: true, photos_client: null }
function fauxAppel(body: Record<string, unknown>): unknown {
  if (body.action === 'info') return { nom: CAL ? 'Speed Calibrage' : 'Omar' }
  if (body.action === 'liste' && CAL) return { missions: [
    { id: 'm0', numero: 'D-26-0099', vehicule: 'Peugeot 3008', plaque: 'GH-123-AB', vin: null, vitrage: 'pare_brise', ville: 'Chaville', prevu_at: null, envoye_at: new Date().toISOString(), pris_par: null, rapport_at: null, confirme_at: null,
      client: 'Sophie Martin', telephone: '06 12 34 56 78', adresse: '12 rue des Lilas, 92370 Chaville', rdv: [{ id: 'r1', debut_calib: '2026-12-15T09:30:00Z', reponse: null }, { id: 'r2', debut_calib: '2026-12-17T14:30:00Z', reponse: null }] },
    { id: 'm1', numero: 'D-26-0031', vehicule: 'Peugeot 3008', plaque: 'AB-123-CD', vin: 'VF3MCYHZRKS123456', vitrage: 'pare_brise', ville: 'Ris-Orangis', prevu_at: '2026-11-30T09:00:00Z',
      envoye_at: new Date().toISOString(), pris_par: null, rapport_at: null, client: 'Mickaël Bod', telephone: '06 12 34 56 78', adresse: '12 rue des Lilas, 91130 Ris-Orangis', ref_vitrage: '8571AGNMVW1R', camera: 'oui', pose: '2026-11-30 09:00', annee: 2021, finition: 'GT Line 1.5 BlueHDi 130' },
    { id: 'm2', numero: 'D-26-0027', vehicule: 'Renault Clio', plaque: 'EF-456-GH', vin: null, vitrage: 'pare_brise', ville: 'Évry', prevu_at: '2026-11-26T13:30:00Z',
      envoye_at: new Date().toISOString(), pris_par: 'Karim B.', rapport_at: new Date().toISOString(), client: 'Julie Dupont', telephone: null, adresse: null }] }
  if (body.action === 'liste') return { dossiers: [FAUX, { ...FAUX, id: 'f2', numero: 'D-26-0043', client_prenom: 'Julie', client_nom: 'Dupont', calibrage_requis: false, date_intervention: null, photos: [] },
    { ...FAUX, id: 'f3', numero: 'D-26-0062', client_prenom: 'Jérémy', client_nom: 'B.', marque: 'BMW', date_intervention: null, photos: [], pose_suspendue_at: new Date().toISOString(), pose_suspendue_raison: 'rupture_piece', pose_suspendue_note: 'Pièce pas encore identifiée : en attente du retour des fournisseurs', pose_suspendue_rdv: 'jeudi 3 décembre à 15 h 00' },
    { ...FAUX, id: 'f4', numero: 'D-26-0050', client_prenom: 'Nadia', client_nom: 'K.', date_intervention: '2026-11-28', photos: [], statut: 'Posé', tech_done_at: new Date().toISOString() }] }
  if (body.action === 'conseil') return { ok: true, meteo: { temp: 4, tempMax: 6, humidite: 88, probaPluie: 55, pluieMm: 0.6, vent: 18 },
    conseil: { niveau: 'froid', pluie: true, conseillee: { id: 'c2', nom: 'Colle bi-composant', type: 'bi' }, plutotQue: { id: 'c1', nom: 'Colle standard' }, phrase: 'Vu la météo, il serait préférable d’utiliser Colle bi-composant plutôt que Colle standard.',
      explication: 'Par temps froid (4 °C), les colles mono-composant durcissent bien plus lentement : le temps de libération de l’étiquette n’est plus fiable. Une bi-composant prend presque comme d’habitude.', immobilisationMin: 180,
      precautions: ['Pluie prévue : posez à l’abri (parking couvert, garage) ou proposez un report. La baie et le vitrage doivent être bien secs avant d’encoller.', 'Gardez les cartouches au chaud (dans la cabine, pas dans le coffre) jusqu’à la pose.', 'Laissez les adhésifs 24 h.', 'Prévenez le client : pas de Karcher (lavage haute pression) ni de station de lavage pendant 48 h.'], horsPlage: [{ nom: 'Colle standard', raison: 'minimum 5 °C, il fera 4 °C' }] },
    colles: [{ id: 'c1', nom: 'Colle standard' }, { id: 'c2', nom: 'Colle bi-composant' }], choix: null, message: null }
  if (body.action === 'fiche') return { dossier: body.id === 'f3' ? { ...FAUX, id: 'f3', numero: 'D-26-0062', client_prenom: 'Jérémy', marque: 'BMW', date_intervention: null, pose_suspendue_at: new Date().toISOString(), pose_suspendue_raison: 'rupture_piece', pose_suspendue_note: 'Pièce pas encore identifiée : en attente du retour des fournisseurs', pose_suspendue_rdv: 'jeudi 3 décembre à 15 h 00' } : FAUX }
  return { ok: true }
}
async function appel<T>(body: Record<string, unknown>): Promise<T> {
  if (APERCU) return fauxAppel(body) as T
  let r: Response
  try { r = await fetch(FN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: token(), session: lireSession(), ...body }), cache: 'no-store', referrerPolicy: 'no-referrer' }) }
  catch { throw Object.assign(new Error('Connexion impossible. Vérifiez votre réseau puis réessayez.'), { status: 0 }) }
  const j = (await r.json().catch(() => ({}))) as T & { error?: string }
  if (r.status === 401 && body.action !== 'login') { ecrireSession(null); window.dispatchEvent(new Event('tech-session')) }
  if (!r.ok) throw Object.assign(new Error(j.error ?? 'Une erreur est survenue. Réessayez.'), { status: r.status })
  return j
}

/** 29/11/2026 : une page du guide d'intervention (image), seulement avec une session valide ; jamais de lien ni de cache */
async function pageGuide(page: number): Promise<{ blob: Blob; total: number }> {
  if (APERCU) {   // aperçu local (dev seulement) : vraies pages lues par le serveur de dev, chemin calculé pour ne jamais entrer dans le build
    const m = (await import(/* @vite-ignore */ ['', 'supabase', 'functions', 'technicien', 'guide-pages.ts'].join('/'))) as { GUIDE_PAGES: string[] }
    const bin = Uint8Array.from(atob(m.GUIDE_PAGES[page - 1]), (c) => c.charCodeAt(0))
    return { blob: new Blob([bin], { type: 'image/webp' }), total: m.GUIDE_PAGES.length }
  }
  let r: Response
  try { r = await fetch(FN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: token(), session: lireSession(), action: 'guide', page }), cache: 'no-store', referrerPolicy: 'no-referrer' }) }
  catch { throw new Error('Connexion impossible. Vérifiez votre réseau puis réessayez.') }
  if (!r.ok) {
    if (r.status === 401) { ecrireSession(null); window.dispatchEvent(new Event('tech-session')) }
    throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? 'Guide indisponible. Réessayez.')
  }
  return { blob: await r.blob(), total: Number(r.headers.get('X-Guide-Pages')) || 1 }
}

const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', ...o })
const quand = (iso: string) => `${fmt({ weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso))} · ${fmt({ hour: '2-digit', minute: '2-digit' }).format(new Date(iso))}`
const rdv = (d: Inter) => d.date_intervention ? `${fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${d.date_intervention.slice(0, 10)}T12:00:00Z`))}${d.heure_intervention ? ` à ${d.heure_intervention.slice(0, 5).replace(':', ' h ')}` : ''}` : ''
const client = (d: Inter) => [d.client_prenom, d.client_nom].filter(Boolean).join(' ') || `Dossier ${d.numero ?? ''}`
const lieu = (d: Inter) => d.rdv_adresse || d.client_adresse || d.rdv_commune || d.lieu_sinistre || ''
const phasesFaitesClient = (d: Inter) => fusion(d.photos.map((p) => p.phase), d.client ?? [], d.tech_photos_demandees)
const requises = (d: Inter) => phasesRequises(d.photos_client, d.tech_photos_demandees)
type Etat = 'planifier' | 'attente' | 'planifiee' | 'terminee' | 'suspendue'
// 01/12/2026 : « Terminée » aussi quand le bureau l'a déclarée (Pose terminée), quand le statut est Posé (ou après) ou l'étape « terminée »
const etat = (d: Inter): Etat => poseFaite(d) || requises(d).every((p) => phasesFaitesClient(d).has(p)) ? 'terminee' : d.pose_suspendue_at ? 'suspendue' : d.date_intervention ? 'planifiee' : d.creneaux.length ? 'attente' : 'planifier'
const ETAT: Record<Etat, { txt: string; cls: string }> = {
  planifier: { txt: 'Créneaux à proposer', cls: 'e-attente_documents' }, attente: { txt: 'Créneaux envoyés · en attente du bureau', cls: 'e-attente_verif_rg' },
  planifiee: { txt: 'Date confirmée', cls: 'e-acceptation' }, terminee: { txt: 'Terminée · facture pas encore demandée', cls: 'e-intervention' }, suspendue: { txt: 'Pose suspendue', cls: 'e-attente_documents' },
}

/** URL avec « / » final (portée du manifeste) et manifeste propre au lien */
function preparerWebApp(): void {
  if (/^\/(tech|calibreur)\/[^/]+$/.test(location.pathname)) history.replaceState(history.state, '', `${location.pathname}/${location.search}`)
  const lien = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')
  if (lien) lien.setAttribute('href', 'manifest.webmanifest')
  else { const l = document.createElement('link'); l.rel = 'manifest'; l.href = 'manifest.webmanifest'; document.head.appendChild(l) }
  for (const [n, v] of [['apple-mobile-web-app-capable', 'yes'], ['mobile-web-app-capable', 'yes'], ['apple-mobile-web-app-title', CAL ? 'EPB Calibreur' : 'EPB Technicien'], ['robots', 'noindex, nofollow']]) {
    const m = document.createElement('meta'); m.name = n; m.content = v; document.head.appendChild(m)
  }
  document.title = `${CAL ? 'Calibreur' : 'Technicien'} · Eco Habitat`
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="portal apporteur tech-app"><img src="/logo-couleur.png" alt="Eco Habitat" className="logo" />{children}<DocViewerHost /></div>
}

export default function TechPage() {
  const [session, setSession] = useState(() => (APERCU ? 'apercu' : lireSession()))
  const [fatal, setFatal] = useState('')
  const [nom, setNom] = useState('')
  const [id, setId] = useState(() => new URLSearchParams(location.search).get('id') ?? '')
  const ouvrir = (i: string) => { history.pushState(null, '', i ? `?id=${i}` : location.pathname); setId(i); window.scrollTo({ top: 0 }) }
  useEffect(() => {
    preparerWebApp()
    appel<{ nom: string }>({ action: 'info' }).then((r) => setNom(r.nom))
      .catch((e: Error & { status?: number }) => setFatal(e.status === 404 ? 'Ce lien n’est plus valable. Demandez un nouveau lien à Eco Habitat.' : e.message))
    const retour = () => setId(new URLSearchParams(location.search).get('id') ?? '')
    const sortie = () => setSession('')
    window.addEventListener('popstate', retour); window.addEventListener('tech-session', sortie)
    return () => { window.removeEventListener('popstate', retour); window.removeEventListener('tech-session', sortie) }
  }, [])
  if (fatal) return <Shell><div className="card"><h1>Lien indisponible</h1><p className="muted">{fatal}</p></div></Shell>
  if (!session) return <Shell><Code nom={nom} onOk={(v) => { ecrireSession(v); setSession(v.session) }} /></Shell>
  if (CAL) return <Shell><CalAccueil nom={nom} /></Shell>
  if (id) return <Shell><Fiche id={id} nom={nom} onRetour={() => ouvrir('')} /></Shell>
  return <Shell><Accueil nom={nom} onOuvrir={ouvrir} /></Shell>
}

function Code({ nom, onOk }: { nom: string; onOk: (v: { session: string; exp: number }) => void }) {
  const [code, setCode] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  async function valider(c: string) {
    setBusy(true); setErr('')
    try { onOk(await appel<{ session: string; exp: number }>({ action: 'login', code: c })) } catch (e) { setErr((e as Error).message); setCode('') }
    setBusy(false)
  }
  return (
    <div className="card step-card">
      <h1>{nom ? `Bonjour ${nom}` : CAL ? 'Espace calibreur' : 'App technicien'}</h1>
      <p className="muted">Entrez le code à 4 chiffres reçu par SMS ou par e-mail.</p>
      <input value={code} type="password" inputMode="numeric" autoComplete="one-time-code" maxLength={4} autoFocus disabled={busy} aria-label="Code d’accès" className="tech-code"
        onChange={(e) => { const c = e.target.value.replace(/\D/g, ''); setCode(c); if (c.length === 4) void valider(c) }} />
      {err && <p className="error" role="alert">{err}</p>}
      <button type="button" className="btn primary" disabled={busy} onClick={() => (code.length === 4 ? void valider(code) : setErr('Le code a 4 chiffres.'))}>{busy ? 'Vérification…' : 'Entrer'}</button>
    </div>
  )
}

function Accueil({ nom, onOuvrir }: { nom: string; onOuvrir: (id: string) => void }) {
  const [liste, setListe] = useState<Inter[] | null>(null), [err, setErr] = useState(''), [vapid, setVapid] = useState('')
  const charger = useCallback(() => { appel<{ dossiers: Inter[] }>({ action: 'liste' }).then((r) => { setListe(r.dossiers); setErr('') }).catch((e: Error) => setErr(e.message)) }, [])
  useEffect(() => {
    charger(); appel<{ vapid: string }>({ action: 'config' }).then((r) => setVapid(r.vapid)).catch(() => undefined)
    const v = () => { if (!document.hidden) charger() }
    const t = setInterval(v, 20_000)   // mise à jour toute seule (nouvelle intervention, date validée par le bureau)
    document.addEventListener('visibilitychange', v); return () => { clearInterval(t); document.removeEventListener('visibilitychange', v) }
  }, [charger])
  const groupes: [string, Inter[]][] = liste ? [
    ['À planifier', liste.filter((d) => etat(d) === 'planifier' || etat(d) === 'attente')],
    ['Suspendues', liste.filter((d) => etat(d) === 'suspendue')],
    ['Interventions prévues', liste.filter((d) => etat(d) === 'planifiee').sort((a, b) => `${a.date_intervention}${a.heure_intervention}`.localeCompare(`${b.date_intervention}${b.heure_intervention}`))],
    ['Terminées', liste.filter((d) => etat(d) === 'terminee').slice(0, 20)],
  ] : []
  return (
    <div className="card step-card">
      <h1>Mes interventions</h1>
      {nom && <p className="muted small">{nom}</p>}
      <Notifications vapid={vapid} />
      <GuideIntervention chargerPage={pageGuide} nom={nom} />
      {err && <p className="error" role="alert">{err}</p>}
      {!liste && !err && <p className="muted">Chargement…</p>}
      {liste && liste.length === 0 && <p className="muted">Aucune intervention pour le moment. Vous recevrez une notification dès que le bureau vous en envoie une.</p>}
      {groupes.filter(([, l]) => l.length).map(([titre, l]) => (
        <section key={titre} className="tech-groupe">
          <h2>{titre} <span className="muted small">({l.length})</span></h2>
          {l.map((d) => (
            <button key={d.id} type="button" className="tech-ligne" onClick={() => onOuvrir(d.id)}>
              <span className="tech-ligne-haut"><b>{client(d)}</b><span className={`etape ${ETAT[etat(d)].cls}`}>{d.facture === 'payee' && etat(d) === 'terminee' ? '✅ Payée' : d.facture === 'attente' && etat(d) === 'terminee' ? '🧾 Facture reçue · en attente de paiement' : d.tech_facturation_at && etat(d) === 'terminee' ? '💶 À facturer · envoyez votre facture' : ETAT[etat(d)].txt}</span></span>
              <span className="muted small">{[d.rdv_commune || d.lieu_sinistre, nomVitrage(d.vitrage), [d.marque, d.modele].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}</span>
              {d.date_intervention && <span className="tech-rdv">📅 {rdv(d)}</span>}
            </button>
          ))}
        </section>
      ))}
    </div>
  )
}

function Notifications({ vapid }: { vapid: string }) {
  const [etatN, setEtatN] = useState<'' | 'busy' | 'ok'>(() => (pushPossible() && Notification.permission === 'granted' ? 'ok' : ''))
  const [err, setErr] = useState(''), [test, setTest] = useState('')
  const pour = CAL ? 'les véhicules à calibrer' : 'les interventions'
  const repli = 'Vous serez prévenu par e-mail.'
  useEffect(() => {   // déjà autorisées : l'abonnement est renvoyé (il change parfois)
    if (etatN === 'ok' && vapid) void abonnerPush(vapid).then((sub) => appel({ action: 'abonner', sub })).catch(() => undefined)
  }, [etatN, vapid])
  // 30/11/2026 : invitation à installer sur iPhone ET Android (le clic sur la notification ouvre alors l'app, pas le navigateur)
  // 02/12/2026 : une fois activées, le bouton disparaît (une ligne discrète suffit)
  if (etatN === 'ok' && CAL) return <p className="muted small">🔔 Notifications activées sur ce téléphone.</p>
  if (etatN === 'ok') return <>
    <p className="muted small">🔔 Notifications activées sur ce téléphone.</p>
    <button type="button" className="btn saisie-notif" disabled={test === '…'} onClick={async () => {
      setTest('…')
      try { const r = await appel<{ push?: number }>({ action: 'test' }); setTest(r.push ? 'Notification envoyée : elle arrive dans quelques secondes (fermez l’app pour bien la voir).' : `Pas de notification possible sur ce téléphone. ${repli}`) } catch (e) { setTest((e as Error).message) }
    }}>📣 Envoyer une notification test</button>
    {test && test !== '…' && <p className="muted small" role="status">{test}</p>}
    <InstallerApp pour={pour} />
  </>
  if (CAL && !installee() && (iPhone() || android())) return <ProcedureNotifs />
  if (iPhone() && !installee()) return <InstallerApp pour={pour} />
  if (!pushPossible()) return <p className="muted small">{iPhone() ? 'Notifications impossibles sur cette version d’iOS (16.4 minimum : Réglages → Général → Mise à jour logicielle).' : 'Ce navigateur ne reçoit pas les notifications.'} {repli}</p>
  if (Notification.permission === 'denied') return <p className="tech-astuce">🔕 Notifications bloquées : Réglages du téléphone → Notifications → {CAL ? 'EPB Calibreur' : 'EPB Technicien'} (ou le navigateur) → Autoriser, puis rouvrez l’app. {repli}</p>
  return (
    <div>
      <button type="button" className="btn saisie-notif" disabled={etatN === 'busy'} onClick={async () => {
        setEtatN('busy'); setErr('')
        try { const sub = await abonnerPush(vapid, repli); await appel({ action: 'abonner', sub }); setEtatN('ok') } catch (e) { setErr((e as Error).message); setEtatN('') }
      }}>🔔 {etatN === 'busy' ? 'Activation…' : 'Activer les notifications'}</button>
      {err && <p className="error small" role="alert">{err}</p>}
      <InstallerApp pour={pour} />
    </div>
  )
}

/** 02/12/2026 : calibreur, la marche à suivre pour recevoir les notifications (installer l'app sur l'écran d'accueil d'abord) */
function ProcedureNotifs() {
  // l'encadré bleu s'efface 24 h après la première ouverture (il reste « Comment installer ? » à toucher)
  const [vu] = useState(() => { try { const v = Number(localStorage.getItem('cal-proc-vu')); if (v) return v; localStorage.setItem('cal-proc-vu', String(Date.now())) } catch { /* rien */ } return Date.now() })
  const [voir, setVoir] = useState(false)
  if (Date.now() - vu > 24 * 3600_000 && !voir) return <button type="button" className="link-inline small" onClick={() => setVoir(true)}>🔔 Comment recevoir les notifications ?</button>
  return (
    <div className="cal-proc">
      <b>🔔 Pour être prévenu de chaque nouveau client</b>
      <ol>
        <li><b>Installez l’app sur l’écran d’accueil</b> :{iPhone()
          ? <> dans <b>Safari</b>, touchez <b>⋯</b> ou <b>Partager</b> (le carré avec la flèche ⬆️) en bas, puis <b>« Sur l’écran d’accueil »</b> → <b>Ajouter</b>.</>
          : <> menu <b>⋮</b> du navigateur → <b>« Installer l’application »</b> (ou « Ajouter à l’écran d’accueil »).</>}</li>
        <li><b>Fermez cette page</b> et ouvrez l’app depuis sa nouvelle <b>icône</b> sur l’écran d’accueil.</li>
        <li>Touchez <b>« Activer les notifications »</b> puis <b>Autoriser</b>. Le bouton disparaît ensuite : c’est fait.</li>
      </ol>
      {android() && <InstallerApp pour="les véhicules à calibrer" className="muted small" />}
    </div>)
}

function Fiche({ id, nom, onRetour }: { id: string; nom: string; onRetour: () => void }) {
  const [d, setD] = useState<Inter | null>(null), [err, setErr] = useState('')
  const charger = useCallback(() => appel<{ dossier: Inter }>({ action: 'fiche', id }).then((r) => { setD(r.dossier); setErr('') }).catch((e: Error) => setErr(e.message)), [id])
  useEffect(() => {
    void charger()
    const v = () => { if (!document.hidden) void charger() }
    const t = setInterval(v, 20_000)
    document.addEventListener('visibilitychange', v); return () => { clearInterval(t); document.removeEventListener('visibilitychange', v) }
  }, [charger])
  if (!d) return <div className="card step-card"><button type="button" className="btn ghost small saisie-retour" onClick={onRetour}>‹ Mes interventions</button>{err ? <p className="error">{err}</p> : <p className="muted">Chargement…</p>}</div>
  const tel = (d.client_telephone ?? '').replace(/[^\d+]/g, '')
  const adr = lieu(d)
  const oui = (k: 'joint' | 'capteur_pluie') => <span className={`tech-oui-non ${d.equipements?.[k] ?? 'verifier'}`}>{d.equipements?.[k] === 'oui' ? '✓ Oui' : d.equipements?.[k] === 'non' ? '✕ Non' : '? À vérifier'}</span>
  // 28/11/2026 : fiche aérée, en blocs séparés (en-tête, client, véhicule, guide, photos, messages)
  return (
    <div className="tf">
      <button type="button" className="tf-retour" onClick={onRetour}>‹ Mes interventions</button>

      <section className="tf-tete">
        <div className="tf-tete-haut"><span className={`etape ${ETAT[etat(d)].cls}`}>{ETAT[etat(d)].txt}</span>{d.numero && <span className="tf-num">Dossier {d.numero}</span>}</div>
        <h1>{client(d)}</h1>
        <p className="tf-sous">{[d.marque, d.modele].filter(Boolean).join(' ')}{d.plaque ? ` · ${d.plaque}` : ''}</p>
        {d.date_intervention && <div className="tf-rdv"><span>Rendez-vous</span><b>{rdv(d).charAt(0).toUpperCase() + rdv(d).slice(1)}</b></div>}
      </section>

      {d.facture === 'payee' ? <p className="tf-facturer" role="status"><b>✅ Facture payée{d.payee_le ? ` le ${new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${d.payee_le}T00:00:00Z`))}` : ''}</b>Merci !</p>
        : d.facture === 'attente' ? <p className="tf-facturer" role="status"><b>🧾 Facture reçue · en attente de paiement</b>Le bureau a bien enregistré votre facture. Vous serez payé selon les délais du contrat.</p>
        : d.tech_facturation_at && <DeposerFacture d={d} onFait={charger} />}
      {etat(d) === 'suspendue' && <p className="tf-suspendue" role="status"><b>⏸ Pose suspendue par le bureau</b>{RAISONS_SUSPENSION[d.pose_suspendue_raison as RaisonSuspension] ?? 'Raison non précisée'}{d.pose_suspendue_note ? ` : ${d.pose_suspendue_note}` : ''}.{d.pose_suspendue_rdv ? ` Rendez-vous du ${d.pose_suspendue_rdv} annulé : ne vous déplacez pas.` : ''} Le bureau vous préviendra de la suite.</p>}
      {d.calibrage_requis && etat(d) !== 'terminee' && <BandeauCalibrage />}
      {d.commande_at && etat(d) !== 'terminee' && <Pieces d={d} onFait={charger} />}
      {/* 15/12/2026 : étiquette QR à coller sur le pare-brise (plusieurs vitrages en stock : pas de mélange) */}
      {etat(d) !== 'terminee' && <EtiquetteQr d={d} />}
      {/* 15/12/2026 : conseil météo retiré */}

      <section className="tf-bloc">
        <h2>Le client</h2>
        {tel && <a className="tf-appel" href={`tel:${tel}`}>📞 Appeler {d.client_prenom || 'le client'} · {d.client_telephone}</a>}
        {adr && <a className="tf-adresse" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(adr)}`} target="_blank" rel="noreferrer"><span>📍</span><span>{adr}<small>Ouvrir l’itinéraire</small></span></a>}
        {d.client_email && <p className="tf-ligne"><span>E-mail</span><a href={`mailto:${d.client_email}`}>{d.client_email}</a></p>}
      </section>

      <section className="tf-bloc">
        <h2>Le véhicule</h2>
        <div className="tf-grille">
          <div><span>Marque</span><b>{d.marque || '—'}</b></div>
          <div><span>Modèle</span><b>{d.modele || '—'}</b></div>
          <div><span>Plaque</span>{d.plaque ? <b className="tech-plaque">{d.plaque}</b> : <b>—</b>}</div>
          <div><span>À remplacer</span><b>{d.elements_endommages?.length ? d.elements_endommages.join(', ') : nomVitrage(d.vitrage) || '—'}</b></div>
          <div className="large"><span>VIN</span>{d.vin ? <b className="tech-vin">{d.vin}</b> : <b>—</b>}</div>
          <div><span>Besoin d’un joint ?</span>{oui('joint')}</div>
          <div><span>Capteur de pluie ?</span>{oui('capteur_pluie')}</div>
        </div>
      </section>

      {!d.date_intervention && etat(d) !== 'terminee' && etat(d) !== 'suspendue' && <section className="tf-bloc">{d.rdv_moteur_at ? <RdvTech d={d} onFait={charger} /> : <Creneaux d={d} onFait={charger} />}</section>}

      {/* 15/12/2026 (propriétaire) : à CHAQUE pose, rappel du nouveau guide et de la vérification du véhicule avant de poser */}
      {etat(d) !== 'terminee' && etat(d) !== 'suspendue' && <section className="tf-bloc tf-avant-pose" aria-label="Avant de poser">
        <h2>⚠️ Avant de poser ce pare-brise</h2>
        <ol>
          <li><b>Relisez le guide d’intervention</b> (nouvelle version) : bouton « Lire le guide » ci-dessous.</li>
          <li><b>Faites le tour du véhicule avec le client</b> : rayures, impacts, bosses, joints, tableau de bord, garnitures, montants autour du pare-brise.</li>
          <li><b>Photographiez chaque défaut déjà présent</b> dans l’étape « 🔍 Défauts déjà présents sur le véhicule » (plus bas, facultative), avant de toucher au véhicule. Ces photos nous protègent si le client conteste après l’intervention.</li>
        </ol>
        <button type="button" className="pf-aller" onClick={() => document.getElementById('tf-defauts')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>🔍 Aller aux défauts du véhicule ›</button>
      </section>}
      <GuideIntervention chargerPage={pageGuide} nom={nom} compact />
      <section className="tf-bloc"><Photos d={d} onFait={charger} /></section>
      {d.messages && <section className="tf-bloc"><Messagerie d={d} onFait={charger} /></section>}
    </div>
  )
}

function Creneaux({ d, onFait }: { d: Inter; onFait: () => Promise<unknown> }) {
  const aujourdHui = jourParis()
  // 14 jours ouvrés (sans dimanche) ; aujourd'hui seulement s'il reste un créneau (dernier à 19 h, au moins 30 min d'avance)
  const jours = Array.from({ length: 21 }, (_, i) => plusJours(aujourdHui, i))
    .filter((j) => new Date(`${j}T12:00:00Z`).getUTCDay() !== 0)
    .filter((j) => j !== aujourdHui || (parisVersDate(j, '19:00')?.getTime() ?? 0) > Date.now() + 30 * 60_000)
    .slice(0, 14)
  const [jour, setJour] = useState(jours[0] ?? aujourdHui)
  const [choix, setChoix] = useState<string[]>([])   // ISO
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [modif, setModif] = useState(false)
  const heures = ['08:00', '08:30', ...CRENEAUX]
  const ajouter = (h: string) => {
    const t = parisVersDate(jour, h); if (!t) return
    const iso = t.toISOString()
    setChoix((c) => (c.includes(iso) ? c.filter((x) => x !== iso) : c.length >= MAX_CRENEAUX ? c : [...c, iso].sort()))
    setErr('')
  }
  async function envoyer() {
    if (choix.length < MIN_CRENEAUX) { setErr('Choisissez au moins une date.'); return }
    setBusy(true); setErr('')
    try { await appel({ action: 'creneaux', id: d.id, creneaux: choix }); setChoix([]); setModif(false); await onFait() } catch (e) { setErr((e as Error).message) }
    setBusy(false)
  }
  if (d.creneaux.length && !modif) return (
    <div className="tech-bloc">
      <h2>Vos créneaux proposés</h2>
      <ul className="tech-creneaux">{d.creneaux.map((c) => <li key={c.id}>🕒 {quand(c.debut)}</li>)}</ul>
      <p className="muted small">Le bureau valide un créneau avec le client : vous recevez une notification dès qu’il est confirmé.</p>
      <button type="button" className="btn" onClick={() => setModif(true)}>Proposer d’autres créneaux</button>
    </div>
  )
  const maintenant = Date.now() + 30 * 60_000
  const parJour = (j: string) => choix.filter((x) => jourParis(new Date(x)) === j).length
  const groupes: [string, string[]][] = [['Matin', heures.filter((h) => h < '12:00')], ['Après-midi', heures.filter((h) => h >= '12:00')]]
  const plein = choix.length >= MAX_CRENEAUX
  return (
    <div className="tech-bloc tc">
      {d.tech_demande && !d.creneaux.length && <p className="tech-astuce">↻ <b>Le bureau demande d’autres dates :</b> {d.tech_demande}</p>}
      <div className="tc-tete">
        <h2>Vos disponibilités</h2>
        <span className={`tc-compteur${choix.length ? ' ok' : ''}`}>{choix.length} / {MAX_CRENEAUX}</span>
      </div>
      <p className="muted small">Proposez jusqu’à {MAX_CRENEAUX} dates (1 minimum) : choisissez un jour, puis une heure.</p>

      <div className="tc-jours" role="tablist" aria-label="Jour">{jours.map((j) => {
        const dt = new Date(`${j}T12:00:00Z`), n = parJour(j)
        return (
          <button key={j} type="button" role="tab" aria-selected={j === jour} className={`tc-jour${j === jour ? ' on' : ''}`} onClick={() => setJour(j)}>
            <span className="tc-js">{j === aujourdHui ? 'auj.' : fmt({ weekday: 'short' }).format(dt).replace('.', '')}</span>
            <span className="tc-jn">{fmt({ day: 'numeric' }).format(dt)}</span>
            <span className="tc-jm">{fmt({ month: 'short' }).format(dt).replace('.', '')}</span>
            {n > 0 && <span className="tc-badge">{n}</span>}
          </button>)
      })}</div>

      <p className="tc-jour-titre">{fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${jour}T12:00:00Z`))}</p>
      {groupes.map(([titre, hs]) => (
        <div key={titre} className="tc-groupe">
          <span className="tc-groupe-titre">{titre}</span>
          <div className="tc-heures">{hs.map((h) => {
            const t = parisVersDate(jour, h), iso = t?.toISOString() ?? ''
            return <button key={h} type="button" disabled={!t || t.getTime() < maintenant || (plein && !choix.includes(iso))} aria-pressed={choix.includes(iso)} className={`tc-heure${choix.includes(iso) ? ' on' : ''}`} onClick={() => ajouter(h)}>{h.replace(':', 'h')}</button>
          })}</div>
        </div>))}

      {choix.length > 0 && <div className="tc-choix">
        <span className="tc-groupe-titre">Vos créneaux</span>
        {choix.map((x) => (
          <div key={x} className="tc-pastille">
            <span>{quand(x)}</span>
            <button type="button" aria-label="Retirer ce créneau" onClick={() => setChoix((c) => c.filter((y) => y !== x))}>✕</button>
          </div>))}
      </div>}
      {err && <p className="error" role="alert">{err}</p>}
      <button type="button" className={`btn primary saisie-gros tc-envoyer${choix.length ? '' : ' attente'}`} disabled={busy} onClick={() => void envoyer()}>
        {busy ? 'Envoi…' : choix.length ? `Envoyer ${choix.length > 1 ? `mes ${choix.length} dates` : 'cette date'}` : 'Choisissez une date'}
      </button>
      {modif && <button type="button" className="btn ghost small" onClick={() => { setModif(false); setChoix([]) }}>Annuler</button>}
    </div>
  )
}

/** Conversation du dossier avec le bureau, quand le bureau l'a ouverte (SQL 94) */
function Messagerie({ d, onFait }: { d: Inter; onFait: () => Promise<unknown> }) {
  const [txt, setTxt] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const fin = useRef<HTMLDivElement>(null)
  useEffect(() => { fin.current?.scrollIntoView({ block: 'nearest' }) }, [d.messages?.length])
  async function envoyer() {
    const texte = txt.trim(); if (!texte) return
    setBusy(true); setErr('')
    try { await appel({ action: 'message', id: d.id, texte }); setTxt(''); await onFait() } catch (e) { setErr((e as Error).message) }
    setBusy(false)
  }
  return (
    <div className="tech-bloc">
      <h2>💬 Messages avec le bureau</h2>
      <div className="tm-liste">
        {!d.messages?.length && <p className="muted small">Aucun message pour l’instant. Écrivez au bureau ci-dessous.</p>}
        {d.messages?.map((m) => (
          <div key={m.id} className={`tm-bulle${m.author_role === 'technicien_app' ? ' moi' : ''}`}>
            <small>{m.author_role === 'technicien_app' ? 'Vous' : m.author_nom ?? 'Bureau'} · {fmt({ day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(m.created_at))}</small>{m.audio ? <Lecteur src={m.audio} label="Message vocal" /> : m.body}
          </div>))}
        <div ref={fin} />
      </div>
      <div className="tm-ecrire">
        <textarea rows={2} maxLength={2000} value={txt} onChange={(e) => setTxt(e.target.value)} placeholder="Votre message au bureau" />
        <button type="button" className="btn primary" disabled={busy || !txt.trim()} onClick={() => void envoyer()}>{busy ? '…' : 'Envoyer'}</button>
      </div>
      {err && <p className="error small">{err}</p>}
    </div>
  )
}

// Icônes des boutons photo (traits, 20 px)
const ic = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true }
const IcPhoto = () => <svg {...ic}><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" /><circle cx="12" cy="13.5" r="3.5" /></svg>
const IcOeil = () => <svg {...ic}><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>

// 28/11/2026 : photos en DEUX phases, prises UNIQUEMENT avec l'appareil photo de l'app (aucune galerie, aucun fichier).
//  Phase 1 · Constat (non horodaté) : si le client a déjà envoyé la photo par son lien, rien à faire.
//  Phase 2 · La pose : horodatée par le serveur (heure, dossier, plaque, étape, référence de signature imprimées sur la photo).
const AIDE_PB: Record<Phase, string> = {
  constat_impact: 'Gros plan sur l’impact ou la fissure, bien net', constat_compteur: 'Le compteur allumé, kilométrage lisible', constat_plaque: 'Le véhicule de face, plaque bien lisible',
  avant: 'De face, plaque visible, pare-brise abîmé encore en place', pendant: 'De face, plaque visible, pare-brise déposé', apres: 'De face, plaque visible, nouveau pare-brise posé',
  repere_trace: 'Le calque scotché au toit, triangle tracé au marqueur (ancien pare-brise en place)', repere_pose: 'Le calque reposé : le triangle du nouveau pare-brise épouse le tracé', pieces: 'Les pièces reçues, étiquettes lisibles',
  defauts: 'Le défaut déjà présent (rayure, impact, bosse, joint, tableau de bord…) : en gros plan, net, sans reflet'
}
const heureParis = (d: Date) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(d).replace(' ', ' · ')
async function sha256Texte(t: string) { const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)); return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('') }

const IcCamera = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="7" width="13" height="10" rx="2" /><path d="M16 11l5-3v8l-5-3" /></svg>

/** 28/11/2026 : bouton « Guide calibrage » (plein écran), seulement quand le bureau a dit qu'il y a un calibrage */
export function BandeauCalibrage(_: { compact?: boolean }) {
  const [ouvert, setOuvert] = useState(false)
  useRetourFerme(ouvert, () => setOuvert(false))
  useEffect(() => {
    if (!ouvert) return
    const echap = (e: KeyboardEvent) => { if (e.key === 'Escape') setOuvert(false) }
    document.addEventListener('keydown', echap); document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', echap); document.body.style.overflow = '' }
  }, [ouvert])
  return (
    <>
      <div className="tech-guide-carte">
        <span className="tech-calib-ic"><IcCamera /></span>
        <span className="tech-guide-carte-txt"><b>Guide calibrage</b><small>Ce véhicule a une caméra à calibrer après la pose. Le guide montre comment repérer la place exacte du support caméra avant de déposer l’ancien pare-brise, pour que le calibreur la retrouve au bon endroit.</small></span>
        <button type="button" className="tech-calib-btn" onClick={() => setOuvert(true)}>Ouvrir</button>
      </div>
      {ouvert && <div className="tech-guide" role="dialog" aria-modal="true" aria-label="Guide : poser le pare-brise pour un calibrage réussi">
        <div className="tech-guide-tete">
          <button type="button" className="cam-x" onClick={() => setOuvert(false)} aria-label="Fermer le guide">✕</button>
          <div><b>Guide calibrage</b><small>Poser parfaitement le pare-brise pour un calibrage réussi</small></div>
        </div>
        <div className="tech-guide-corps"><GuideCalibrage /></div>
        <div className="tech-guide-bas"><button type="button" className="cam-btn" onClick={() => setOuvert(false)}>J’ai compris</button></div>
      </div>}
    </>
  )
}

/** 09/12/2026 (SQL 148) : rendez-vous proposés au technicien (« ★ Recommandé »), Oui / Non, ou une autre date. Le bureau confirme ensuite. */
const hRdv = (iso: string) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(':', ' h ')
function RdvTech({ d, onFait }: { d: Inter; onFait: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(''), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null), [autre, setAutre] = useState({ date: '', heure: '09:00' })
  async function go(cle: string, body: Record<string, unknown>, t: string) {
    setBusy(cle); setMsg(null)
    try { await appel({ ...body, id: d.id }); setMsg({ ok: true, t }); await onFait() } catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
    setBusy('')
  }
  const liste = d.rdv ?? []
  return (
    <div className="trdv">
      <h2>📅 Rendez-vous à confirmer</h2>
      <p className="muted">Dites-nous si vous êtes disponible. Le bureau confirme ensuite le rendez-vous avec le client : rien n’est fixé avant sa confirmation.</p>
      {liste.length === 0 && <p className="muted">Pas de créneau en attente de votre réponse pour l’instant.</p>}
      {liste.map((c) => <div key={c.id} className={`trdv-c${c.recommande ? ' reco' : ''}`}>
        <b>{c.recommande ? '★ Recommandé · ' : ''}Pose {hRdv(c.debut_pose)}</b>
        {c.reponse != null ? <p className={c.reponse ? 'okmsg' : 'muted'} style={{ margin: 0 }}>{c.reponse ? '✓ Vous êtes disponible' : 'Vous n’êtes pas disponible'}</p>
          // 10/12/2026 (demande du propriétaire) : beaux boutons Oui / Non, les mêmes partout (src/ui/Choix.tsx) ; ici ce sont des actions
          : <OuiNon<boolean> label="Êtes-vous disponible ?" oui="Oui, disponible" vOui={true} vNon={false} disabled={!!busy}
            valeur={busy === `o-${c.id}` ? true : busy === `n-${c.id}` ? false : null}
            onChange={(ok) => void go(`${ok ? 'o' : 'n'}-${c.id}`, { action: 'rdv_repondre', creneau: c.id, ok }, ok ? 'Merci : le bureau confirme avec le client.' : 'Noté.')} />}
      </div>)}
      <h3 style={{ margin: '8px 0 0' }}>Proposer une autre date</h3>
      <div className="trdv-autre">
        <DateChamp value={autre.date} aria-label="Jour" onChange={(v) => setAutre({ ...autre, date: v })} />
        <input type="time" step={900} value={autre.heure} aria-label="Heure de début de pose" onChange={(e) => setAutre({ ...autre, heure: e.target.value })} />
      </div>
      <button type="button" className="btn" disabled={!!busy || !autre.date} onClick={() => void go('p', { action: 'rdv_proposer', date: autre.date, heure: autre.heure }, 'Date proposée : le bureau vous confirme.')}>Proposer cette date</button>
      {msg && <p className={msg.ok ? 'okmsg' : 'error'} role="status">{msg.t}</p>}
    </div>
  )
}

function EtiquetteQr({ d }: { d: Inter }) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  return (
    <section className="tf-bloc" aria-label="Étiquette du pare-brise">
      <h2>🏷️ Étiquette du pare-brise</h2>
      <p className="muted">Un PDF de 8 étiquettes avec QR code (plaque, véhicule, client, téléphone, n° de dossier). Imprimez-la et collez-la sur le pare-brise : pas de mélange si vous en avez plusieurs.</p>
      <button type="button" className="btn" disabled={busy} onClick={async () => { setBusy(true); setErr(''); try { const { telechargerEtiquette } = await import('./etiquetteQr'); await telechargerEtiquette(d) } catch { setErr('PDF impossible. Réessayez.') } setBusy(false) }}>{busy ? 'Préparation…' : '🏷️ Télécharger l’étiquette (PDF)'}</button>
      {err && <p className="error" role="status">{err}</p>}
    </section>
  )
}

/** 09/12/2026 (SQL 147) : les pièces sont commandées → « J'ai bien reçu les pièces » (photo facultative). Relance le matin tant que ce n'est pas fait. */
function Pieces({ d, onFait }: { d: Inter; onFait: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const fichier = useRef<HTMLInputElement>(null)
  const quel = d.commande_type === 'vsf' ? 'Commande VSF' : 'Commande Distrib/Breeze'
  const le = (iso: string) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
  async function recues(photo?: File) {
    setBusy(true); setMsg(null)
    try {
      if (photo && !APERCU) {
        const { toJpeg } = await import('../portal/image')
        const jpeg = await toJpeg(photo)
        const r = await fetch(`${FN_URL}?upload=pieces&id=${encodeURIComponent(d.id)}`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg', 'x-tech-jeton': token(), 'x-tech-session': lireSession() }, body: jpeg, cache: 'no-store', referrerPolicy: 'no-referrer' })
        if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? 'Envoi impossible. Réessayez.')
      } else await appel({ action: 'pieces', id: d.id })
      setMsg({ ok: true, t: 'Merci, le bureau est prévenu : pièces bien reçues ✓' }); await onFait()
    } catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
    setBusy(false)
  }
  return (
    <section className={`tf-bloc pieces${d.pieces_recues_at ? ' ok' : ''}`} aria-label="Pièces">
      <h2>📦 Les pièces</h2>
      <p className="tf-ligne"><span>{quel}</span><b>passée le {le(d.commande_at!)}</b></p>
      {d.pieces_recues_at ? <p className="okmsg" role="status">✓ Pièces reçues le {le(d.pieces_recues_at)}</p> : <>
        <p className="muted">Dès que les pièces arrivent, dites-le-nous en un clic. Une photo si possible (pas obligatoire).</p>
        <button type="button" className="btn primary" disabled={busy} onClick={() => fichier.current?.click()}>{busy ? 'Envoi…' : '📷 J’ai bien reçu les pièces (avec une photo)'}</button>
        <button type="button" className="btn ghost" disabled={busy} onClick={() => void recues()}>J’ai bien reçu les pièces, sans photo</button>
        <input ref={fichier} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void recues(f) }} />
      </>}
      {msg && <p className={msg.ok ? 'okmsg' : 'error'} role="status">{msg.t}</p>}
    </section>
  )
}

/** Erreur sur une photo de défaut : jamais bloquant (SQL 159 pas encore appliqué, ancienne version du serveur, réseau…) */
const sansBlocage = (e?: string) => e && /pas bloquant/.test(e) ? e : `Photo du défaut non enregistrée${e ? ` : ${e.replace(/\.$/, '')}` : ''}. Ce n’est pas bloquant : continuez avec les photos de la pose.`
/** 15/12/2026 (propriétaire) : rappel court et visuel, au-dessus de toutes les prises de vue */
function ConseilsPhoto() {
  return (
    <ul className="pf-conseils" aria-label="Conseils pour une bonne photo">
      <li>✔ Nette, pas floue</li>
      <li>✔ Pas de reflet <small>(changez d’angle, évitez le soleil en face)</small></li>
      <li>✔ Bien éclairée</li>
      <li>✔ La fissure / l’impact se voit clairement</li>
      <li>✔ Pour le constat : plaque ou compteur lisibles</li>
    </ul>
  )
}

function Photos({ d, onFait }: { d: Inter; onFait: () => Promise<unknown> }) {
  // 09/12/2026 : consignes selon ce que la saisie a coché (vitre gauche, custode, lunette…), pas toujours « de face »
  const zone = zoneDossier(d), AIDE: Record<Phase, string> = { ...AIDE_PB, ...photosTech(zone) }
  const nomPhase = (p: Phase) => p === 'constat_plaque' || p === 'constat_impact' ? nomsPhasesTech(zone)[p] : NOM_PHASE[p]
  const [cam, setCam] = useState<{ p: Phase; horo?: { t: string; sig: string; ref: string; recuA: number; numero: string | null; plaque: string | null } } | null>(null)
  useRetourFerme(!!cam, () => setCam(null))   // « retour » du téléphone : ferme l'appareil photo, pas la fiche
  const [busy, setBusy] = useState<Phase | ''>(''), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const client = new Set(d.client ?? [])
  const faites = phasesFaitesClient(d)
  // 15/12/2026 (SQL 159) : défauts déjà présents sur le véhicule, relevés AVANT la pose. Facultatif, jamais bloquant.
  const defauts = d.photos.filter((x) => x.phase === PHASE_DEFAUTS).sort((a, b) => Date.parse(a.horo_at ?? a.created_at) - Date.parse(b.horo_at ?? b.created_at))
  const cleDefauts = `tech-defauts:${d.id}`
  const [note, setNote] = useState(() => { try { return localStorage.getItem(`${cleDefauts}:note`) ?? '' } catch { return '' } })
  const [passe, setPasse] = useState(() => { try { return localStorage.getItem(cleDefauts) === '1' } catch { return false } })
  const ecrireNote = (v: string) => { setNote(v); try { localStorage.setItem(`${cleDefauts}:note`, v) } catch { /* navigation privée */ } }
  function finirDefauts() {
    setPasse(true); try { localStorage.setItem(cleDefauts, '1') } catch { /* navigation privée */ }
    // trace pour le bureau (historique du dossier) ; en cas d'échec, rien ne bloque
    void appel({ action: 'defauts', id: d.id, note: note.trim() || null }).catch(() => undefined)
    setMsg({ ok: true, t: defauts.length ? 'Défauts enregistrés ✓ Passez aux photos de la pose.' : 'C’est noté : aucun défaut. Passez aux photos de la pose.' })
  }
  const voirDefauts = etat(d) !== 'terminee' || defauts.length > 0
  const entetes = () => ({ 'x-tech-jeton': token(), 'x-tech-session': lireSession() })
  // lieu de la prise : demandé à l'ouverture de l'appareil photo, envoyé avec la photo (en silence)
  const position = useRef<Promise<GeolocationPosition | null> | null>(null)
  const lirePosition = () => new Promise<GeolocationPosition | null>((ok) => {
    if (!navigator.geolocation) { ok(null); return }
    navigator.geolocation.getCurrentPosition((p) => ok(p), () => ok(null), { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 })
  })
  async function ouvrir(p: Phase) {
    setMsg(null)
    position.current = lirePosition()
    if (!estHorodatee(p)) { setCam({ p }); return }
    // phase 2 : jeton d'horodatage du serveur AVANT d'ouvrir l'appareil photo
    setBusy(p)
    try {
      const r = await fetch(`${FN_URL}?horodatage=${p}&id=${encodeURIComponent(d.id)}`, { method: 'POST', headers: entetes(), cache: 'no-store', referrerPolicy: 'no-referrer' })
      const j = (await r.json().catch(() => ({}))) as { t?: string; sig?: string; numero?: string | null; plaque?: string | null; error?: string }
      if (r.status === 401) { ecrireSession(null); window.dispatchEvent(new Event('tech-session')) }
      if (!r.ok || !j.t || !j.sig) throw new Error(j.error ?? 'Horodatage indisponible. Vérifiez le réseau et réessayez.')
      setCam({ p, horo: { t: j.t, sig: j.sig, ref: refLisible(await sha256Texte(j.sig)), recuA: performance.now(), numero: j.numero ?? d.numero, plaque: j.plaque ?? d.plaque } })
    } catch (e) { setMsg({ ok: false, t: p === PHASE_DEFAUTS ? sansBlocage((e as Error).message) : (e as Error).message }) }
    setBusy('')
  }
  // heure de la prise = heure du serveur + temps écoulé entre le jeton et le DÉCLENCHEMENT (l'heure du téléphone n'est jamais utilisée).
  // 10/12/2026 (audit) : avant, le temps était compté jusqu'au clic « Envoyer » (photo de 10 h 00 envoyée à 10 h 12 → enregistrée à 10 h 12) ;
  // et un envoi raté sans réseau peut être refait plus tard (jusqu'à 6 h) tant que l'aperçu reste ouvert : la photo « avant » n'est plus perdue.
  const heurePrise = (h: NonNullable<NonNullable<typeof cam>['horo']>, prisPerf: number) => new Date(Date.parse(h.t) + (prisPerf - h.recuA))
  async function envoyer(p: Phase, jpeg: Blob, horo?: NonNullable<NonNullable<typeof cam>['horo']>, prisPerf = performance.now()) {
    const pris = horo ? heurePrise(horo, prisPerf) : null
    const h: Record<string, string> = { 'Content-Type': 'image/jpeg', ...entetes() }
    if (horo && pris) Object.assign(h, { 'x-horo-t': horo.t, 'x-horo-sig': horo.sig, 'x-horo-pris': pris.toISOString() })
    if (p === PHASE_DEFAUTS && note.trim()) h['x-note'] = encodeURIComponent(note.trim().slice(0, MAX_NOTE_DEFAUTS))
    const pos = await Promise.race([position.current ?? Promise.resolve(null), new Promise<null>((ok) => setTimeout(() => ok(null), 4000))])
    if (pos) Object.assign(h, { 'x-geo-lat': String(pos.coords.latitude), 'x-geo-lon': String(pos.coords.longitude), 'x-geo-acc': String(Math.round(pos.coords.accuracy)) })
    const r = await fetch(`${FN_URL}?upload=${p}&id=${encodeURIComponent(d.id)}`, { method: 'POST', headers: h, body: jpeg, cache: 'no-store', referrerPolicy: 'no-referrer' })
      .catch(() => { throw new Error(horo ? 'Pas de réseau : gardez cet écran ouvert et touchez « Envoyer » dès que le réseau revient (la photo reste valable 6 h).' : 'Pas de réseau : réessayez dès que le réseau revient.') })
    const j = (await r.json().catch(() => ({}))) as { error?: string; complet?: boolean }
    if (r.status === 401) { ecrireSession(null); window.dispatchEvent(new Event('tech-session')) }
    if (!r.ok) throw new Error(p === PHASE_DEFAUTS ? sansBlocage(j.error) : j.error ?? 'Envoi impossible. Réessayez.')
    setMsg({ ok: true, t: j.complet ? 'Toutes les photos sont envoyées : intervention terminée ✓' : p === PHASE_DEFAUTS ? `Photo du défaut ${defauts.length + 1} envoyée ✓` : `Photo « ${nomPhase(p)} » envoyée ✓` })
    await onFait()
  }
  const voir = (ph: Photo, titre = nomPhase(ph.phase)) => openViewer({ title: titre, load: async () => {
    const r = await fetch(FN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'photo', token: token(), session: lireSession(), id: d.id, photo: ph.id }), cache: 'no-store' })
    if (!r.ok) throw new Error('Photo indisponible.')
    const b = await r.blob(); return { url: URL.createObjectURL(b), mime: 'image/jpeg', filename: `${ph.phase}.jpg` }
  } })
  const ligne = (p: Phase, i: number) => {
    const ph = d.photos.find((x) => x.phase === p)
    const parClient = !ph && !estHorodatee(p) && !dem?.includes(p) && client.has(SLOT_CLIENT[p as keyof typeof SLOT_CLIENT])
    return (
      <div key={p} className={`tech-photo${ph || parClient ? ' ok' : ''}`}>
        <span><b>{ph || parClient ? '✓' : `${i + 1}.`} {nomPhase(p)}</b>
          <span className="muted small">{parClient ? 'Déjà envoyée par le client : rien à faire' : ph ? 'Photo envoyée' : AIDE[p]}</span></span>
        <span className="tech-photo-actions">
          {ph && <button type="button" className="pb pb-voir" onClick={() => voir(ph)}><IcOeil /><span>Voir</span></button>}
          {!parClient && <button type="button" className={`pb ${ph ? 'pb-clair' : 'pb-photo'}`} disabled={!!busy} onClick={() => void ouvrir(p)}>{busy === p ? <span className="pb-spin" /> : <IcPhoto />}<span>{busy === p ? 'Ouverture…' : ph ? 'Refaire' : 'Prendre la photo'}</span></button>}
        </span>
      </div>
    )
  }
  const pose = requises(d).filter((p) => estHorodatee(p))
  // complément (phase 1) : automatique, seulement s'il manque des photos du client (et jamais si le bureau a dit « le client a tout envoyé »)
  // 29/11/2026 (SQL 132) : si le bureau a choisi les photos une par une, seulement celles-là
  const dem = Array.isArray(d.tech_photos_demandees) ? d.tech_photos_demandees : null
  const constat = dem ? PHASES_CONSTAT.filter((p) => dem.includes(p)) : [...PHASES_CONSTAT]
  const complementAFaire = dem ? constat.length > 0 : d.photos_client !== 'oui' && !PHASES_CONSTAT.every((p) => client.has(SLOT_CLIENT[p]))
  const nConstat = constat.filter((p) => faites.has(p)).length, nPose = pose.filter((p) => faites.has(p)).length
  return (
    <div className="tech-bloc">
      <h2>Les photos</h2>
      <p className="muted small" style={{ margin: 0 }}>Uniquement avec l’appareil photo de l’app, en direct (la galerie n’est pas possible).</p>
      <ConseilsPhoto />
      {voirDefauts && <div id="tf-defauts" className={`pf-defauts${passe ? ' fait' : ''}`}>
        <h3 className="tech-phase">🔍 Défauts déjà présents sur le véhicule <span className="pf-facultatif">Facultatif</span></h3>
        {passe ? <div className="pf-defauts-fait">
            <span>✓ {defauts.length ? `${defauts.length} défaut${defauts.length > 1 ? 's' : ''} photographié${defauts.length > 1 ? 's' : ''}` : 'Aucun défaut signalé'}{note.trim() ? ` · « ${note.trim()} »` : ''}</span>
            <button type="button" className="pf-lien" onClick={() => { setPasse(false); try { localStorage.removeItem(cleDefauts) } catch { /* navigation privée */ } }}>Modifier</button>
          </div>
          : <>
            <p className="tech-pourquoi"><b>Avant de toucher au véhicule</b>, faites le tour avec le client : rayures, impacts, bosses, tableau de bord, joints, garnitures. Photographiez ce qui est <b>déjà abîmé</b> ({MAX_DEFAUTS} photos au plus). Ces photos nous protègent si le client conteste après la pose. Rien à signaler ? Touchez « Aucun défaut / Passer ».</p>
            {defauts.length > 0 && <div className="pf-defauts-liste">{defauts.map((x, i) => (
              <button key={x.id} type="button" className="pb pb-voir" onClick={() => voir(x, `Défaut ${i + 1}`)}><IcOeil /><span>Défaut {i + 1}</span></button>))}</div>}
            <label className="pf-note-champ"><span>Note (facultative)</span>
              <textarea rows={2} maxLength={MAX_NOTE_DEFAUTS} value={note} onChange={(e) => ecrireNote(e.target.value)} placeholder="Ex. : rayure portière arrière gauche, joint de lunette fendu" /></label>
            <div className="pf-defauts-actions">
              {defauts.length < MAX_DEFAUTS && <button type="button" className="pb pb-photo" disabled={!!busy} onClick={() => void ouvrir(PHASE_DEFAUTS)}>{busy === PHASE_DEFAUTS ? <span className="pb-spin" /> : <IcPhoto />}<span>{busy === PHASE_DEFAUTS ? 'Ouverture…' : defauts.length ? `Photo d’un autre défaut (${defauts.length}/${MAX_DEFAUTS})` : 'Photographier un défaut'}</span></button>}
              <button type="button" className="pb pb-clair" disabled={!!busy} onClick={finirDefauts}><span>{defauts.length ? '✓ Terminé, continuer' : 'Aucun défaut / Passer'}</span></button>
            </div>
          </>}
      </div>}
      {complementAFaire && <>
        <h3 className="tech-phase">Phase 1 · Le complément <span className="muted small">({nConstat}/{constat.length})</span></h3>
        <p className="tech-pourquoi"><b>Pourquoi ?</b> C’est le complément des photos que le client ne nous a pas envoyées. Il nous les faut pour le dossier d’assurance : {nomsPhasesTech(zone).constat_impact.toLowerCase()} (le dégât à remplacer), le kilométrage (le compteur) et {nomsPhasesTech(zone).constat_plaque.toLowerCase()} (c’est bien ce véhicule). Prenez celles qui manquent vous-même, avant de toucher {zone.feminin ? 'à la' : 'au'} {zone.court}.</p>
        {dem && <p className="tech-pourquoi"><b>Demandé par le bureau :</b> prenez ces photos vous-même, même si le client en avait envoyé.</p>}
        {constat.map((p, i) => ligne(p, i))}
      </>}
      <h3 className="tech-phase">{complementAFaire ? 'Phase 2 · Vos photos de la pose' : 'Vos photos de la pose'} <span className="muted small">({nPose}/{pose.length})</span></h3>
      <p className="tech-pourquoi"><b>Toujours obligatoire.</b> {vueTech(zone)}. Ces 3 photos prouvent à l’assurance que la pose a bien été faite, sur ce véhicule (plaque visible). Sans elles, l’intervention n’est pas terminée.</p>
      {pose.map((p, i) => ligne(p, i))}
      {msg && <p className={msg.ok ? 'tech-ok' : 'error'} role="status">{msg.t}</p>}
      {cam && <CameraLive titre={cam.p === PHASE_DEFAUTS ? `Défaut ${defauts.length + 1} / ${MAX_DEFAUTS}` : nomPhase(cam.p)} aide={AIDE[cam.p]} onFermer={() => setCam(null)} onPhoto={(jpeg, _le, prisPerf) => envoyer(cam.p, jpeg, cam.horo, prisPerf)} />}
    </div>
  )
}

// ===================== Calibreur (SQL 95) =====================
function CalRdv({ m, busy, setBusy, setMsg, charger }: { m: Mission; busy: string; setBusy: (v: string) => void; setMsg: (v: { ok: boolean; t: string } | null) => void; charger: () => void }) {
  const [autre, setAutre] = useState({ date: '', heure: '10:30' })
  async function go(cle: string, body: Record<string, unknown>, t: string) {
    setBusy(cle); setMsg(null)
    try { await appel({ ...body, id: m.id }); setMsg({ ok: true, t }); charger() } catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
    setBusy('')
  }
  return (
    <div className="trdv" style={{ margin: '8px 0' }}>
      <b>📅 Êtes-vous disponible pour ce calibrage ?</b>
      {(m.rdv ?? []).length === 0 && <p className="muted small" style={{ margin: 0 }}>Pas de créneau en attente de votre réponse.</p>}
      {(m.rdv ?? []).map((c) => <div key={c.id} className="trdv-c">
        <b>Calibrage {hRdv(c.debut_calib)}</b>
        {c.reponse != null ? <p className={c.reponse ? 'okmsg' : 'muted'} style={{ margin: 0 }}>{c.reponse ? '✓ Déjà répondu : disponible' : 'Déjà répondu : pas disponible'}{c.repondu_par === 'e-mail' ? ' depuis l’e-mail' : c.repondu_par === 'app' ? ' dans l’app' : ''}{c.repondu_at ? ` (le ${hRdv(c.repondu_at)})` : ''}. Rien à faire : le bureau confirme la date.</p>
          // 10/12/2026 (demande du propriétaire) : beaux boutons Oui / Non, les mêmes partout (src/ui/Choix.tsx) ; ici ce sont des actions
          : <OuiNon<boolean> label="Êtes-vous disponible ?" oui="Oui, disponible" vOui={true} vNon={false} disabled={!!busy}
            valeur={busy === `o-${c.id}` ? true : busy === `n-${c.id}` ? false : null}
            onChange={(ok) => void go(`${ok ? 'o' : 'n'}-${c.id}`, { action: 'rdv_repondre', creneau: c.id, ok }, ok ? 'Merci : le bureau vous confirme la date.' : 'Noté.')} />}
      </div>)}
      <small className="muted">Aucun ne convient ? Proposez l’heure de votre calibrage :</small>
      <div className="trdv-autre">
        <DateChamp value={autre.date} aria-label="Jour du calibrage" onChange={(v) => setAutre({ ...autre, date: v })} />
        <input type="time" step={900} value={autre.heure} aria-label="Heure du calibrage" onChange={(e) => setAutre({ ...autre, heure: e.target.value })} />
      </div>
      <button type="button" className="btn" disabled={!!busy || !autre.date} onClick={() => void go('p', { action: 'rdv_proposer', date: autre.date, heure: autre.heure }, 'Proposition envoyée : le bureau vous confirme.')}>Proposer ce créneau</button>
    </div>
  )
}
interface Mission { id: string; numero: string | null; vehicule: string; plaque: string | null; vin: string | null; vitrage: string; ville: string | null
  prevu_at: string | null; envoye_at: string; pris_par: string | null; rapport_at: string | null; confirme_at?: string | null; confirme_par?: string | null; rdv?: { id: string; debut_calib: string; reponse: boolean | null; repondu_at?: string | null; repondu_par?: string | null }[]; client: string | null; telephone: string | null; adresse: string | null
  /** 02/12/2026 : le dossier du client (infos de l’avis d’impôt) */ annee?: number | null; finition?: string | null; ref_vitrage?: string | null; camera?: string | null; pose?: string | null
  /** 10/12/2026 (SQL 155) : conversation avec le bureau (seulement ses messages et ceux qui lui sont adressés) */ messages?: CalMsg[] }
interface CalMsg { id: number; author_nom: string | null; author_role: string | null; body: string; created_at: string; audio?: string | null }
const CLE_PRENOM = 'cal-prenom'

/** 10/12/2026 (SQL 155, demande du propriétaire) : le bureau peut écrire au calibreur (et seulement à lui) ; il lit et répond ici.
 *  Il ne voit jamais les messages du technicien ni ceux adressés au technicien. */
function CalMessages({ m, onFait }: { m: Mission; onFait: () => void }) {
  const [txt, setTxt] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  async function envoyer() {
    const texte = txt.trim(); if (!texte) return
    setBusy(true); setErr('')
    try { if (!APERCU) await appel({ action: 'message', id: m.id, texte }); setTxt(''); onFait() } catch (e) { setErr((e as Error).message) }
    setBusy(false)
  }
  return (
    <div className="tech-bloc">
      <h2>💬 Messages avec le bureau</h2>
      <div className="tm-liste">
        {!m.messages?.length && <p className="muted small">Aucun message pour l’instant. Une question sur ce véhicule ? Écrivez au bureau ci-dessous.</p>}
        {m.messages?.map((x) => (
          <div key={x.id} className={`tm-bulle${x.author_role === 'calibreur_app' ? ' moi' : ''}`}>
            <small>{x.author_role === 'calibreur_app' ? 'Vous' : x.author_nom ?? 'Bureau'} · {fmt({ day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(x.created_at))}</small>{x.audio ? <Lecteur src={x.audio} label="Message vocal" /> : x.body}
          </div>))}
      </div>
      <div className="tm-ecrire">
        <textarea rows={2} maxLength={2000} value={txt} onChange={(e) => setTxt(e.target.value)} placeholder="Votre message au bureau" />
        <button type="button" className="btn primary" disabled={busy || !txt.trim()} onClick={() => void envoyer()}>{busy ? '…' : 'Envoyer'}</button>
      </div>
      {err && <p className="error small">{err}</p>}
    </div>
  )
}

function CalAccueil({ nom }: { nom: string }) {
  // 25/11/2026 (« plus simple ») : nom et prénom une fois, puis « Déposer le rapport » sur le véhicule. C'est tout.
  // 02/12/2026 : plus d'écran « Qui êtes-vous ? » : le calibreur arrive directement sur ses clients (son nom = celui de sa fiche)
  const [qui] = useState(() => { try { return localStorage.getItem(CLE_PRENOM) || nom } catch { return nom } })
  const [liste, setListe] = useState<Mission[] | null>(null), [err, setErr] = useState(''), [vapid, setVapid] = useState('')
  const [busy, setBusy] = useState(''), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const [ouvert, setOuvert] = useState('')   // 02/12/2026 : véhicule touché → le dossier du client
  const [survol, setSurvol] = useState('')   // rapport glissé au-dessus d'un client
  const input = useRef<HTMLInputElement>(null), cible = useRef('')
  const charger = useCallback(() => { appel<{ missions: Mission[] }>({ action: 'liste' }).then((r) => { setListe(r.missions); setErr('') }).catch((e: Error) => setErr(e.message)) }, [])
  useEffect(() => {
    charger(); appel<{ vapid: string }>({ action: 'config' }).then((r) => setVapid(r.vapid)).catch(() => undefined)
    const v = () => { if (!document.hidden) charger() }
    const t = setInterval(v, 20_000)
    document.addEventListener('visibilitychange', v); return () => { clearInterval(t); document.removeEventListener('visibilitychange', v) }
  }, [charger])


  async function deposer(file: File) {
    const id = cible.current; setBusy(id); setMsg(null)
    try {
      if (APERCU) { setMsg({ ok: true, t: 'Rapport envoyé ✓ (aperçu : rien n’est envoyé)' }); setBusy(''); return }
      const corps = file.type === 'application/pdf' ? file : await preparerPiece(file, false)
      const r = await fetch(`${FN_URL}?upload=rapport&id=${encodeURIComponent(id)}&nom=${encodeURIComponent(qui)}`, { method: 'POST', headers: { 'Content-Type': file.type === 'application/pdf' ? 'application/pdf' : 'image/jpeg', 'x-tech-jeton': token(), 'x-tech-session': lireSession() }, body: corps, cache: 'no-store', referrerPolicy: 'no-referrer' })
      const j = (await r.json().catch(() => ({}))) as { error?: string }
      if (!r.ok) throw new Error(j.error ?? 'Envoi impossible. Réessayez.')
      setMsg({ ok: true, t: 'Rapport envoyé ✓ Merci, c’est terminé.' })
    } catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
    charger(); setBusy('')
  }
  // 02/12/2026 : l’avis d’impôt du véhicule, ouverte dans un nouvel onglet
  async function carteGrise(m: Mission) {
    setBusy(`cg-${m.id}`); setMsg(null)
    const fen = window.open('', '_blank')
    try {
      if (APERCU) { fen?.close(); setMsg({ ok: true, t: 'Aperçu : l’avis d’impôt s’ouvrirait ici.' }); setBusy(''); return }
      const r = await fetch(FN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: token(), session: lireSession(), action: 'carte_grise', id: m.id }), cache: 'no-store', referrerPolicy: 'no-referrer' })
      if (!r.ok) { const j = (await r.json().catch(() => ({}))) as { error?: string }; throw new Error(j.error ?? 'Avis d’impôt indisponible.') }
      const u = URL.createObjectURL(await r.blob())
      if (fen) fen.location.href = u; else window.location.href = u
    } catch (e) { fen?.close(); setMsg({ ok: false, t: (e as Error).message }) }
    setBusy('')
  }
  const date = (iso: string | null) => (iso ? `${fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(iso))} à ${fmt({ hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(':', ' h ')}` : 'date à confirmer')
  const groupes: [string, Mission[]][] = liste ? [['Calibrage à faire', liste.filter((m) => !m.rapport_at).sort((a, b) => (a.prevu_at ?? '9').localeCompare(b.prevu_at ?? '9'))], ['Terminés', liste.filter((m) => m.rapport_at)]] : []
  const vitrageNom = (v: string) => { const n = nomVitrage(v); return n ? n.charAt(0).toUpperCase() + n.slice(1) : v }
  return (
    <div className="card step-card">
      <h1>Véhicules à calibrer</h1>
      <p className="muted small">{nom}</p>
      <Notifications vapid={vapid} />
      <input ref={input} type="file" accept="application/pdf,image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void deposer(f) }} />
      {err && <p className="error" role="alert">{err}</p>}
      {msg && <p className={msg.ok ? 'tech-ok' : 'error'} role="status">{msg.t}</p>}
      {!liste && !err && <p className="muted">Chargement…</p>}
      {liste && liste.length === 0 && <p className="muted">Aucun véhicule pour le moment. Vous recevrez un e-mail dès qu’il y en a un.</p>}
      {groupes.filter(([, l]) => l.length).map(([titre, l]) => (
        <section key={titre} className="tech-groupe">
          <h2>{titre} <span className="muted small">({l.length})</span></h2>
          {l.map((m) => (
            <div key={m.id} className={`cal-carte${ouvert === m.id ? ' ouverte' : ''}${survol === m.id ? ' survol' : ''}`}
              onDragOver={(e) => { if (m.rapport_at) return; e.preventDefault(); setSurvol(m.id) }} onDragLeave={() => setSurvol('')}
              onDrop={(e) => { e.preventDefault(); setSurvol(''); const f = e.dataTransfer.files?.[0]; if (f && !m.rapport_at) { cible.current = m.id; void deposer(f) } }}>
              <button type="button" className="cal-tete" aria-expanded={ouvert === m.id} onClick={() => setOuvert(ouvert === m.id ? '' : m.id)}>
                <div className="tech-ligne-haut"><b className="cal-client">{m.client || 'Client'}{m.numero ? <small> · {m.numero}</small> : null}</b>
                  {m.rapport_at ? <span className="etape e-intervention">Rapport envoyé ✓</span> : <span className="cal-afaire">Calibrage à faire</span>}</div>
                <span className="tech-rdv">📅 {date(m.prevu_at)}</span>
                <span className="small">{[[m.vehicule, m.plaque].filter(Boolean).join(' · '), m.ville].filter(Boolean).join(' · ')}</span>
                {(m.messages ?? []).some((x) => x.author_role !== 'calibreur_app') && <span className="cal-msgs">💬 Message du bureau</span>}
                <span className="cal-voir">{ouvert === m.id ? 'Fermer ▲' : 'Voir le dossier ▼'}</span>
              </button>
              {/* 09/12/2026 (SQL 148) : créneaux de calibrage proposés (heure de SON calibrage), Oui / Non, ou une autre date */}
              {!m.rapport_at && !m.prevu_at && <CalRdv m={m} busy={busy} setBusy={setBusy} setMsg={setMsg} charger={charger} />}
              {/* 09/12/2026 (SQL 149) : une seule façon de confirmer = le bureau. Ici : la date est fixée, c'est une information */}
              {!m.rapport_at && m.prevu_at && <p className="okmsg small" style={{ margin: '6px 0' }}>📅 Rendez-vous confirmé par Eco Habitat : {date(m.prevu_at)}</p>}
              {ouvert === m.id && <dl className="cal-dossier">
                <dt>Calibrage</dt><dd><b>{date(m.prevu_at)}</b></dd>
                {m.numero && <><dt>Dossier</dt><dd>{m.numero}</dd></>}
                {m.client && <><dt>Client</dt><dd>{m.client}</dd></>}
                {m.telephone && <><dt>Téléphone</dt><dd><a href={`tel:${m.telephone.replace(/\s/g, '')}`}>{m.telephone}</a></dd></>}
                {(m.adresse || m.ville) && <><dt>Adresse</dt><dd>{m.adresse || m.ville}</dd></>}
                <dt>Plaque</dt><dd><b>{m.plaque || '—'}</b></dd>
                <dt>Marque / modèle</dt><dd>{m.vehicule || '—'}</dd>
                {m.finition && <><dt>Version</dt><dd>{m.finition}</dd></>}
                <dt>Année</dt><dd>{m.annee ?? '—'}</dd>
                <dt>N° de série (VIN)</dt><dd>{m.vin || '—'}</dd>
                <dt>Vitrage</dt><dd>{vitrageNom(m.vitrage)}{m.ref_vitrage ? ` · réf. ${m.ref_vitrage}` : ''}</dd>
                {m.camera && <><dt>Caméra</dt><dd>{m.camera === 'oui' ? 'Oui' : m.camera === 'non' ? 'Non' : 'À vérifier'}</dd></>}
                {m.pose && <><dt>Pose par le technicien</dt><dd>{date(new Date(`${m.pose.slice(0, 10)}T${m.pose.slice(11, 16) || '09:00'}:00`).toISOString())}</dd></>}
              </dl>}
              {ouvert === m.id && <CalMessages m={m} onFait={charger} />}
              {ouvert === m.id && <button type="button" className="btn ghost saisie-gros" disabled={!!busy} onClick={() => void carteGrise(m)}>{busy === `cg-${m.id}` ? 'Ouverture…' : '🪪 Voir l’avis d’impôt'}</button>}
              {!m.rapport_at && <button type="button" className="btn primary saisie-gros" disabled={!!busy} onClick={() => { cible.current = m.id; input.current?.click() }}>{busy === m.id ? 'Envoi…' : '📄 Déposer le rapport de calibrage'}</button>}
              {!m.rapport_at && <span className="cal-glisser">ou glissez le PDF du rapport ici</span>}
            </div>))}
        </section>
      ))}
    </div>
  )
}

/** 15/12/2026 (demande du propriétaire) : « À facturer » → le technicien dépose SA facture ici (PDF ou photo), avec la référence à y porter.
 *  Dès qu'elle est envoyée : « Facture reçue · en attente de paiement » ; le bureau la marque payée après le virement. */
function DeposerFacture({ d, onFait }: { d: Inter; onFait: () => Promise<void> | void }) {
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const [numero, setNumero] = useState(''), [montant, setMontant] = useState('')
  const fichier = useRef<HTMLInputElement>(null)
  const ref = referenceFacture({ plaque: d.plaque, numero: d.numero, client: [d.client_nom?.toUpperCase(), d.client_prenom].filter(Boolean).join(' ') })
  async function envoyer(f: File) {
    if (f.size > 10 * 1024 * 1024) { setMsg({ ok: false, t: 'Fichier trop lourd (10 Mo maximum).' }); return }
    setBusy(true); setMsg(null)
    try {
      if (APERCU) { setMsg({ ok: true, t: 'Facture envoyée ✓ (aperçu : rien n’est envoyé)' }); setBusy(false); return }
      const estPdf = f.type === 'application/pdf'
      const corps = estPdf ? f : await preparerPiece(f, false)
      const r = await fetch(`${FN_URL}?upload=facture&id=${encodeURIComponent(d.id)}&numero=${encodeURIComponent(numero.trim())}&montant=${encodeURIComponent(montant.trim())}`, { method: 'POST', headers: { 'Content-Type': estPdf ? 'application/pdf' : 'image/jpeg', 'x-tech-jeton': token(), 'x-tech-session': lireSession() }, body: corps, cache: 'no-store', referrerPolicy: 'no-referrer' })
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? 'Envoi impossible. Réessayez.')
      setMsg({ ok: true, t: 'Facture envoyée ✓ Elle est en attente de paiement.' }); await onFait()
    } catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
    setBusy(false)
  }
  return (
    <section className="tf-bloc tf-facture" aria-label="Votre facture">
      <h2>💶 À facturer</h2>
      <p>L’intervention est terminée : envoyez-nous votre facture ici.</p>
      <p className="tf-ligne"><span>Référence à mettre sur la facture</span><b className="tf-ref">{ref}</b></p>
      <p className="muted small">La colle sur une ligne à part (30 € HT maximum).</p>
      <div className="tf-facture-champs">
        <label>N° de votre facture<input value={numero} maxLength={60} onChange={(e) => setNumero(e.target.value)} /></label>
        <label>Montant total (€)<input inputMode="decimal" value={montant} onChange={(e) => setMontant(e.target.value)} /></label>
      </div>
      <button type="button" className="btn primary" disabled={busy} onClick={() => fichier.current?.click()}>{busy ? 'Envoi…' : '📎 Envoyer ma facture (PDF ou photo)'}</button>
      <input ref={fichier} type="file" accept="application/pdf,image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void envoyer(f) }} />
      {msg && <p className={msg.ok ? 'okmsg' : 'error'} role="status">{msg.t}</p>}
    </section>
  )
}
