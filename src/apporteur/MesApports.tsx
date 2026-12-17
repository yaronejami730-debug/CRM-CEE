import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import { useAuth } from '../lib/auth'
import { dateFR } from '../dossiers/types'
import { describeLoadError } from '../offline/cache'

// « Mes apports d'affaires » : les dossiers que ce technicien a enregistrés lui-même par son lien d'apporteur (fonction mes_apports, migration 66).
// Distinct de « Mes interventions » (les dossiers qu'il pose en tant que technicien), même si un dossier peut être dans les deux.
interface Apport { id: string; numero: string; client_prenom: string | null; client_nom: string | null; client_telephone: string | null; client_adresse: string | null; statut: string; created_at: string; date_intervention: string | null; heure_intervention: string | null; technicien_id: string | null; cloture: boolean }

export default function MesApports({ embarque = false }: { /** rendu dans l'accueil du technicien (sans en-tête de page) */ embarque?: boolean }) {
  const nav = useNavigate()
  const { session } = useAuth()
  const [rows, setRows] = useState<Apport[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let vivant = true
    supabase.rpc('mes_apports').then(({ data, error }) => { if (!vivant) return; if (error) setError(describeLoadError(error, 'Mes apports')); else setRows((data ?? []) as Apport[]) })
    return () => { vivant = false }
  }, [])
  const liste = (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      {rows === null ? <p className="muted">Chargement…</p> : rows.length === 0 ? (
        <div className="empty"><b>Aucun dossier apporté pour l’instant</b>Chaque client que tu enregistres avec ton lien d’apporteur d’affaires apparaît ici, avec l’avancement de son dossier.</div>
      ) : (
        <div className="dcards" aria-label="Dossiers apportés">{rows.map((d) => {
          const mien = d.technicien_id === session.user.id   // aussi affecté à lui comme technicien : il peut ouvrir le dossier
          return (
            <article key={d.id} className={`dcard${mien ? ' link' : ''}`} role={mien ? 'link' : undefined} tabIndex={mien ? 0 : undefined} onClick={mien ? () => nav(`/dossiers/${d.id}`) : undefined} onKeyDown={mien ? (e) => { if (e.key === 'Enter') nav(`/dossiers/${d.id}`) } : undefined}>
              <div className="top"><b>{d.numero}</b><span className={`chip ${d.cloture ? 'grey' : d.date_intervention ? 'green' : 'amber'}`}>{d.cloture ? 'Clos' : d.date_intervention ? `Rendez-vous ${dateFR(d.date_intervention)}${d.heure_intervention ? ` ${d.heure_intervention.slice(0, 5)}` : ''}` : d.statut}</span></div>
              <div className="veh">{`${d.client_prenom ?? ''} ${d.client_nom ?? ''}`.trim() || 'Client'}</div>
              <div className="meta">{d.client_telephone && <span>{d.client_telephone}</span>}{d.client_adresse && <span>{d.client_adresse}</span>}</div>
              <div className="meta"><span>Enregistré le {dateFR(d.created_at)}</span>{mien ? <span className="chip blue">C’est toi qui interviens</span> : <span className="muted small">Pris en charge par l’équipe</span>}</div>
            </article>)
        })}</div>)}
    </>)
  if (embarque) return liste
  return (
    <div className="page">
      <header className="page-head"><div className="page-head-main"><h1>Mes apports d’affaires</h1><p className="sub">Les clients que tu as enregistrés avec ton lien d’apporteur, et où en est leur dossier</p></div></header>
      <main>{liste}</main>
    </div>)
}
