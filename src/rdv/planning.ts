import { supabase } from '../supabase'

// Réglages du planning des techniciens (app_settings « planning ») : tout est programmable dans Réglages › Tarifs partenaires.
export interface Planning {
  /** durée d'une intervention : de `dureeMin` à `dureeMaxMin` minutes selon le cas ; le planning réserve toujours la durée maximale (jamais de retard sur le rendez-vous suivant) */ dureeMin: number; dureeMaxMin: number
  /** début / fin de la journée de travail, en minutes depuis minuit */ debutJour: number; finJour: number
  /** marge entre deux rendez-vous (minutes) */ margeMin: number
  /** au-delà de ce détour (minutes ajoutées à la tournée), la suggestion est signalée « lointaine » */ detourMaxMin: number
  /** au-dessous : « optimale » */ detourBonMin: number
  /** jours travaillés (0 = dimanche … 6 = samedi) */ joursOuvres: number[]
  /** délai minimum avant un rendez-vous (heures) et horizon de suggestion (heures) */ delaiMinH: number; horizonH: number
  /** rendez-vous maximum par jour pour un technicien sans fiche partenaire */ maxParJour: number
}
export const PLANNING_DEFAUT: Planning = { dureeMin: 60, dureeMaxMin: 105, debutJour: 8 * 60, finJour: 20 * 60, margeMin: 15, detourMaxMin: 40, detourBonMin: 15, joursOuvres: [1, 2, 3, 4, 5, 6], delaiMinH: 2, horizonH: 48, maxParJour: 3 }

export function planningDe(v: unknown): Planning {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const n = (x: unknown, d: number, min: number, max: number) => (typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max ? x : d)
  const D = PLANNING_DEFAUT
  const debut = n(o.debutJour, D.debutJour, 0, 23 * 60), fin = n(o.finJour, D.finJour, 60, 24 * 60)
  const jours = Array.isArray(o.joursOuvres) ? (o.joursOuvres as unknown[]).filter((j): j is number => Number.isInteger(j) && (j as number) >= 0 && (j as number) <= 6) : D.joursOuvres
  return {
    dureeMin: n(o.dureeMin, D.dureeMin, 15, 480), dureeMaxMin: Math.max(n(o.dureeMin, D.dureeMin, 15, 480), n(o.dureeMaxMin, D.dureeMaxMin, 15, 480)), debutJour: debut, finJour: fin > debut ? fin : D.finJour, margeMin: n(o.margeMin, D.margeMin, 0, 120),
    detourMaxMin: n(o.detourMaxMin, D.detourMaxMin, 5, 240), detourBonMin: n(o.detourBonMin, D.detourBonMin, 0, 120), joursOuvres: jours.length ? jours : D.joursOuvres,
    delaiMinH: n(o.delaiMinH, D.delaiMinH, 0, 72), horizonH: n(o.horizonH, D.horizonH, 12, 240), maxParJour: Math.round(n(o.maxParJour, D.maxParJour, 1, 10)),
  }
}
/** Planning effectif d'un technicien : ses horaires, jours et durées quand il en a, sinon le planning général. */
export const planningPour = (p: { reglages?: { planning?: Record<string, unknown> } | null } | null | undefined, g: Planning): Planning => (p?.reglages?.planning && Object.keys(p.reglages.planning).length ? planningDe({ ...g, ...p.reglages.planning }) : g)
export async function lirePlanning(): Promise<Planning> {
  const { data } = await supabase.from('app_settings').select('key,value').eq('key', 'planning')
  return planningDe((data as { value: unknown }[] | null)?.[0]?.value)
}

/** Urgence : créneau dans 30 minutes au plus tôt et seulement aujourd'hui (jusqu'à la fin de la journée de travail) ; l'horizon normal (48 h) est ignoré. */
export function planningUrgent(p: Planning, now: Date = new Date()): Planning {
  const h = now.getHours() + now.getMinutes() / 60
  return { ...p, delaiMinH: 0.5, horizonH: Math.max(0.6, p.finJour / 60 - h) }
}
