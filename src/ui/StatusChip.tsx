import { STATUT_VERS_TECHNICIEN, type StatutDossier, type StatutTechnicien } from '../dossiers/types'

const TONE: Record<StatutDossier, string> = {
  Nouveau: 'grey', 'Infos client reçues': 'blue', 'Garantie vérifiée': 'blue', 'Accord assureur': 'blue', 'Planifié': 'blue', 'En cours': 'amber',
  'Avant pose': 'amber', 'Pendant pose': 'amber', 'Après pose': 'amber', 'Annulé': 'grey',
  'Posé': 'teal', 'Facturé': 'blue', 'Payé': 'green', Clos: 'grey',
}
const TONE_TECH: Record<StatutTechnicien, string> = { Ouvert: 'grey', 'Avant pose': 'amber', 'Pendant pose': 'amber', 'Après pose': 'amber', 'Posé': 'teal', Clos: 'grey' }

// `simple` = vue du technicien : Ouvert → Avant pose → Pendant pose → Après pose → Posé → Clos (jamais garantie, accord assureur, facturé, payé)
export default function StatusChip({ statut, simple }: { statut: StatutDossier; simple?: boolean }) {
  if (simple) { const t = STATUT_VERS_TECHNICIEN[statut]; return <span className={`chip ${TONE_TECH[t]}`}>{t}</span> }
  return <span className={`chip ${TONE[statut]}`}>{statut}</span>
}
