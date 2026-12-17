import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { dateTimeFR, type Dossier } from '../dossiers/types'
import MeteoRdv, { VERDICT_LABEL, VERDICT_TONE } from './MeteoRdv'
import PrixPartenaire, { usePartenaireDuDossier } from './PrixPartenaire'
import SmsLieu from './SmsLieu'
import SuggestionsRdv, { type Candidat } from './SuggestionsRdv'
import { qProfiles } from '../offline/queries'
import { PLANNING_DEFAUT, lirePlanning, type Planning } from './planning'
import { reglages } from './data'
import { isoDate, type RdvPris } from './suggestions'
import { hhmm } from '../tarifs/trajetHoraire'
import { detailPrix, horsZone, type Partenaire } from '../tarifs/grille'
import { chargerCommunes, trouverCommune } from '../tarifs/communes'
import { geocoder } from './AdresseInput'
import type { Verdict } from '../../supabase/functions/_shared/meteo'

interface Check { id: number; checked_at: string; kind: string; proba_max: number | null; pluie_mm: number | null; verdict: Verdict; alerte: boolean }
const KIND: Record<string, string> = { manuel: 'à l’ouverture', quotidien: 'quotidien 7 h', j3: 'J-3', j1: 'J-1', j0: 'jour J' }

// Rendez-vous du dossier : météo + parking couvert, prix du partenaire, SMS du lieu, historique. Interne uniquement.
export default function RdvPanel({ dossier, onChange }: { dossier: Dossier; onChange: () => void }) {
  const { partenaire } = usePartenaireDuDossier(dossier)
  const [checks, setChecks] = useState<Check[]>([])
  useEffect(() => {
    supabase.from('meteo_checks').select('id,checked_at,kind,proba_max,pluie_mm,verdict,alerte').eq('dossier_id', dossier.id).order('checked_at', { ascending: false }).limit(10)
      .then(({ data }) => setChecks((data ?? []) as Check[]))
  }, [dossier.id, dossier.meteo_checked_at])

  return (
    <div className="card dform rdv-panel" aria-label="Rendez-vous">
      <h3 style={{ marginTop: 0 }}>Rendez-vous · météo et lieu</h3>
      <MeteoRdv dossier={dossier} hauteurM={partenaire ? Number(partenaire.hauteur_m) : null} onChange={onChange} />
      {partenaire && <PrixPartenaire dossier={dossier} partenaire={partenaire} onChange={onChange} />}
      <SmsLieu dossier={dossier} onChange={onChange} />
      {checks.length > 0 && (
        <details className="rdv-histo">
          <summary>Historique des vérifications météo ({checks.length})</summary>
          <table className="mini"><thead><tr><th>Date</th><th>Contrôle</th><th>Pluie max</th><th>mm</th><th>Verdict</th></tr></thead>
            <tbody>{checks.map((c) => <tr key={c.id}><td>{dateTimeFR(c.checked_at)}</td><td>{KIND[c.kind] ?? c.kind}</td><td>{c.proba_max ?? '—'} %</td><td>{c.pluie_mm ?? '—'}</td>
              <td><span className={`chip ${VERDICT_TONE[c.verdict]}`}>{VERDICT_LABEL[c.verdict]}</span>{c.alerte && ' 🔔'}</td></tr>)}</tbody></table>
        </details>)}
    </div>)
}
