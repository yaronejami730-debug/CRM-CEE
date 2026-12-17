import EtapeChip from '../ui/EtapeChip'
import BarriereErreur from '../ui/BarriereErreur'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { blocageTech } from '../../supabase/functions/technicien/lib'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { supprimerDossier } from './supprimerDossier'
import { supabase } from '../supabase'
import { useAuth } from '../lib/auth'
import { dateTimeFR, vitrageLabel, type Dossier } from './types'
import { useRefs } from './useRefs'
import { getFix } from '../lib/geo'
import { useAutoStatus } from './autoStatus'
import HistoryTab from './HistoryTab'
import { describeLoadError } from '../offline/cache'
import { qDossier, qDossierVite } from '../offline/queries'
import { useOutboxVersion } from '../offline/hooks'
import DossierForm from './DossierForm'
import PhotosTab from './PhotosTab'
import { lazy, Suspense } from 'react'
import Plate from '../ui/Plate'
import Stepper, { EtapesStepper } from '../ui/Stepper'
import StatusChip from '../ui/StatusChip'
import { ArrowRight } from '../ui/icons'
import { advanceStatus } from './statusApi'
const DocumentsTab = lazy(() => import('../documents/DocumentsTab'))
const ExportSheet = lazy(() => import('../export/ExportSheet'))
import ChecklistTab, { useChecklist } from '../checklist/ChecklistTab'
import { nextAction, techDone, techProgress } from '../checklist/engine'
import { useOutbox } from '../offline/hooks'
import InfoReadOnly from './InfoReadOnly'
import BandeauPrincipe from './BandeauPrincipe'
import RdvEnTete from './RdvEnTete'
import CommandePac from './CommandePac'
import { paris } from '../../supabase/functions/_shared/moteur-rdv'
import { flowChip, needsCalibrage } from '../dispatch/flow'
import { missingForTech, missingText } from '../dispatch/missing'
import { techMark } from '../dispatch/api'
import DossierMessages, { useNonLus } from './DossierMessages'
import ClientLinkPanel from './ClientLinkPanel'
import Appels from './Appels'
import RappelCrm from '../rappel/RappelCrm'
import { e164 } from '../../supabase/functions/ringover/lib.ts'
import { appelerRingover, lancerAppelCrm } from '../lib/ringover'
import SinistreCRM from './SinistreCRM'
import Circonstances from './Circonstances'
import CalibrageQuestion from './CalibrageQuestion'
import { verifierCirconstances } from '../../supabase/functions/_shared/circonstances-regle'
import { memoriserLien, pourquoiPasSms } from './lienSms'   // chargé avec la page : l'onglet Infos s'affiche d'un bloc, sans trou le temps du téléchargement
import PriseRdvBouton from './PriseRdvBouton'
import { cessionCrm } from './MoteurRdv'
import VerifBdg from './VerifBdg'
import { surMajBdg } from '../lib/bdgDirect'
const DispatchSheet = lazy(() => import('../dispatch/DispatchSheet'))
const RdvPanel = lazy(() => import('../rdv/RdvPanel'))
const PriseRdv = lazy(() => import('../rdv/PriseRdv'))
const PhotosTech = lazy(() => import('../tech/TechCrm').then((m) => ({ default: m.PhotosTech })))
const MessagerieTech = lazy(() => import('../tech/TechCrm').then((m) => ({ default: m.MessagerieTech })))
const CalCrm = lazy(() => import('../tech/TechCrm').then((m) => ({ default: m.CalCrm })))
const AnalyseIA = lazy(() => import('./AnalyseIA'))
const MargeDossier = lazy(() => import('../marge/MargeDossier'))
const TechCrm = lazy(() => import('../tech/TechCrm'))

const ALL_TABS = ['Infos', 'Pièces', 'Technicien', 'Calibreur', 'Messages', 'Checklist', 'Photos', 'Documents', 'Marge', 'Historique'] as const
type Tab = (typeof ALL_TABS)[number]

