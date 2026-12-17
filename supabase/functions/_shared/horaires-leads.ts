// Horaires des relances « lead pas appelé » (02/12/2026, demande du propriétaire). Logique pure, testée par vitest.
//  - JOURNÉE (8 h – 20 h) : relances normales (5, 15, 30 min, puis toutes les 30 min).
//  - SOIRÉE (20 h – 22 h) : petit moteur. Si le bureau a l'HABITUDE de rappeler le soir (leads du soir ouverts le soir même,
//    sur les 30 derniers jours), relances normales ; sinon, une seule notification « nouveau lead ce soir, à rappeler demain ».
//  - NUIT (22 h – 8 h) : AUCUNE notification (personne ne rappelle la nuit).
//  - 8 h : UN résumé détaillé « ☀️ 4 leads de la nuit à rappeler en priorité » avec l'heure de chaque demande ; ensuite l'attente
//    d'un lead de la nuit compte à partir de 8 h. Dans la saisie, ces lignes restent en surbrillance tant que personne n'a appelé.
export type Fenetre = 'jour' | 'soiree' | 'nuit'
export const DEBUT_JOUR = 8, DEBUT_SOIREE = 20, DEBUT_NUIT = 22

const parisHM = (d: Date) => {
  const p = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d)
  const n = (t: string) => Number(p.find((x) => x.type === t)?.value ?? 0) % 24
  return { h: n('hour'), m: Number(p.find((x) => x.type === 'minute')?.value ?? 0) }
}
export function fenetre(d: Date): Fenetre {
  const { h } = parisHM(d)
  return h >= DEBUT_JOUR && h < DEBUT_SOIREE ? 'jour' : h >= DEBUT_SOIREE && h < DEBUT_NUIT ? 'soiree' : 'nuit'
}
/** Arrivé en dehors des heures où l'on appelle (nuit) ? */
export const horsHeures = (d: Date) => fenetre(d) === 'nuit'

/** Le prochain 8 h (heure de Paris) à partir d'une date de nuit */
export function prochain8h(d: Date): Date {
  const { h, m } = parisHM(d)
  const minutesJusqua8 = ((DEBUT_JOUR * 60 - (h * 60 + m)) + 24 * 60) % (24 * 60)
  const t = new Date(d.getTime() + minutesJusqua8 * 60_000)
  t.setUTCSeconds(0, 0)
  return t
}
/** À partir de quand l'attente du client compte : son arrivée, ou 8 h s'il est arrivé la nuit */
export const debutAttente = (cree: Date) => (horsHeures(cree) ? prochain8h(cree) : cree)

/** Habitude du bureau de rappeler le soir : part des leads arrivés entre 20 h et 22 h (30 derniers jours) ouverts avant 22 h 30 le soir même.
 *  Moins de 3 leads du soir dans l'historique : on considère que oui (mieux vaut prévenir). */
export function rappelleLeSoir(leads: { created_at: string; ouvert_at: string | null }[]): { oui: boolean; taux: number | null; n: number } {
  const soir = leads.filter((l) => fenetre(new Date(l.created_at)) === 'soiree')
  if (soir.length < 3) return { oui: true, taux: null, n: soir.length }
  const ouverts = soir.filter((l) => {
    if (!l.ouvert_at) return false
    const c = new Date(l.created_at), o = new Date(l.ouvert_at)
    return o.getTime() - c.getTime() <= 3 * 3600_000 && (fenetre(o) === 'soiree' || parisHM(o).h === DEBUT_NUIT && parisHM(o).m <= 30)
  }).length
  const taux = ouverts / soir.length
  return { oui: taux >= 0.4, taux, n: soir.length }
}

/** Arrivé avant le dernier 8 h (hier soir ou cette nuit) ? */
export const avantCeMatin = (cree: Date, now: Date) => cree.getTime() < prochain8h(now).getTime() - 24 * 3600_000 && fenetre(now) === 'jour'

export const heureFr = (d: Date) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(d).replace(':', ' h ')
