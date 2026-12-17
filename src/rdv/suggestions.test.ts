import { describe, expect, it } from 'vitest'
import { PLANNING_DEFAUT } from './planning'
import { joursCandidats, suggerer, suggererJour, type Pt, type RdvPris, type Travel } from './suggestions'

// Trajet de test : 1 km = 1 minute (distance simple), indépendant de l'heure
const travel: Travel = async (a: Pt, b: Pt) => Math.hypot((a.lat - b.lat) * 111, (a.lon - b.lon) * 73)
const P = PLANNING_DEFAUT
const depot = { lat: 48.84, lon: 2.30 }
const crimee: RdvPris = { id: 'a', label: '38 rue de Crimée', lat: 48.8864, lon: 2.3833, debut: 9 * 60, fin: 10.5 * 60 }
const fetes: RdvPris = { id: 'b', label: 'Place des Fêtes', lat: 48.8769, lon: 2.3930, debut: 14 * 60, fin: 15.5 * 60 }
const base = { date: '2026-11-03', depot, planning: P, maxParJour: 3, travel, minStart: P.debutJour, maxStart: P.finJour }

describe('suggestions de rendez-vous', () => {
  it('un client voisin s’insère entre deux rendez-vous proches, avec peu de détour', async () => {
    const client = { lat: 48.8800, lon: 2.3900 }   // entre Crimée et Place des Fêtes
    const s = await suggererJour({ ...base, client, rdvs: [crimee, fetes] })
    const milieu = s.find((x) => x.position === 1)!
    expect(milieu.avant?.label).toBe('38 rue de Crimée'); expect(milieu.apres?.label).toBe('Place des Fêtes')
    expect(milieu.detourMin).toBeLessThan(10); expect(milieu.qualite).toBe('optimal')
    expect(milieu.debut).toBeGreaterThanOrEqual(10.5 * 60 + P.margeMin); expect(milieu.debut).toBeLessThanOrEqual(milieu.debutMax)
    expect(milieu.debut % 15).toBe(0)
  })
  it('une journée pleine reste proposée, marquée « complet », et passe après les autres', async () => {
    const s = await suggererJour({ ...base, client: { lat: 48.88, lon: 2.39 }, rdvs: [crimee, fetes], maxParJour: 2 })
    expect(s.length).toBeGreaterThan(0); expect(s.every((x) => x.complet)).toBe(true)
    expect((await suggererJour({ ...base, client: { lat: 48.88, lon: 2.39 }, rdvs: [crimee, fetes], maxParJour: 3 })).every((x) => !x.complet)).toBe(true)
  })
  it('un client très loin d’un jour vide est « isolé » et en détour important', async () => {
    const s = await suggererJour({ ...base, client: { lat: 49.115, lon: 1.867 }, rdvs: [] })   // ~ Genainville
    expect(s).toHaveLength(1); expect(s[0]!.isole).toBe(true); expect(s[0]!.qualite).toBe('lointain'); expect(s[0]!.depuisDepotMin).toBeGreaterThan(40)
  })
  it('refuse un créneau qui ferait arriver trop tard au rendez-vous suivant', async () => {
    const serre: RdvPris = { ...fetes, debut: 10.5 * 60 + 20, fin: 12 * 60 }   // 20 min après la fin du premier : pas la place
    const s = await suggererJour({ ...base, client: { lat: 48.88, lon: 2.39 }, rdvs: [crimee, serre] })
    expect(s.find((x) => x.position === 1)).toBeUndefined()
  })
  it('classe le plus petit détour en premier, sur 48 h, jours ouvrés seulement', async () => {
    const now = new Date(2026, 10, 2, 10, 0)   // lundi 2 novembre 2026, 10 h
    const j = joursCandidats(now, P)
    expect(j.map((x) => x.date)).toEqual(['2026-11-02', '2026-11-03', '2026-11-04'])
    expect(j[0]!.minStart).toBe(12 * 60)   // maintenant + 2 h
    const res = await suggerer({ now, client: { lat: 48.88, lon: 2.39 }, depot, rdvsParJour: { '2026-11-03': [crimee, fetes] }, planning: P, maxParJour: 3, travel })
    expect(res.length).toBeGreaterThan(0)
    for (let i = 1; i < res.length; i++) expect(res[i]!.detourMin).toBeGreaterThanOrEqual(res[i - 1]!.detourMin)
    expect(res[0]!.date).toBe('2026-11-03')   // le jour où il y a déjà des rendez-vous à côté
    for (const r of res) expect(new Date(`${r.date}T00:00`).getTime() + r.debut * 60000).toBeLessThanOrEqual(now.getTime() + 48 * 3600_000)
  })
  it('pas de dimanche', () => { expect(joursCandidats(new Date(2026, 10, 7, 20, 0), P).map((x) => x.date)).not.toContain('2026-11-08') })
})

describe('mode urgent : caler aujourd’hui', () => {
  it('délai de 30 min et horizon jusqu’à la fin de la journée, jamais plus de 48 h', async () => {
    const { planningUrgent, PLANNING_DEFAUT } = await import('./planning')
    const u = planningUrgent(PLANNING_DEFAUT, new Date(2026, 10, 2, 10, 30))   // 10 h 30, journée jusqu’à 20 h
    expect(u.delaiMinH).toBe(0.5); expect(u.horizonH).toBeCloseTo(9.5, 5); expect(u.horizonH).toBeLessThan(PLANNING_DEFAUT.horizonH)
    expect(planningUrgent(PLANNING_DEFAUT, new Date(2026, 10, 2, 21, 0)).horizonH).toBe(0.6)   // trop tard : horizon minimal, la liste sera vide
  })
})

