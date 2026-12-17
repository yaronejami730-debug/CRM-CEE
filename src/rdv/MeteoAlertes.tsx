import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabase'
import { dateTimeFR } from '../dossiers/types'

interface Alerte { id: number; dossier_id: string; checked_at: string; verdict: 'favorable' | 'pluie' | 'trop_tot'; precedent: string | null; proba_max: number | null; details: { message?: string; numero?: string } | null }

// Notification CRM : le verdict météo d'un rendez-vous a changé (tâche de 7 h / 18 h). À acquitter une fois traité avec le client.
export default function MeteoAlertes() {
  const [al, setAl] = useState<Alerte[]>([])
  const load = useCallback(async () => {
    const { data } = await supabase.from('meteo_checks').select('id,dossier_id,checked_at,verdict,precedent,proba_max,details').eq('alerte', true).is('acquitte_at', null).order('checked_at', { ascending: false }).limit(20)
    setAl((data ?? []) as Alerte[])
  }, [])
  useEffect(() => { void load() }, [load])
  async function acquitter(id: number) { await supabase.from('meteo_checks').update({ acquitte_at: new Date().toISOString() }).eq('id', id); await load() }
  if (!al.length) return null
  return (
    <section className="alertes-meteo" aria-label="Alertes météo">
      <b>🔔 {al.length} rendez-vous à revoir : la météo a changé</b>
      {al.map((a) => (
        <div key={a.id} className="al-row">
          <span><Link className="link" to={`/dossiers/${a.dossier_id}`}>{a.details?.numero ?? 'Dossier'}</Link> · {a.verdict === 'pluie' ? '🌧 pluie probable : proposer un parking couvert' : '☀️ temps redevenu favorable : proposer de revenir à l’adresse du client'} <span className="muted small">({dateTimeFR(a.checked_at)})</span></span>
          <button className="btn small-btn" onClick={() => void acquitter(a.id)}>C’est traité</button>
        </div>))}
    </section>)
}
