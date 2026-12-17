import type { Dossier } from '../dossiers/types'

export interface Chip { label: string; tone: 'grey' | 'orange' | 'green' | 'blue' }

/** Calibrage à prévoir : pare-brise seulement (une vitre latérale ou une lunette n'en demande jamais), si demandé ou caméra ADAS. */
export const needsCalibrage = (d: Pick<Dossier, 'calibrage_requis' | 'equipements'> & { vitrage?: string | null }) =>
  (d.vitrage ?? 'pare_brise') === 'pare_brise' && (d.calibrage_requis || d.equipements?.camera_adas === 'oui')

/** Puce d'état du parcours : technicien → terminé → calibreur. */
export function flowChip(d: Dossier, admin: boolean): Chip | null {
  if (d.calibration_status === 'calibre') return { label: 'Calibré ✓', tone: 'green' }
  if (d.calibration_status === 'non_calibre') return { label: admin ? 'Non calibré' : 'Terminé ✓', tone: admin ? 'orange' : 'green' }
  if (d.sent_to_calibreur_at) return admin ? { label: 'Envoyé au calibreur', tone: 'blue' } : { label: 'Terminé ✓', tone: 'green' }
  if (d.tech_done_at) return { label: needsCalibrage(d) && admin ? 'Terminé · à envoyer au calibreur' : 'Terminé ✓', tone: needsCalibrage(d) && admin ? 'orange' : 'green' }
  if (!admin) return d.sent_to_tech_at && !d.tech_seen_at ? { label: 'Nouveau', tone: 'orange' } : null
  if (!d.sent_to_tech_at) return { label: 'Non envoyé', tone: 'grey' }
  return d.tech_seen_at ? { label: 'Technicien : en cours', tone: 'blue' } : { label: 'Envoyé · pas ouvert', tone: 'orange' }
}
