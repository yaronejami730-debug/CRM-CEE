import { TarifTechnicien } from '../vendor'
import { trajetReel, traficDisponible } from '../tarifs/mapboxTrafic'
import { dureeA, hhmm } from '../tarifs/trajetHoraire'
import type { Travel } from './suggestions'

/** Trajet en minutes : trafic réel Mapbox (jour et heure de départ) quand le jeton est là et répond, sinon estimation du moteur (pointes simulées). */
export const travelAuto: Travel = async (a, b, date, departMin) => {
  const d = Math.round(departMin / 15) * 15
  if (traficDisponible) {
    try { return (await trajetReel(a, b, `${date}T${hhmm(d / 60)}`)).minutes } catch { /* repli sur l'estimation */ }
  }
  const t = TarifTechnicien.estimerTrajet(a.lat, a.lon, b.lat, b.lon, { creneau: 'pointe' })
  return dureeA(d / 60, t.minFluide, t.minTrafic)
}
