import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import Plate from '../ui/Plate'
import { vitrageLabel } from '../dossiers/types'
import { qDossier } from '../offline/queries'
import { useOutbox, useOutboxVersion } from '../offline/hooks'
import { useChecklist } from '../checklist/ChecklistTab'
import { StepControl, TYPES_CONTROLE, LegendeCtl } from '../checklist/CtlRow'
import { useItemPhoto } from '../checklist/itemPhoto'
import { saveItem, type SavePatch } from '../checklist/saveItem'
import { useAutoAdvance } from '../checklist/useAutoAdvance'
import { techDone, type CStep, type PhaseState } from '../checklist/engine'
import PhotosTab from '../dossiers/PhotosTab'
import InfoReadOnly from '../dossiers/InfoReadOnly'
import type { Phase } from '../dossiers/photoSteps'
import type { Dossier } from '../dossiers/types'
import { techMark } from '../dispatch/api'
import { telHref } from '../types'
import { heureCourte, statutTech } from './day'
import { destination, mapsUrl, wazeUrl } from './links'
import MessagesRepli from '../dossiers/MessagesRepli'
import RetourParking from '../rdv/RetourParking'

// Fiche d'intervention du technicien : AVANT → PENDANT → APRÈS. Une étape ne s'ouvre que quand la précédente est complète
// (photos obligatoires et contrôles). Le technicien ne voit ni garantie, ni accord assureur, ni facturation, ni documents de l'assurance.
export default function Intervention() {
  const { id } = useParams()
  const [d, setD] = useState<Dossier | null>(null)
  const [msg, setMsg] = useState('')
  const ver = useOutboxVersion()
  const load = useCallback(async () => {
    try { const data = await qDossier(id!); if (!data) setMsg('Intervention introuvable.'); else setD(data) }
    catch { setMsg('Intervention indisponible hors ligne (ouvre-la une première fois avec du réseau).') }
  }, [id])
  useEffect(() => { void load() }, [load, ver])
  if (!d) return <div className="center">{msg || 'Chargement…'}</div>
  return <Body d={d} load={load} />
}

// Étape bloquante d'une phase : ce qu'il reste à faire, en clair
export function blocage(ps: PhaseState): string | null {
  const s = ps.steps.find((x) => x.applicable && !x.done && x.step.required)
  return s ? (s.missing ?? s.step.label) : null
}

