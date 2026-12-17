import { telFr } from '../lib/telFr'
import { telHref } from '../types'
import { EQUIPEMENTS, EQUIP_LABEL, dateFR, vitrageLabel, type Dossier, boitierTexte } from './types'
import { needsCalibrage } from '../dispatch/flow'

// Vue du technicien : il consulte, il ne modifie rien. Assurance, franchise et montants ne lui sont pas montrés.
export default function InfoReadOnly({ d }: { d: Dossier }) {
  const row = (k: string, v: string | number | null | undefined) => <div className="kv"><span>{k}</span>{v || '—'}</div>
  return (
    <>
      <div className="card"><h3>Véhicule</h3>
        {row('Plaque', d.plaque)}{row('VIN', d.vin)}{row('Marque / modèle', [d.marque, d.modele, d.finition].filter(Boolean).join(' '))}{row('Année', d.annee)}
        {row('Vitrage endommagé', vitrageLabel(d.vitrage))}
        {row('Équipements', EQUIPEMENTS.map(([k, l]) => `${l} : ${EQUIP_LABEL[d.equipements?.[k] ?? 'verifier']}`).join(' · '))}
        {boitierTexte(d) && row('Boîtier derrière le rétroviseur', boitierTexte(d))}
        {!!d.elements_endommages?.length && row('Éléments endommagés', d.elements_endommages.join(' · '))}
        {row('Référence du pare-brise', d.ref_pare_brise)}</div>
      <div className="card"><h3>Intervention</h3>
        {row('Date / créneau', d.date_intervention ? `${dateFR(d.date_intervention)} ${d.creneau ?? ''}` : null)}
        {row('Adresse (avis d’impôt)', d.client_adresse)}{row('Adresse d’intervention', d.rdv_adresse ?? null)}{row('Client', d.client_nom)}
        <div className="kv"><span>Téléphone</span>{d.client_telephone ? <a href={telHref(d.client_telephone)}>{telFr(d.client_telephone)}</a> : '—'}</div>
        {row('Calibrage ADAS', needsCalibrage(d) ? 'à prévoir' : 'non requis')}</div>
      <p className="muted small">Ces informations sont en lecture seule. Pour une correction, contacte l’administrateur.</p>
    </>
  )
}
