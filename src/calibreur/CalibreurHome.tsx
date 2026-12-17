import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { describeLoadError } from '../offline/cache'
import { dateFR } from '../dossiers/types'
import Plate from '../ui/Plate'
import { qCalDossiers, type CalDossier } from './data'

export default function CalibreurHome() {
  const [rows, setRows] = useState<CalDossier[] | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => { qCalDossiers().then(setRows).catch((e) => setErr(describeLoadError(e, 'Chargement des calibrages'))) }, [])
  const todo = rows?.filter((r) => !r.calibration_status).length ?? 0
  return (
    <div className="page">
      <header className="page-head"><div className="page-head-main"><h1>Calibrages</h1><p className="sub">{todo === 0 ? 'Rien à calibrer pour le moment' : `${todo} véhicule${todo > 1 ? 's' : ''} à calibrer`}</p></div></header>
      <main>
        {err && <p className="error" role="alert">{err}</p>}
        {!rows && !err && <p className="muted">Chargement…</p>}
        {rows?.length === 0 && <div className="empty"><b>Aucun véhicule pour le moment</b>Les véhicules à calibrer apparaissent ici dès que l’administrateur te les envoie.</div>}
        <div className="dcards" style={{ display: 'grid' }}>
          {rows?.map((d) => (
            <Link key={d.id} to={`/dossiers/${d.id}`} className="dcard">
              <div className="top"><Plate value={d.plaque} size="md" /><span className={`chip ${d.calibration_status === 'calibre' ? 'green' : d.calibration_status ? 'amber' : 'blue'}`}>{d.calibration_status === 'calibre' ? 'Calibré' : d.calibration_status ? 'Non calibré' : 'À calibrer'}</span></div>
              <div className="veh">{[d.marque, d.modele, d.annee].filter(Boolean).join(' ') || 'Véhicule'}</div>
              <div className="meta"><span>Envoyé le {dateFR(d.sent_to_calibreur_at)}</span></div>
            </Link>
          ))}
        </div>
      </main>
    </div>
  )
}