function Body({ d, load }: { d: Dossier; load: () => Promise<void> }) {
  const { session, role, profile } = useAuth()
  const { tpl, phases, reload, loaded } = useChecklist(d, { technicien: true })
  const pending = useOutbox().filter((o) => o.dossierId === d.id).length
  const refresh = useCallback(async () => { await Promise.all([load(), reload()]) }, [load, reload])
  const photo = useItemPhoto(d, tpl.options?.galerie)
  const [busy, setBusy] = useState('')
  const [showInfo, setShowInfo] = useState(false)

  // première phase ouverte non terminée ; la fiche passe d'elle-même à la suivante quand une phase est complète
  const firstOpen = useMemo(() => (phases.find((p) => p.unlocked && !p.complete) ?? phases[phases.length - 1])?.phase.key ?? '', [phases])
  const [tab, setTab] = useState('')
  useEffect(() => { setTab(firstOpen) }, [firstOpen])
  const cur = phases.find((p) => p.phase.key === tab) ?? phases[0]

  // accusé d'ouverture horodaté (visible de l'administrateur)
  useEffect(() => {
    if (d.technicien_id === session.user.id && d.sent_to_tech_at && !d.tech_seen_at && navigator.onLine) void techMark(d.id, { seen: true }).then(() => load())
  }, [d.id, d.technicien_id, d.sent_to_tech_at, d.tech_seen_at, session.user.id, load])

  // fin d'intervention : détectée par la checklist, uniquement quand tout est synchronisé
  const fini = useMemo(() => techDone(phases), [phases])
  useEffect(() => {
    if (!loaded || pending > 0 || !navigator.onLine) return
    if (fini && !d.tech_done_at) void techMark(d.id, { done: true }).then(() => load())
    else if (!fini && d.tech_done_at) void techMark(d.id, { done: false }).then(() => load())
  }, [fini, loaded, pending, d.tech_done_at, d.id, load])

  useAutoAdvance(d, tpl, phases, role, loaded, pending, refresh)

  async function save(step: CStep, patch: SavePatch) {
    setBusy(step.key)
    try { await saveItem(d.id, session.user.id, step, patch) } finally { setBusy('') }
  }

  const dest = destination(d), maps = mapsUrl(dest), waze = wazeUrl(dest), h = heureCourte(d.heure_intervention)
  const groupPhase = (ps: PhaseState) => ps.steps.find((s) => s.step.photoGroup)?.step.photoGroup as Phase | undefined
  const prev = cur ? phases[phases.indexOf(cur) - 1] : undefined

  return (
    <div className="page tch">
      <div className="page-head"><div className="page-head-main"><Link className="back" to="/">← Mes interventions</Link></div></div>

      <section className="tch-head">
        <div className="tch-top"><Plate value={d.plaque || '—'} size="lg" /><span className="chip teal" title="Vitrage à poser">{vitrageLabel(d.vitrage)}</span><span className="chip amber">{statutTech(d)}</span></div>
        <h1>{[d.marque, d.modele].filter(Boolean).join(' ') || 'Véhicule'}</h1>
        <p className="sub">{[d.client_prenom, d.client_nom].filter(Boolean).join(' ')}{h ? ` · ${h}` : d.creneau ? ` · ${d.creneau}` : ''}</p>
        {(d.rdv_adresse || d.client_adresse) && <p className="tch-addr">{d.rdv_adresse || d.client_adresse}</p>}
        {d.rdv_parking_nom && <p className="tch-addr">🅿️ Parking couvert : <b>{d.rdv_parking_nom}</b> (l’itinéraire y mène)</p>}
        <div className="tch-links">
          {maps && <a className="btn" href={maps} target="_blank" rel="noopener noreferrer">📍 Itinéraire</a>}
          {waze && <a className="btn" href={waze} target="_blank" rel="noopener noreferrer">Waze</a>}
          {d.client_telephone && <a className="btn" href={telHref(d.client_telephone)}>📞 Appeler</a>}
          <button className="btn" onClick={() => setShowInfo(!showInfo)}>{showInfo ? 'Masquer les infos' : 'Infos du dossier'}</button>
        </div>
        {showInfo && <InfoReadOnly d={d} />}
        {pending > 0 && <p className="alert-o">⏳ {pending} élément(s) en attente d’envoi : ils partent dès que le réseau revient.</p>}
        {(d.tech_done_at || fini) && <p className="tch-done">Intervention terminée ✅</p>}
      </section>

      <RetourParking dossierId={d.id} />
      <MessagesRepli dossierId={d.id} />

      <nav className="tch-steps" aria-label="Étapes de l’intervention">
        {phases.map((ps, i) => (
          <button key={ps.phase.key} className={`tch-step ${tab === ps.phase.key ? 'on' : ''} ${ps.complete ? 'ok' : ''}`} disabled={!ps.unlocked} onClick={() => setTab(ps.phase.key)} aria-current={tab === ps.phase.key ? 'step' : undefined}>
            <b>{ps.complete ? '✓' : ps.unlocked ? i + 1 : '🔒'}</b>
            <span>{ps.phase.title.split(' · ')[0]}</span>
            <small>{ps.done}/{ps.total}</small>
          </button>))}
      </nav>

      {cur && (
        <main className="col">
          <h2 className="tch-h">{cur.phase.title}</h2>
          {!cur.unlocked && prev && <p className="alert-o">🔒 Termine d’abord l’étape précédente{blocage(prev) ? ` : ${blocage(prev)}` : ''}.</p>}
          {cur.unlocked && (
            <>
              {groupPhase(cur) && <PhotosTab dossier={d} onChange={refresh} phases={[groupPhase(cur)!]} />}
              {cur.steps.some((s) => s.applicable && s.step.type === 'ctl') && <LegendeCtl />}
              {cur.steps.filter((s) => s.applicable && (TYPES_CONTROLE as readonly string[]).concat('check').includes(s.step.type)).map((s) => (
                <StepControl key={s.step.key} s={s} d={d} busy={busy === s.step.key} nom={profile.nom ?? ''} askPhoto={photo.ask} onSave={(p) => save(s.step, p)} />
              ))}
              {!cur.complete && blocage(cur) && <p className="muted small tch-need">Il reste : {blocage(cur)}</p>}
              {cur.complete && <p className="tch-done">Étape terminée ✅</p>}
            </>
          )}
        </main>
      )}
      {photo.node}
    </div>
  )
}
