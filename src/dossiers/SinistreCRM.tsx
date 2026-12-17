import { dateSinistre, reponseDeclaration } from '../lib/sinistre'
import type { Dossier } from './types'

// « Le sinistre » dans le CRM (28/11/2026) : exactement les réponses du questionnaire de l'app de saisie
// (date du sinistre, déjà déclaré à l'assurance ?, lieu, éléments endommagés) et les circonstances, modifiables.
// 02/12/2026 : les circonstances se modifient dans l'encadré en haut du dossier (DossierView)
export default function SinistreCRM({ d }: { d: Dossier; onChange?: () => void }) {
  const ligne = (k: string, v: string | null | undefined) => (
    <div className="sin-l"><span className="muted">{k}</span><span className={v ? '' : 'muted'}>{v || 'Pas encore renseigné'}</span></div>)
  return (
    <div className="sin">
      {ligne('Date du sinistre', dateSinistre(d.date_sinistre))}
      {ligne('Déjà déclaré à l’assurance ?', reponseDeclaration(d.date_declaration, d.created_at))}
      {ligne('Lieu du sinistre', d.lieu_sinistre)}
      {ligne('Éléments endommagés', d.elements_endommages?.length ? d.elements_endommages.join(' · ') : null)}
      {ligne('Circonstances', d.contexte_sinistre)}
    </div>
  )
}