export default function DossierView() {
  const { id } = useParams()
  useEffect(() => { if (id) try { localStorage.setItem('crm-dernier-dossier', id) } catch { /* rien */ } }, [id])   // notification test du CRM
  // dossier mémorisé avec son identifiant : un changement d'URL n'affiche jamais l'ancien dossier le temps de lire le nouveau
  const [cur, setCur] = useState<{ id: string; d: Dossier } | null>(null)
  const d = cur && cur.id === id ? cur.d : null
  const shown = useRef(d); shown.current = d
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    try {
      const frais = (x: Dossier | null) => { if (x) setCur({ id: id!, d: x }) }
      const data = shown.current ? await qDossier(id!) : await qDossierVite(id!, frais)
      if (!data) setMsg('Dossier introuvable.'); else { setCur({ id: id!, d: data }); setMsg('') }
    } catch {
      // relecture en échec (réseau coupé un instant) : on garde le dossier affiché, le message ne sert qu'à la première ouverture
      if (!shown.current) setMsg('Dossier indisponible hors ligne (ouvre-le une première fois avec du réseau).')
    }
  }, [id])
  const ver = useOutboxVersion()
  useEffect(() => { load() }, [load, ver])
  // 16/12/2026 : Vérif BDG changée ailleurs (autre poste) → la fiche se met à jour sans recharger
  useEffect(() => surMajBdg((m) => { if (m.id === id) setCur((c) => (c && c.id === id ? { id: c.id, d: { ...c.d, verif_bdg: m.v as Dossier['verif_bdg'] } } : c)) }), [id])
  useEffect(() => { const f = () => void load(); window.addEventListener('cession-maj', f); return () => window.removeEventListener('cession-maj', f) }, [load])   // 15/12/2026 : bandeau cession à jour

  if (!d) return <div className="center">{msg || 'Chargement…'}</div>
  return <Body key={d.id} d={d} msg={msg} setMsg={setMsg} load={load} />
}

