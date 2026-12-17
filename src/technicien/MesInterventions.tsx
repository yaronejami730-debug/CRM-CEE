import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Plate from '../ui/Plate'
import { describeLoadError } from '../offline/cache'
import { prefetch, qDossiers } from '../offline/queries'
import { useOutboxVersion } from '../offline/hooks'
import { telHref } from '../types'
import type { Dossier, StatutTechnicien } from '../dossiers/types'
import { addDays, dayLabel, heureCourte, isoDay, planDuJour, statutTech } from './day'
import { destination, mapsUrl, wazeUrl } from './links'
import MesApports from '../apporteur/MesApports'

const TONE: Record<StatutTechnicien, string> = { Ouvert: 'grey', 'Avant pose': 'amber', 'Pendant pose': 'amber', 'Après pose': 'amber', 'Posé': 'teal', Clos: 'grey' }

// Page d'accueil du technicien : ses interventions du jour, une plaque = une intervention. Utilisable d'une main, en extérieur.
export default function MesInterventions() {
  const nav = useNavigate()
  const [rows, setRows] = useState<Dossier[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const today = isoDay(new Date())
  const [day, setDay] = useState(today)
  // Deux cases : les dossiers qu'il pose (technicien) et ceux qu'il a apportés par son lien d'apporteur d'affaires — un dossier peut être dans les deux
  const [vue, setVue] = useState<'interventions' | 'apports'>(() => (location.pathname.endsWith('/apports') ? 'apports' : 'interventions'))
  const ver = useOutboxVersion()

  const load = useCallback(async () => {
    try { const data = await qDossiers(); setRows(data); setError(''); void prefetch(data) }
    catch (e) { setError(describeLoadError(e, 'Chargement des interventions')) }
    setLoading(false)
  }, [])
  useEffect(() => { void load() }, [load, ver])

  const { jour, retards, sansDate } = useMemo(() => planDuJour(rows, day, today), [rows, day, today])
  const n = jour.length

  const card = (d: Dossier, withDate = false) => {
    const h = heureCourte(d.heure_intervention)
    const dest = destination(d), maps = mapsUrl(dest), waze = wazeUrl(dest)
    const st = statutTech(d)
    const open = () => nav(`/dossiers/${d.id}`)
    return (
      <article key={d.id} className="tch-card" role="link" tabIndex={0} onClick={open} onKeyDown={(e) => { if (e.key === 'Enter') open() }} aria-label={`Intervention ${d.plaque}`}>
        <div className="tch-top">
          <div className="tch-hour">{h ?? d.creneau ?? '—'}{withDate && d.date_intervention ? <small>{new Date(`${d.date_intervention}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}</small> : null}</div>
          <Plate value={d.plaque || '—'} size="md" />
          <span className={`chip ${TONE[st]}`}>{st}</span>
        </div>
        <div className="tch-veh">{[d.marque, d.modele].filter(Boolean).join(' ') || 'Véhicule'}{d.client_nom ? <span> · {[d.client_prenom, d.client_nom].filter(Boolean).join(' ')}</span> : null}</div>
        {d.client_adresse && <div className="tch-addr">{d.client_adresse}</div>}
        <div className="tch-links" onClick={(e) => e.stopPropagation()}>
          {maps && <a className="btn" href={maps} target="_blank" rel="noopener noreferrer">📍 Itinéraire</a>}
          {waze && <a className="btn" href={waze} target="_blank" rel="noopener noreferrer">Waze</a>}
          {d.client_telephone && <a className="btn" href={telHref(d.client_telephone)}>📞 Appeler</a>}
        </div>
      </article>
    )
  }

  const cases = (
    <div className="choix" style={{ margin: '0 0 10px' }}>
      <button type="button" className={vue === 'interventions' ? 'on' : ''} onClick={() => setVue('interventions')}>Mes interventions<small>les dossiers que je pose</small></button>
      <button type="button" className={vue === 'apports' ? 'on' : ''} onClick={() => setVue('apports')}>Mes apports d’affaires<small>les clients que j’ai enregistrés</small></button>
    </div>)
  if (vue === 'apports') return (
    <div className="page tch">
      <header className="page-head"><div className="page-head-main"><h1>Mes apports d’affaires</h1></div></header>
      {cases}
      <main className="col"><MesApports embarque /></main>
    </div>)
  return (
    <div className="page tch">
      <header className="page-head"><div className="page-head-main"><h1>Mes interventions</h1></div></header>
      {cases}
      <div className="tch-day" role="group" aria-label="Choisir le jour">
        <button className="btn big" onClick={() => setDay(addDays(day, -1))} aria-label="Jour précédent">‹</button>
        <div className="tch-daylabel"><b>{day === today ? 'Aujourd’hui' : dayLabel(day)}</b>{day === today && <span>{dayLabel(day)}</span>}</div>
        <button className="btn big" onClick={() => setDay(addDays(day, 1))} aria-label="Jour suivant">›</button>
      </div>
      {day !== today && <button className="btn full-w" onClick={() => setDay(today)}>Revenir à aujourd’hui</button>}
      {error && <p className="error" role="alert">{error}</p>}
      {loading ? <p className="muted">Chargement…</p> : (
        <main className="col">
          {retards.length > 0 && <section><h2 className="tch-h late">En retard · {retards.length}</h2>{retards.map((d) => card(d, true))}</section>}
          <section>
            <h2 className="tch-h">{n === 0 ? 'Aucune intervention ce jour' : `${n} intervention${n > 1 ? 's' : ''}`}</h2>
            {jour.map((d) => card(d))}
            {n === 0 && retards.length === 0 && <div className="empty"><b>Rien de prévu</b>Les dossiers que l’administrateur t’envoie apparaissent ici, à leur date.</div>}
          </section>
          {sansDate.length > 0 && <section><h2 className="tch-h">Pas encore planifiées · {sansDate.length}</h2>{sansDate.map((d) => card(d))}</section>}
        </main>
      )}
    </div>
  )
}
