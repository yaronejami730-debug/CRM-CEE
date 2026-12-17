import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabase'
import { dateFR } from '../dossiers/types'

interface Ligne { id: string; dossier_id: string; partner_id: string; numero: string | null; date_intervention: string | null; client_nom: string | null; commune: string | null; prix: number; km: number | null; essence: number | null; statut: 'a_facturer' | 'facture_recue' | 'rapprochee'; note: string | null }
interface Recap { partner_id: string; interventions: number; total: number; km: number; litres: number; essence: number }
const STATUT: Record<Ligne['statut'], string> = { a_facturer: 'À facturer', facture_recue: 'Facture reçue', rapprochee: 'Rapprochée' }
const eur = (n: number) => `${n.toFixed(2).replace('.', ',')} €`

// Facturation du partenaire : une ligne par intervention terminée (prix figé) ; récapitulatif mensuel pour rapprocher sa facture.
export default function Facturation({ noms }: { noms: Record<string, string> }) {
  const [mois, setMois] = useState(() => new Date().toISOString().slice(0, 7))
  const [lignes, setLignes] = useState<Ligne[]>([]); const [recap, setRecap] = useState<Recap[]>([])
  const [err, setErr] = useState(''); const [loading, setLoading] = useState(true)
  const [who, setWho] = useState('')

  const load = useCallback(async () => {
    setLoading(true); setErr('')
    const debut = `${mois}-01`, fin = new Date(Date.UTC(Number(mois.slice(0, 4)), Number(mois.slice(5, 7)), 1)).toISOString().slice(0, 10)
    const [l, r] = await Promise.all([
      supabase.from('partner_billing').select('id,dossier_id,partner_id,numero,date_intervention,client_nom,commune,prix,km,essence,statut,note').gte('date_intervention', debut).lt('date_intervention', fin).order('date_intervention'),
      supabase.rpc('partner_recap', { p_mois: debut })])
    if (l.error || r.error) setErr('Chargement impossible : ' + (l.error ?? r.error)!.message.replace(/^.*?: /, ''))
    else { setLignes((l.data ?? []) as Ligne[]); setRecap(((r.data ?? []) as Recap[]).map((x) => ({ ...x, total: Number(x.total), km: Number(x.km), litres: Number(x.litres), essence: Number(x.essence) }))) }
    setLoading(false)
  }, [mois])
  useEffect(() => { void load() }, [load])

  async function maj(id: string, patch: Partial<Pick<Ligne, 'statut' | 'note'>>) {
    const { error } = await supabase.from('partner_billing').update(patch).eq('id', id)
    if (error) setErr(error.message.replace(/^.*?: /, '')); else await load()
  }
  const shown = useMemo(() => lignes.filter((l) => !who || l.partner_id === who), [lignes, who])
  const total = recap.reduce((s, r) => s + r.total, 0)

  return (
    <section aria-label="Facturation des partenaires">
      <div className="toolbar-row" style={{ alignItems: 'center' }}>
        <label style={{ margin: 0 }}>Mois<input type="month" value={mois} onChange={(e) => e.target.value && setMois(e.target.value)} /></label>
        <label style={{ margin: 0 }}>Partenaire<select value={who} onChange={(e) => setWho(e.target.value)}><option value="">Tous</option>{Object.entries(noms).map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></label>
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      <h3>Récapitulatif du mois</h3>
      {loading ? <p className="muted">Chargement…</p> : recap.length === 0 ? <p className="muted">Aucune intervention terminée ce mois-ci.</p> : (
        <table className="mini"><thead><tr><th>Partenaire</th><th>Interventions</th><th>Total dû</th><th>Km estimés</th><th>Carburant estimé</th></tr></thead>
          <tbody>{recap.map((r) => <tr key={r.partner_id}><td>{noms[r.partner_id] ?? '—'}</td><td>{r.interventions}</td><td><b>{eur(r.total)}</b></td><td>{r.km.toFixed(0)} km</td><td>{eur(r.essence)} ({r.litres.toFixed(1).replace('.', ',')} L)</td></tr>)}
            <tr className="total"><td>Total</td><td>{recap.reduce((s, r) => s + r.interventions, 0)}</td><td><b>{eur(total)}</b></td><td colSpan={2} /></tr></tbody></table>)}
      <p className="hint">À rapprocher de la facture que le partenaire nous envoie. Km et carburant : estimations.</p>
      <h3>À facturer par le partenaire</h3>
      {shown.length === 0 ? <p className="muted">Aucune ligne.</p> : (
        <table className="mini"><thead><tr><th>Date</th><th>Partenaire</th><th>Client</th><th>Commune</th><th>Dossier</th><th>Prix figé</th><th>Statut</th></tr></thead>
          <tbody>{shown.map((l) => <tr key={l.id}><td>{dateFR(l.date_intervention)}</td><td>{noms[l.partner_id] ?? '—'}</td><td>{l.client_nom ?? '—'}</td><td>{l.commune ?? '—'}</td>
            <td><Link className="link" to={`/dossiers/${l.dossier_id}`}>{l.numero ?? 'Ouvrir'}</Link></td><td><b>{eur(Number(l.prix))}</b></td>
            <td><select value={l.statut} aria-label="Statut" onChange={(e) => void maj(l.id, { statut: e.target.value as Ligne['statut'] })}>{(Object.keys(STATUT) as Ligne['statut'][]).map((s) => <option key={s} value={s}>{STATUT[s]}</option>)}</select></td></tr>)}</tbody></table>)}
    </section>)
}
