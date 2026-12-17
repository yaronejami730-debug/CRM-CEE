import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import StatsCompletes, { type StatsData } from './StatsCompletes'
import LeadsStats, { type LeadsStatsData } from './LeadsStats'
import TableauMarge from '../marge/TableauMarge'
import Acquisition from './Acquisition'

// chargeur stable (hors composant) : même statistiques que l'onglet Dashboard de l'app de saisie
const chargerStats = async (jours: number): Promise<StatsData | null> => { const { data, error } = await supabase.rpc('stats_completes', { p_jours: jours }); if (error) throw new Error('Statistiques indisponibles.'); return data as StatsData }

// leads par plateforme + dépenses Meta / Google Ads (SQL 121), avec l'argent (administrateur)
const chargerLeads = async (jours: number): Promise<LeadsStatsData | null> => { const { data, error } = await supabase.rpc('leads_pub_stats', { p_jours: jours, p_argent: true }); if (error) throw new Error('Statistiques indisponibles.'); return data as LeadsStatsData }

// Page « Stats » (25/11/2026, SQL 97) : chiffre d'affaires, bénéfice (onglet Marge des dossiers) et délai pour avoir un dossier
// complet (avis d’impôt + taxe foncière). Administrateur seulement.
interface Marges { dossiers: number; ca: number; couts: number; benefice: number; benefice_moyen: number; mois: { mois: string; ca: number; benefice: number; n: number }[] }
interface Delais { complets: number; incomplets: number; heures_moyenne: number | null; heures_mediane: number | null }
const euros = (n: number) => `${Math.round(Number(n)).toLocaleString('fr-FR')} €`
const duree = (h: number | null) => (h == null ? '—' : h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${Math.round(h)} h` : `${(h / 24).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} jours`)
const nomMois = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })

export default function Stats() {
  const [m, setM] = useState<Marges | null>(null), [d, setD] = useState<Delais | null>(null), [err, setErr] = useState('')
  useEffect(() => {
    void supabase.rpc('stats_marges').then(({ data, error }) => { if (error) setErr('Statistiques indisponibles.'); else setM((data as Marges[])[0] ?? null) })
    void supabase.rpc('stats_delais').then(({ data }) => setD(((data ?? []) as Delais[])[0] ?? null))
  }, [])
  const max = Math.max(1, ...(m?.mois ?? []).map((x) => Number(x.ca)))
  return (
    <div className="page">
      <div className="page-head"><div className="page-head-main"><h1 className="page-title">Stats</h1><p className="muted">Rentabilité (montants HT, onglet « Marge » des dossiers), délais, leads et suivi.</p></div></div>
      {err && <p className="error">{err}</p>}
      <div className="stats-tuiles">
        <div className="stat"><span>Délai moyen pour un dossier complet</span><b>{d ? duree(d.heures_moyenne) : '…'}</b><small>{d ? `médiane ${duree(d.heures_mediane)} · avis d’impôt + attestation` : ''}</small></div>
        <div className="stat"><span>Dossiers complets</span><b>{d ? d.complets : '…'}</b><small>{d ? `${d.incomplets} encore incomplet${d.incomplets > 1 ? 's' : ''} (12 derniers mois)` : ''}</small></div>
      </div>
      <Acquisition />
      <TableauMarge />
      <LeadsStats charger={chargerLeads} />
      <StatsCompletes charger={chargerStats} />
    </div>
  )
}