function Body({ d, msg, setMsg, load }: { d: Dossier; msg: string; setMsg: (s: string) => void; load: () => Promise<void> }) {
  const { isAdmin, isStaff, role, session } = useAuth()
  const { techniciens, calibreurs, ready: refsReady } = useRefs()
  const [tab, setTab] = useState<Tab>(role === 'technicien' || role === 'calibreur' ? 'Checklist' : new URLSearchParams(location.search).get('onglet') === 'messages' ? 'Messages' : new URLSearchParams(location.search).get('onglet') === 'calibreur' ? 'Calibreur' : 'Infos')   // tout le bureau (administrateur, opérateur, télépro) arrive sur les informations du dossier ; le technicien et le calibreur sur leur checklist
  const loc = useLocation()
  const [exporting, setExporting] = useState(false)
  const [dispatch, setDispatch] = useState<null | 'tech' | 'calibreur'>(null)
  // Suppression (super administrateur) : on écrit SUPPRESSION en majuscules pour confirmer, puis tout part (base + fichiers), tracé dans le journal
  const nav = useNavigate()
  const [deleting, setDeleting] = useState(false)
  const [delNum, setDelNum] = useState('')
  const [delBusy, setDelBusy] = useState(false)
  const [delErr, setDelErr] = useState('')
  async function supprimer() {
    if (!navigator.onLine) { setDelErr('La suppression nécessite une connexion.'); return }
    setDelBusy(true); setDelErr('')
    try { await supprimerDossier(d.id); nav('/dossiers', { replace: true }) }
    catch (e) { setDelErr(e instanceof Error ? e.message : 'Suppression impossible.'); setDelBusy(false) }
  }
  const { tpl, phases, reload, loaded, ready } = useChecklist(d)
  const pending = useOutbox().filter((o) => o.dossierId === d.id).length
  // 15/12/2026 (propriétaire) : Historique en onglet, à côté de Marge (administrateur) : tout ce qui s'est passé sur le dossier, qui, quand
  // bureau (25/11/2026) : plus de Checklist ; l'onglet Photos montre les 4 photos du technicien pour l'expert
  // 25/11/2026 : onglet « Marge » (calculateur de marge du dossier), administrateur seulement
  const TABS = ALL_TABS.filter((t) => (isAdmin || t !== 'Historique') && (isStaff || t !== 'Documents') && (!isStaff || t !== 'Checklist') && (isAdmin || t !== 'Marge') && (isStaff || (t !== 'Technicien' && t !== 'Calibreur' && t !== 'Pièces')))
  const [menu, setMenu] = useState(false)
  const [sec, setSec] = useState<Record<string, boolean>>({})
  const [cloture, setCloture] = useState<{ busy: boolean; err: string }>({ busy: false, err: '' })
  const [luTick, setLuTick] = useState(0)
  // Dernier lien du portail (envoyé ou non) : la carte « À faire » propose de l'envoyer tant qu'il n'est pas parti
  const [lien, setLien] = useState<{ sent_at: string | null; use_count: number; last_used_at: string | null } | null | undefined>(undefined)
  const [envoi, setEnvoi] = useState<{ busy: boolean; msg: string; ok: boolean }>({ busy: false, msg: '', ok: true })
  const lireLien = useCallback(async () => {
    if (!isStaff) return
    const { data, error } = await supabase.from('client_tokens').select('sent_at,use_count,last_used_at').eq('dossier_id', d.id).eq('kind', 'portail').order('created_at', { ascending: false }).limit(1)
    if (!error) setLien(((data ?? [])[0] as typeof lien) ?? null)
  }, [d.id, isStaff])
  useEffect(() => { void lireLien(); const t = setInterval(() => { if (!document.hidden) void lireLien() }, 45_000); return () => clearInterval(t) }, [lireLien, d.updated_at])
  async function envoyerLien() {
    if (!navigator.onLine) return setEnvoi({ busy: false, ok: false, msg: 'Pas de connexion : le lien n’est pas parti.' })
    setEnvoi({ busy: true, msg: '', ok: true })
    const { data, error } = await supabase.functions.invoke('send-client-link', { body: { dossier_id: d.id } })
    if (error) {
      let m = 'Envoi impossible. Réessaie.'
      try { const r = (error as { context?: Response }).context; if (r) m = ((await r.json()) as { error?: string }).error ?? m } catch { /* défaut */ }
      return setEnvoi({ busy: false, ok: false, msg: m })
    }
    memoriserLien(d.id, data)
    setEnvoi({ busy: false, ok: data?.channel === 'email+sms', msg: data?.channel === 'email+sms' ? 'Lien envoyé par SMS et par e-mail.' : `Lien envoyé par e-mail seulement : ${pourquoiPasSms(data) || 'SMS non parti'}.` })
    await lireLien(); setSec((x) => ({ ...x, pieces: true }))
  }
  const nonLus = useNonLus(d.id, luTick)
  const marquerLu = useCallback(() => setLuTick((t) => t + 1), [])
  const refresh = useCallback(async () => { await Promise.all([load(), reload()]) }, [load, reload])
  useAutoStatus(d, role, refresh)   // technicien : le statut suit ses photos envoyées

  async function save(row: Record<string, unknown>): Promise<string | void> {
    if (!navigator.onLine) return 'Modification des infos : connexion requise.'
    const fix = await getFix(3000)
    const { error } = await supabase.from('dossiers').update({ ...row, geo_lat: fix?.lat ?? null, geo_lng: fix?.lng ?? null, geo_acc: fix?.accuracy ?? null }).eq('id', d.id)
    if (error) return describeLoadError(error, 'Enregistrement')
    await refresh()
  }
  // Le technicien ouvre le dossier : accusé de réception horodaté (visible par l'admin)
  useEffect(() => {
    if (role === 'technicien' && d.technicien_id === session.user.id && d.sent_to_tech_at && !d.tech_seen_at && navigator.onLine)
      techMark(d.id, { seen: true }).then(() => load())
  }, [role, d.id, d.technicien_id, d.sent_to_tech_at, d.tech_seen_at, session.user.id, load])

  // Fin d'intervention : détectée par la checklist, uniquement quand tout est synchronisé (rien en attente)
  const done = useMemo(() => techDone(phases), [phases])
  const prog = useMemo(() => techProgress(phases), [phases])
  useEffect(() => {
    // 01/12/2026 : seulement le technicien interne sur SON dossier. Avant, le bureau qui ouvrait la fiche remettait « fin d'intervention »
    // à zéro (checklist interne vide) alors que la pose était faite dans l'app /tech ou déclarée « Pose terminée » → restait « en cours ».
    if (!loaded || pending > 0 || !navigator.onLine || role !== 'technicien' || d.technicien_id !== session.user.id) return
    if (done && !d.tech_done_at) techMark(d.id, { done: true }).then(() => load())
    else if (!done && d.tech_done_at) techMark(d.id, { done: false }).then(() => load())
  }, [done, loaded, pending, d.tech_done_at, d.id, d.technicien_id, session.user.id, role, load])

  // tant que la liste des techniciens n'est pas lue, on n'affiche pas « Non affecté » sur un dossier affecté
  // Réponse du technicien partenaire à la proposition de rendez-vous (relue toutes les 15 s) ; un technicien interne n'a rien à accepter
  const [prop, setProp] = useState<{ technicien_id: string; statut: string; motif_refus: string | null; repondu_at: string | null } | null>(null)
  useEffect(() => {
    if (!isStaff) return
    let vivant = true
    const lire = async () => { const { data, error } = await supabase.from('rdv_propositions').select('technicien_id,statut,motif_refus,repondu_at').eq('dossier_id', d.id).neq('statut', 'annule').order('created_at', { ascending: false }).limit(1); if (vivant && !error) setProp(((data ?? [])[0] as typeof prop) ?? null) }   // lecture en échec : on garde l'état affiché
    void lire(); const t = setInterval(() => { if (document.visibilityState === 'visible') void lire() }, 45000)   // 15/12/2026 (latence) : 15 s → 45 s
    return () => { vivant = false; clearInterval(t) }
  }, [d.id, isStaff])
  const nomDe = (id: string | null | undefined) => (id ? techniciens.find((t) => t.id === id)?.nom ?? (refsReady ? 'Technicien' : '…') : '')
  // la proposition ne compte que si elle concerne le technicien du dossier (sinon on afficherait la réponse d'un autre technicien, après un changement)
  const propDuTech = prop && (!d.technicien_id || prop.technicien_id === d.technicien_id) ? prop : null
  const reponse: { label: string; tone: string; detail: string; court: string } | null = !isStaff || !d.date_intervention ? null
    : d.technicien_id && propDuTech?.statut === 'accepte' ? { label: `✓ Mission acceptée par ${nomDe(d.technicien_id)}`, tone: 'green', detail: `${nomDe(d.technicien_id)} a accepté la mission${propDuTech.repondu_at ? ` le ${dateTimeFR(propDuTech.repondu_at)}` : ''}`, court: `a accepté la mission${propDuTech.repondu_at ? ` le ${dateTimeFR(propDuTech.repondu_at)}` : ''}` }
    : propDuTech?.statut === 'en_attente' && !d.sent_to_tech_at ? { label: `Proposé à ${nomDe(propDuTech.technicien_id)} : en attente de sa réponse`, tone: 'blue', detail: `Proposé à ${nomDe(propDuTech.technicien_id)}, en attente de sa réponse`, court: 'proposé, en attente de sa réponse' }
    : propDuTech?.statut === 'refuse' && !d.sent_to_tech_at ? { label: `✖ Refusé par ${nomDe(propDuTech.technicien_id)}`, tone: 'red', detail: `${nomDe(propDuTech.technicien_id)} a refusé${propDuTech.motif_refus ? ` : « ${propDuTech.motif_refus} »` : ''}`, court: `a refusé${propDuTech.motif_refus ? ` : « ${propDuTech.motif_refus} »` : ''}` }
    : d.technicien_id && d.sent_to_tech_at ? { label: `✓ Programmé pour ${nomDe(d.technicien_id)}`, tone: 'green', detail: `Programmé pour ${nomDe(d.technicien_id)} : il le voit dans son application`, court: 'programmé' }
    : null
  const techName = !d.technicien_id ? (propDuTech?.statut === 'en_attente' ? nomDe(propDuTech.technicien_id) : 'Non affecté') : techniciens.find((t) => t.id === d.technicien_id)?.nom ?? (refsReady ? 'Technicien inconnu' : '…')
  const next = nextAction(phases)
  const missing = missingForTech(d)
  const flowNext = !isStaff ? null
    : !d.sent_to_tech_at ? (missing.length ? { text: missingText(missing), run: () => setTab('Infos') }
      : d.technicien_id ? { text: `Proposer le rendez-vous à ${techName}`, run: () => setTab('Infos') }
      : { text: 'Envoyer au technicien', run: () => setDispatch('tech') })
    : d.tech_done_at && needsCalibrage(d) && !d.sent_to_calibreur_at ? { text: 'Envoyer au calibreur', run: () => setDispatch('calibreur') } : null
  const waitingReport = needsCalibrage(d) && !!d.sent_to_calibreur_at && !phases.flatMap((p) => p.steps).find((s) => s.step.key === 'p4_calibrage')?.done
  // la préparation du dossier est le travail du bureau
  const waitingAdmin = !isStaff && !!phases[0] && !phases[0].complete
  const nextText = !ready ? 'Chargement…' : flowNext ? flowNext.text : waitingAdmin ? 'En attente de la préparation par l’administrateur' : isStaff && waitingReport ? 'En attente du rapport du calibreur' : !isStaff && d.tech_done_at ? 'Intervention terminée ✅' : next ? next.text : phases.every((p) => p.complete) ? 'Dossier complet' : 'Débloquer la phase suivante'
  const chip = flowChip(d, isStaff)

  // ---- Fiche simplifiée (21/11/2026) : une seule chose à faire, mise en avant ; le reste en sections repliables.
  // Mêmes règles qu'avant (flowNext, missingForTech, calibrage) : seul l'affichage change. Ajout : « Clôturer » en fin de parcours.
  const termine = ['Clos', 'Annulé', 'Payé'].includes(d.statut)
  const peutCloturer = isStaff && !termine && !!d.tech_done_at && (!needsCalibrage(d) || !!d.calibration_status)
  const ouvrir = (k: string) => { setTab('Infos'); setSec((x) => ({ ...x, [k]: true })); setTimeout(() => document.getElementById(`sec-${k}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60) }
  async function cloturer() {
    setCloture({ busy: true, err: '' })
    const e = await advanceStatus(d.id, 'Clos')
    setCloture({ busy: false, err: e ?? '' })
    if (!e) await refresh()
  }
  const quand = d.date_intervention ? `${new Date(`${d.date_intervention.slice(0, 10)}T12:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}${d.heure_intervention ? ` à ${d.heure_intervention.slice(0, 5).replace(':', 'h')}` : ''}` : ''
  type Carte = { titre: string; detail?: string; bouton?: { label: string; run: () => void; busy?: boolean } }
  const carte: Carte | null = !isStaff || !ready ? null
    : termine ? { titre: d.statut === 'Annulé' ? 'Dossier annulé' : 'Dossier clos', detail: 'Plus rien à faire sur ce dossier.' }
    : d.statut === 'Nouveau' && !d.sent_to_tech_at && !d.date_intervention && missing.length > 0 && lien !== undefined && !lien?.sent_at ? { titre: 'Envoyer le lien au client', detail: 'Il reçoit le lien de son portail par SMS et par e-mail pour envoyer son avis d’impôt, son attestation et ses photos. Si le dossier n’est pas complet, une seule relance part par e-mail le lendemain.', bouton: { label: 'Envoyer le lien (SMS + e-mail)', run: () => void envoyerLien(), busy: envoi.busy } }
    : d.statut === 'Nouveau' && !d.sent_to_tech_at && !d.date_intervention && missing.length > 0 ? { titre: 'En attente du client', detail: `Lien envoyé le ${lien?.sent_at ? dateTimeFR(lien.sent_at) : '…'}${lien?.last_used_at ? ` · ouvert ${lien.use_count} fois, dernière visite le ${dateTimeFR(lien.last_used_at)}` : ' · pas encore ouvert'}. Ce qu’il envoie arrive dans « Pièces du client ».`, bouton: { label: 'Voir les pièces du client', run: () => ouvrir('pieces') } }
    : !d.sent_to_tech_at && missing.length ? { titre: 'Dossier à compléter', detail: `${missingText(missing)} pour pouvoir envoyer au technicien.`, bouton: { label: 'Compléter', run: () => ouvrir('infos') } }
    : !d.sent_to_tech_at && !d.date_intervention ? { titre: 'Choisir le rendez-vous', detail: 'Les créneaux sont proposés selon les tournées des techniciens.', bouton: { label: 'Voir les créneaux', run: () => ouvrir('rdv') } }
    : !d.sent_to_tech_at && d.technicien_id ? { titre: `Proposer le rendez-vous à ${techName}`, detail: quand, bouton: { label: 'Proposer', run: () => ouvrir('rdv') } }
    : !d.sent_to_tech_at ? { titre: 'Envoyer au technicien', detail: quand, bouton: { label: 'Envoyer au technicien', run: () => setDispatch('tech') } }
    : d.tech_done_at && needsCalibrage(d) && !d.sent_to_calibreur_at ? { titre: 'Intervention terminée : envoyer au calibreur', bouton: { label: 'Envoyer au calibreur', run: () => setDispatch('calibreur') } }
    : waitingReport ? { titre: 'En attente du rapport du calibreur', detail: d.sent_to_calibreur_at ? `Envoyé le ${dateTimeFR(d.sent_to_calibreur_at)}.` : '' }
    : peutCloturer ? { titre: 'Intervention terminée', detail: needsCalibrage(d) ? `Calibrage : ${d.calibration_status === 'calibre' ? 'fait' : 'non calibré'}.` : 'Tout est fait : tu peux clôturer le dossier.', bouton: { label: 'Clôturer le dossier', run: () => void cloturer(), busy: cloture.busy } }
    : { titre: `Chez ${techName}${quand ? ` · ${quand}` : ''}`, detail: `${d.tech_seen_at ? `Ouvert le ${dateTimeFR(d.tech_seen_at)}` : 'Pas encore ouvert par le technicien'} · ${prog.done} étape${prog.done > 1 ? 's' : ''} sur ${prog.total}${reponse ? ` · ${reponse.court}` : ''}` }
  const repli = (k: string, defaut: boolean) => ({ id: `sec-${k}`, className: 'repli', open: sec[k] ?? defaut, onToggle: (e: React.SyntheticEvent<HTMLDetailsElement>) => { const o = e.currentTarget.open; setSec((x) => (x[k] === o ? x : { ...x, [k]: o })) } })

  return (
    <div className="page">
      <div className="page-head"><div className="page-head-main"><Link className="back" to="/dossiers">← Dossiers</Link></div>
        {isStaff && <div className="head-actions menu-plus">
          <button className="btn" aria-haspopup="menu" aria-expanded={menu} aria-label="Autres actions" onClick={() => setMenu((m) => !m)}>⋯</button>
          {menu && <><div className="menu-fond" onClick={() => setMenu(false)} aria-hidden="true" />
            <div className="menu-liste" role="menu">
              <button role="menuitem" onClick={() => { setMenu(false); setExporting(true) }}>Exporter le dossier (PDF)</button>
              {isAdmin && <button role="menuitem" onClick={() => { setMenu(false); setTab('Historique') }}>Historique du dossier</button>}
              {isAdmin && <button role="menuitem" className="danger" onClick={() => { setMenu(false); setDelNum(''); setDelErr(''); setDeleting(true) }}>Supprimer le dossier</button>}
            </div></>}
        </div>}</div>
      {exporting && <Suspense fallback={null}><ExportSheet dossier={d} onClose={() => setExporting(false)} /></Suspense>}
      {deleting && (
        <div className="overlay"><div className="sheet">
          <button className="close" onClick={() => setDeleting(false)} aria-label="Fermer" disabled={delBusy}>✕</button>
          <h2>Supprimer le dossier {d.numero}</h2>
          <p>Le dossier, ses photos, ses documents, sa checklist, ses liens client et ses exports seront effacés définitivement. La suppression reste inscrite dans l’historique.</p>
          <label>Pour confirmer, écris <b>SUPPRESSION</b> en majuscules
            <input value={delNum} onChange={(e) => setDelNum(e.target.value)} placeholder="SUPPRESSION" autoComplete="off" autoCapitalize="characters" spellCheck={false} autoFocus /></label>
          {delErr && <p className="error" role="alert">{delErr}</p>}
          <div className="row" style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 12 }}>
            <button className="btn" onClick={() => setDeleting(false)} disabled={delBusy}>Annuler</button>
            <button className="btn danger" onClick={supprimer} disabled={delBusy || delNum.trim() !== 'SUPPRESSION'}>{delBusy ? 'Suppression…' : 'Supprimer définitivement'}</button>
          </div>
        </div></div>
      )}

      <section className="dossier-head">
        {isStaff && d.cession_signee === false && !d.date_intervention && <p className="cession-alerte" role="alert">✍️ <b>Cession de créance pas encore signée.</b> Dites au client : <i>« Vous serez recontacté pour signer la cession de créance. »</i> Les créneaux se proposent quand même (bouton « Demander au bureau de la faire signer » dans Rendez-vous).</p>}
        {isStaff && d.alerte_plaque && <p className="alerte-plaque" role="alert">⚠️ <b>Attention, problème sur ce dossier :</b> {d.alerte_plaque} <span className="muted">Rien n’est bloqué : vérifiez l’avis d’impôt et l’attestation dans les pièces du client.</span></p>}
        <div className="dossier-top">
          <div className="dossier-id">
            <Plate value={d.plaque} size="lg" />
            <div><h1>{[d.marque, d.modele].filter(Boolean).join(' ') || 'Véhicule non renseigné'}</h1>
              <p className="sub">{d.numero}{d.client_nom ? ` — ${[d.client_prenom, d.client_nom].filter(Boolean).join(' ')}` : ''} · {vitrageLabel(d.vitrage)}</p></div>
          </div>
          {/* 16/12/2026 (propriétaire) : Vérif BDG d'un coup d'œil, en haut à droite, dès l'ouverture du dossier */}
          {isStaff && <VerifBdg compact dossierId={d.id} valeur={d.verif_bdg} onFait={() => void load()} />}
          <div className="head-actions">{isStaff && e164(d.client_telephone) && <a className="btn primary btn-appel" href={`tel:+${e164(d.client_telephone)}`} title={`Appeler ${d.client_telephone} avec Ringover`} onClick={(e) => { if (appelerRingover(d.client_telephone, lancerAppelCrm)) e.preventDefault() }}>📞 Appeler</a>}{isStaff && ['Nouveau', 'Infos client reçues', 'Garantie vérifiée', 'Accord assureur'].includes(d.statut) && <EtapeChip etape={d.etape_bureau} />}<StatusChip statut={d.statut} simple={!isStaff} />{isStaff && !d.date_intervention && d.statut !== 'Annulé' && d.statut !== 'Clos' && <PriseRdvBouton cle={d.id} api={{ lire: () => cessionCrm.lire(d.id), repondre: (v) => cessionCrm.repondre(d.id, v) }} onAller={() => { setTab('Technicien'); window.setTimeout(() => document.getElementById('bloc-rdv')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 250) }} />}{isStaff && !(d as { acquis_at?: string | null }).acquis_at && !!d.date_intervention && d.date_intervention.slice(0, 10) <= paris(new Date()).jour && !['Annulé', 'Clos'].includes(d.statut) && <button type="button" className="btn small btn-pose-finie" title="L’intervention est passée : confirmez la pose (onglet Technicien)" onClick={() => { setTab('Technicien'); setTimeout(() => document.querySelector('.tc-pose')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 200) }}>✓ Pose terminée ?</button>}{reponse ? <span className={`chip ${reponse.tone}`} title={reponse.detail}>{reponse.label}</span> : chip && !termine && <span className={`chip ${chip.tone}`}>{chip.label}</span>}</div>
        </div>
        {/* 25/11/2026 : en haut, les étapes du dossier (celles du bureau), plus le statut technique */}
        {isStaff ? <EtapesStepper etape={d.etape_bureau} /> : <Stepper statut={d.statut} simple />}
        {/* 10/12/2026 : le rendez-vous de pose (et le calibrage) en haut du dossier, dès qu'il est confirmé ; « en cours de recherche » avant.
            « Pose terminée ? » comparait avec la date UTC (entre minuit et 1 h, la veille) : jour de Paris maintenant. */}
        {isStaff && <RdvEnTete dossier={d} />}
        {/* 02/12/2026 : les circonstances toujours visibles en haut du dossier ; en rouge si la saisie ne les a pas écrites */}
        {isStaff && <div className={`dv-circ${verifierCirconstances(d.contexte_sinistre).ok ? '' : ' manque'}`} id="dv-circ">
          <Circonstances obligatoire texte={d.contexte_sinistre} enregistrer={async (t) => {
            const { error } = await supabase.from('dossiers').update({ contexte_sinistre: t || null }).eq('id', d.id)
            if (error) throw new Error('Enregistrement impossible.')
            refresh()
          }} />
        </div>}
        {/* 09/12/2026 : « Nécessite un calibrage ? » dès la création du dossier, entre les circonstances et le résumé */}
        {isStaff && <CalibrageQuestion valeur={d.calibrage_reponse} dossier={d} enregistrer={async (v) => {
          const { error } = await supabase.from('dossiers').update({ calibrage_reponse: v, calibrage_requis: v === 'oui' }).eq('id', d.id)
          if (error) throw new Error('Enregistrement impossible.')
          refresh()
        }} />}
        {/* 25/11/2026 : « À faire maintenant » remplacé par l'analyse de l'IA (demande du propriétaire) */}
        {isStaff ? (<>
          <Suspense fallback={null}><AnalyseIA dossierId={d.id} etape={d.etape_bureau ?? 'nouveau'} telephone={d.client_telephone} onChange={refresh} aller={(o) => setTab(o)} poseFaite={blocageTech(d) !== null} /></Suspense>
          {cloture.err && <p className="error" role="alert">{cloture.err}</p>}{envoi.msg && <p className={envoi.ok ? 'okmsg' : 'error'} role="status">{envoi.msg}</p>}
        </>) : (
          <button className="next" disabled={!ready} onClick={() => (flowNext ? flowNext.run() : !waitingAdmin && next && setTab(next.tab))}><div><span>Prochaine action</span>{nextText}</div><ArrowRight size={20} /></button>
        )}
      </section>
      {isStaff && <BandeauPrincipe quand={d.rdv_principe_at} par={d.rdv_principe_par} />}
      {dispatch && <Suspense fallback={null}><DispatchSheet kind={dispatch} dossier={d} onClose={() => setDispatch(null)} onDone={() => refresh()} /></Suspense>}
      <nav className="tabs" aria-label="Sections du dossier">
        {TABS.map((t) => <button key={t} className={tab === t ? 'tab on' : 'tab'} onClick={() => setTab(t)}>{t === 'Messages' ? 'Messagerie' : t}{t === 'Messages' && nonLus ? <span className="tab-n">{nonLus}</span> : null}</button>)}
      </nav>
      <main className="col">
        {/* 10/12/2026 (audit) : une erreur dans un onglet (ou un morceau de code introuvable après un déploiement) n'efface plus tout l'écran */}
        <BarriereErreur key={tab}>
        {msg && <p className="muted">{msg}</p>}
        {tab === 'Infos' && !isStaff && <InfoReadOnly d={d} />}
        {/* 25/11/2026 : plus de blocs à déplier, tout est à plat, dans l'ordre du parcours. Ancien « Rendez-vous et technicien » et « Suivi » retirés (anciens comptes) */}
        {tab === 'Infos' && isStaff && <div className="blocs">
          <section className="bloc" id="sec-sinistre"><h3>Le sinistre</h3><SinistreCRM d={d} onChange={refresh} /></section>
          <section className="bloc" id="sec-commande"><h3>🔧 Commande et pose de la PAC</h3><CommandePac dossier={d} onChange={refresh} /></section>
          <section className="bloc" id="sec-appels"><h3>📞 Appels</h3>{!termine && <RappelCrm dossierId={d.id} email={d.client_email} />}<Appels dossierId={d.id} telephone={d.client_telephone} /></section>
          <section className="bloc" id="sec-infos"><h3>📋 Client, véhicule, assurance</h3><DossierForm dossier={d} techniciens={techniciens} calibreurs={calibreurs} onSave={save} /></section>
          <section className="bloc" id="sec-prix"><h3>📍 Lieu, météo et prix</h3><Suspense fallback={null}><RdvPanel dossier={d} onChange={refresh} /></Suspense></section>
          <section className="bloc bloc-cloture" id="sec-cloture"><h3>🔒 Clôture du dossier</h3>
            {termine
              ? <p>Dossier <b>{d.statut === 'Annulé' ? 'annulé' : 'clôturé'}</b>. Il est conservé <b>12 mois</b>, puis supprimé définitivement du serveur.</p>
              : <><p className="muted small">Quand tout est fini (pose faite, documents reçus, payé), clôturez le dossier. Il est alors conservé <b>12 mois</b>, puis supprimé définitivement du serveur.</p>
                <button type="button" className="btn" disabled={cloture.busy} onClick={() => { if (confirm('Clôturer ce dossier ?')) void cloturer() }}>{cloture.busy ? 'Clôture…' : '🔒 Clôturer le dossier'}</button></>}
            {cloture.err && <p className="error" role="alert">{cloture.err}</p>}
          </section>
        </div>}
        {/* 25/11/2026 : « Pièces du client » = le lien du client, là où tout part */}
        {tab === 'Pièces' && isStaff && <div className="blocs"><section className="bloc"><h3>🔗 Lien du client et pièces reçues</h3><ClientLinkPanel dossier={d} onChange={refresh} /></section></div>}
        {tab === 'Technicien' && isStaff && <div className="blocs"><section className="bloc"><Suspense fallback={null}><TechCrm dossier={d} onChange={refresh} /></Suspense></section></div>}
        {tab === 'Calibreur' && isStaff && <div className="blocs"><section className="bloc"><Suspense fallback={null}><CalCrm dossierId={d.id} /></Suspense></section></div>}
        {tab === 'Messages' && isStaff && <Suspense fallback={null}><MessagerieTech dossier={d} onChange={refresh} /></Suspense>}
        {tab === 'Messages' && <DossierMessages dossierId={d.id} onLu={marquerLu} />}
        {tab === 'Checklist' && <ChecklistTab dossier={d} phases={phases} tpl={tpl} ready={ready} reload={reload} onChange={refresh} />}
        {tab === 'Marge' && isAdmin && <Suspense fallback={<p className="muted">Chargement…</p>}><MargeDossier dossier={d} /></Suspense>}
        {tab === 'Photos' && (isStaff ? <Suspense fallback={null}><PhotosTech dossierId={d.id} /></Suspense> : <PhotosTab dossier={d} onChange={refresh} />)}
        {tab === 'Documents' && <Suspense fallback={<p className="muted">Chargement…</p>}><DocumentsTab dossier={d} onChange={refresh} /></Suspense>}
        {tab === 'Historique' && isAdmin && <HistoryTab dossierId={d.id} profiles={techniciens} />}
        </BarriereErreur>
      </main>
    </div>
  )
}
