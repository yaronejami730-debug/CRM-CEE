// Temps de trajet selon l'heure de départ. Le moteur fourni (estimerTrajet) connaît le temps fluide (tf) et le temps à l'heure de pointe (tp) ;
// ici on module la part de « pointe » selon l'heure : pic du matin ~8 h 30, pic du soir ~18 h, creux la nuit. Estimation, pas du trafic en direct.
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }

/** Part d'heure de pointe (0,1 = nuit, 1 = plein pic) à l'heure décimale h (8,5 = 8 h 30). */
export function partPointe(h: number): number {
  const jour = 0.1 + 0.28 * smooth(5.5, 7.5, h) * (1 - smooth(19.5, 22, h))
  const matin = Math.exp(-(((h - 8.4) / 1.1) ** 2)), soir = Math.exp(-(((h - 17.9) / 1.5) ** 2))
  return Math.min(1, Math.max(jour, matin, soir))
}
/** Durée (minutes) d'un trajet qui démarre à l'heure h. */
export const dureeA = (h: number, tf: number, tp: number) => tf + partPointe(h) * (tp - tf)

export interface PointJour { h: number; min: number }
/** Durée pour chaque quart d'heure entre `debut` et `fin` (heures). */
export function courbeJour(tf: number, tp: number, debut = 5, fin = 22): PointJour[] {
  const out: PointJour[] = []
  for (let h = debut; h <= fin + 1e-9; h += 0.25) out.push({ h, min: dureeA(h, tf, tp) })
  return out
}
/** Meilleur et pire départ de la plage ; `gain` = minutes économisées en partant au meilleur moment plutôt qu'au pire. */
export function strategie(c: PointJour[]) {
  const best = c.reduce((a, b) => (b.min < a.min ? b : a)), worst = c.reduce((a, b) => (b.min > a.min ? b : a))
  return { best, worst, gain: worst.min - best.min }
}
/** Heure de départ pour arriver à `arrivee` (heures décimales) : on itère car la durée dépend de l'heure de départ. */
export function departPourArriver(arrivee: number, tf: number, tp: number): number {
  let d = arrivee - dureeA(arrivee, tf, tp) / 60
  for (let i = 0; i < 8; i++) d = arrivee - dureeA(d, tf, tp) / 60
  return d
}
/** 8,5 → « 08:30 » (modulo 24 h). */
export function hhmm(h: number): string {
  const m = Math.round(((h % 24) + 24) % 24 * 60) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}
export const parseHeure = (s: string): number | null => { const m = /^(\d{1,2}):(\d{2})$/.exec(s); return m ? Number(m[1]) + Number(m[2]) / 60 : null }

/** Durée interpolée entre les points d'une courbe du jour (heure décimale h) ; hors plage : valeur du bord. */
export function dureeCourbe(c: PointJour[], h: number): number {
  if (!c.length) return 0
  if (h <= c[0]!.h) return c[0]!.min
  const last = c[c.length - 1]!
  if (h >= last.h) return last.min
  const i = c.findIndex((p) => p.h > h), a = c[i - 1]!, b = c[i]!
  return a.min + ((h - a.h) / (b.h - a.h)) * (b.min - a.min)
}
/** Même calcul que departPourArriver, mais avec n'importe quelle fonction de durée (courbe réelle). */
export function departPourArriverF(arrivee: number, f: (h: number) => number): number {
  let d = arrivee - f(arrivee) / 60
  for (let i = 0; i < 8; i++) d = arrivee - f(d) / 60
  return d
}