describe('secteur du jour : un technicien reste dans son secteur, mesuré par la route', () => {
  const pt = (lat: number, lon: number, dep: string, id = dep): never => ({ id, label: id, lat, lon, debut: 540, fin: 645, dep }) as never
  const PARIS19 = { lat: 48.8838, lon: 2.3828 }, PARIS15 = pt(48.8422, 2.2933, '75', 'p15'), CERGY = pt(49.0364, 2.0765, '95', 'cergy')
  const MANTES = { lat: 48.9906, lon: 1.7165 }
  // route simulée : 2 minutes par km à vol d'oiseau (le vrai temps vient de Mapbox ; ici on teste la logique)
  const route = async (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => { const { distKm } = await import('./suggestions'); return distKm(a, b) * 2 }
  it('limite de route : 35 min dans Paris, 40 en couronne, 50 en grande couronne', async () => {
    const { limiteSecteurMin } = await import('./suggestions')
    expect(limiteSecteurMin({ lat: 48.8422, lon: 2.2933 })).toBe(35); expect(limiteSecteurMin({ lat: 48.9, lon: 2.55 })).toBe(40); expect(limiteSecteurMin({ lat: 48.54, lon: 2.66 })).toBe(50)
  })
  it('Paris 19e : il a déjà Paris 15e (≈ 16 min de route) → son secteur ; Mantes (≈ 100 min) → hors secteur, non proposé', async () => {
    const { secteurDuJour } = await import('./suggestions')
    const a = await secteurDuJour({ client: PARIS19, clientDep: '75', sesRdvs: [PARIS15], collegues: [], travel: route })
    expect(a).toMatchObject({ etat: 'meme', penalite: -10 }); expect(a.minProche).toBeLessThan(20)
    expect(await secteurDuJour({ client: MANTES, clientDep: '78', sesRdvs: [PARIS15], collegues: [], travel: route })).toMatchObject({ etat: 'autre', penalite: 150 })
  })
  it('le rendez-vous le plus proche compte ; trajet inconnu : on ne bloque pas', async () => {
    const { secteurDuJour } = await import('./suggestions')
    expect((await secteurDuJour({ client: PARIS19, clientDep: '75', sesRdvs: [CERGY, PARIS15], collegues: [], travel: route })).etat).toBe('meme')
    expect((await secteurDuJour({ client: PARIS19, clientDep: '75', sesRdvs: [PARIS15], collegues: [], travel: async () => { throw new Error('réseau') } })).etat).toBe('libre')
  })
  it('journée vide : trop loin par la route de son point de départ → hors secteur ; sinon libre', async () => {
    const { secteurDuJour } = await import('./suggestions')
    const depotParis = { lat: 48.8422, lon: 2.2933 }
    expect((await secteurDuJour({ depot: depotParis, client: PARIS19, clientDep: '75', sesRdvs: [], collegues: [], travel: route })).etat).toBe('libre')
    expect(await secteurDuJour({ depot: depotParis, client: MANTES, clientDep: '78', sesRdvs: [], collegues: [], travel: route })).toMatchObject({ etat: 'autre' })
  })
  it('pas de 2e technicien dans le département d’un collègue qui a de la place (sauf collègue complet)', async () => {
    const { secteurDuJour } = await import('./suggestions')
    expect(await secteurDuJour({ client: PARIS19, clientDep: '75', sesRdvs: [], collegues: [{ rdvs: [PARIS15], max: 3 }], travel: route })).toMatchObject({ etat: 'doublon', penalite: 60 })
    expect((await secteurDuJour({ client: PARIS19, clientDep: '75', sesRdvs: [], collegues: [{ rdvs: [PARIS15, PARIS15, PARIS15], max: 3 }], travel: route })).etat).toBe('libre')
    expect((await secteurDuJour({ client: PARIS19, clientDep: '75', sesRdvs: [], collegues: [{ rdvs: [CERGY], max: 3 }], travel: route })).etat).toBe('libre')
  })
})

describe('planning par technicien', () => {
  it('ses horaires et jours priment ; sinon planning général ; valeurs invalides ignorées', async () => {
    const { planningPour, PLANNING_DEFAUT } = await import('./planning')
    expect(planningPour(null, PLANNING_DEFAUT)).toBe(PLANNING_DEFAUT); expect(planningPour({ reglages: {} }, PLANNING_DEFAUT)).toBe(PLANNING_DEFAUT)
    const p = planningPour({ reglages: { planning: { debutJour: 9 * 60, finJour: 17 * 60, joursOuvres: [1, 2, 3], dureeMaxMin: 90 } } }, PLANNING_DEFAUT)
    expect(p).toMatchObject({ debutJour: 540, finJour: 1020, joursOuvres: [1, 2, 3], dureeMaxMin: 90 }); expect(p.maxParJour).toBe(PLANNING_DEFAUT.maxParJour)
    expect(planningPour({ reglages: { planning: { finJour: -5, joursOuvres: [9] } } }, PLANNING_DEFAUT).joursOuvres).toEqual(PLANNING_DEFAUT.joursOuvres)
  })
})
