import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

// Sous vitest le moteur fourni verrait un faux `module` et ne se poserait pas sur `globalThis` : on le charge nativement avant src/vendor
await vi.hoisted(async () => {
  const { createRequire } = await import('node:module')
  const req = createRequire(import.meta.url)
  req('../vendor/tarif-technicien.js'); req('../vendor/meteo-parkings.js')   // Node les charge en module : ils se posent sur globalThis
})
import { TarifTechnicien } from '../vendor'
import { trouverCommune, type Commune } from './communes'
import { TARIFS_DEFAUT, calculerGrille, prixSelonCourbe, detailPrix, grillePerimee, paramsGrille, rangDepartement, tarifsDe, type Grille, type Partenaire } from './grille'

const communes = JSON.parse(readFileSync(`${process.cwd()}/public/data/communes-idf.json`, 'utf8')) as Commune[]
const part = (o: Partial<Partenaire> = {}): Partenaire => ({ contact_id: 'c1', raison_sociale: 'Vitrage 77', siret: null, adresse_depart: 'Meaux', depart_lat: 48.96, depart_lon: 2.88, prix_min: 70, prix_max: 85,
  interventions_min: 1, interventions_max: 3, conso: 9, hauteur_m: 2, grille: null, grille_params: null, grille_calculee_at: null, ...o })

describe('réglages du tarif', () => {
  it('valeurs par défaut et bornes', () => {
    expect(tarifsDe(undefined)).toEqual(TARIFS_DEFAUT)
    expect(tarifsDe({ gazole: 1.9, creneau: 'pointe', base: 'km', simulations: 800, pas: 5, courbe: 'max', carburant: 'e10' })).toEqual({ gazole: 1.9, creneau: 'pointe', base: 'km', simulations: 800, pas: 5, courbe: 'max', carburant: 'e10' })
    expect(tarifsDe({ carburant: 'kérosène' }).carburant).toBe('gazole')
    expect(tarifsDe({ courbe: 'nimporte quoi' }).courbe).toBe('favorable')
    expect(tarifsDe({ gazole: 99, creneau: 'nuit', base: 'x', simulations: 10, pas: 3 })).toEqual(TARIFS_DEFAUT)
  })
})

describe('grille périmée', () => {
  const g = {} as Grille
  it('à jour quand les paramètres sont identiques ; périmée dès que le départ, un prix ou un réglage change', () => {
    const p = part(); const ok = part({ grille: g, grille_params: paramsGrille(p, TARIFS_DEFAUT) })
    expect(grillePerimee(ok, TARIFS_DEFAUT)).toBe(false)
    expect(grillePerimee({ ...ok, depart_lat: 48.97 }, TARIFS_DEFAUT)).toBe(true)
    expect(grillePerimee({ ...ok, prix_min: 72 }, TARIFS_DEFAUT)).toBe(true)
    expect(grillePerimee({ ...ok, prix_max: 90 }, TARIFS_DEFAUT)).toBe(true)
    expect(grillePerimee(ok, { ...TARIFS_DEFAUT, gazole: 1.9 })).toBe(true)
    expect(grillePerimee(ok, { ...TARIFS_DEFAUT, creneau: 'pointe' })).toBe(true)
    expect(grillePerimee(ok, { ...TARIFS_DEFAUT, base: 'km' })).toBe(true)
    expect(grillePerimee(ok, { ...TARIFS_DEFAUT, simulations: 1000 })).toBe(true)
    expect(grillePerimee(part(), TARIFS_DEFAUT)).toBe(true)   // pas encore de grille
  })
  it('les montants saisis en texte par la base (numeric) ne la périment pas', () => {
    const p = part({ grille: g, grille_params: paramsGrille(part(), TARIFS_DEFAUT) })
    expect(grillePerimee({ ...p, prix_min: '70.00' as unknown as number, conso: '9.0' as unknown as number }, TARIFS_DEFAUT)).toBe(false)
  })
})

describe('commune d’une adresse', () => {
  it('code INSEE exact', () => expect(trouverCommune(communes, { insee: '77284' })?.nom).toMatch(/Meaux/))
  it('Paris : l’arrondissement d’après le code postal (la BAN renvoie 75056)', () => {
    expect(trouverCommune(communes, { insee: '75056', codePostal: '75015' })?.code_insee).toBe('75115')
    expect(trouverCommune(communes, { insee: '75056', codePostal: '75001' })?.code_insee).toBe('75101')
  })
  it('à défaut : la commune la plus proche', () => expect(trouverCommune(communes, { lat: 48.9604, lon: 2.8787 })?.nom).toMatch(/Meaux/))
  it('rien d’exploitable : null', () => expect(trouverCommune(communes, {})).toBeNull())
})

describe('moteur de tarif (fourni) et prix du rendez-vous', () => {
  const echantillon = ['77284', '75115', '78646', '92050', '95018', '91228'].map((i) => communes.find((c) => c.code_insee === i)).filter((c): c is Commune => !!c)
  it('la grille respecte le min et le max, la base et les arrondis', async () => {
    const reg = { ...TARIFS_DEFAUT, simulations: 40, courbe: 'lineaire' as const }
    const { grille, params } = await calculerGrille(part(), reg, echantillon)
    expect(grille.insee).toEqual(echantillon.map((c) => c.code_insee))
    expect(Math.min(...grille.prix)).toBe(70); expect(Math.max(...grille.prix)).toBe(85)   // la commune la plus proche et la plus lointaine bornent l'échelle
    for (const p of grille.prix) expect(Number.isInteger(p)).toBe(true)
    expect(params).toEqual(paramsGrille(part(), reg))
    // le prix exact suit la formule : min + (max − min) × (B − Bmin) ÷ (Bmax − Bmin), avec B = minutes avec bouchons
    const i = 2, b = grille.minTrafic[i]!
    if (grille.bMax > grille.bMin) expect(grille.exact[i]!).toBeCloseTo(70 + 15 * ((b - grille.bMin) / (grille.bMax - grille.bMin)), 0)
    const d = detailPrix(grille, part(), echantillon[i]!.code_insee, echantillon[i]!.nom, 1, null)!
    expect(d.prixMin).toBe(70); expect(d.prix).toBe(grille.prix[i]); expect(d.coutTotal).toBe(d.prix)
    expect(d.partTrajet).toBeCloseTo(d.prixExact - 70, 1)
    expect(detailPrix(grille, part(), '00000', 'x', 1)).toBeNull()
    expect(rangDepartement(grille, echantillon, echantillon[0]!.code_insee)).toMatchObject({ sur: 1, rang: 1 })
  }, 30000)
  it('la courbe « favorable » paie davantage les trajets longs que la courbe proportionnelle, sans dépasser le maximum', () => {
    const B = Array.from({ length: 101 }, (_, i) => i)   // 0 à 100 minutes
    const lin = prixSelonCourbe(B, 50, 70, 'lineaire').exact, fav = prixSelonCourbe(B, 50, 70, 'favorable').exact, max = prixSelonCourbe(B, 50, 70, 'max').exact
    expect(lin[0]).toBe(50); expect(lin[100]).toBe(70); expect(fav[0]).toBe(50); expect(fav[100]).toBe(70)
    for (const i of [10, 30, 50, 70]) { expect(fav[i]!).toBeGreaterThan(lin[i]!); expect(max[i]!).toBeGreaterThanOrEqual(fav[i]!) }
    expect(fav[80]!).toBeCloseTo(70, 5)   // au 80e percentile le maximum est déjà atteint
    for (let i = 1; i < fav.length; i++) expect(fav[i]!).toBeGreaterThanOrEqual(fav[i - 1]!)   // jamais décroissant
    expect(Math.max(...fav)).toBeLessThanOrEqual(70)
  })
  it('refuse de calculer sans point de départ', async () => {
    await expect(calculerGrille(part({ depart_lat: null }), TARIFS_DEFAUT, echantillon)).rejects.toThrow(/départ/)
  })
  it('trajet direct : plus loin = plus long, litres cohérents avec la consommation', () => {
    const proche = TarifTechnicien.estimerTrajet(48.96, 2.88, 48.97, 2.9, { conso: 9, prixCarburant: 2 })
    const loin = TarifTechnicien.estimerTrajet(48.96, 2.88, 48.85, 2.35, { conso: 9, prixCarburant: 2 })
    expect(loin.km).toBeGreaterThan(proche.km); expect(loin.minTrafic).toBeGreaterThanOrEqual(loin.minFluide)
    expect(loin.litres).toBeGreaterThan(loin.km * 9 / 100 - 1e-9); expect(loin.essence).toBeCloseTo(loin.litres * 2, 5)
  })
})

describe('grille périmée : l’ordre des clés renvoyé par la base ne compte pas', () => {
  it('mêmes paramètres, clés dans un autre ordre (jsonb) : à jour ; un paramètre qui change : périmée', async () => {
    const { grillePerimee, paramsGrille } = await import('./grille')
    const r = { gazole: 1.75, creneau: 'journee', base: 'temps', simulations: 500, pas: 1, courbe: { a: 1, b: 2 } } as never
    const p = { depart_lat: 48.85, depart_lon: 2.35, prix_min: '70.00', prix_max: '85.00', interventions_min: 1, interventions_max: 3, conso: '9.0' } as never
    const calc = paramsGrille(p, r) as Record<string, unknown>
    const reordonne = Object.fromEntries(Object.entries({ ...calc, courbe: { b: 2, a: 1 } }).reverse())
    expect(grillePerimee({ ...(p as object), grille: { v: 1 }, grille_params: reordonne } as never, r)).toBe(false)
    expect(grillePerimee({ ...(p as object), grille: { v: 1 }, grille_params: { ...reordonne, min: 71 } } as never, r)).toBe(true)
    expect(grillePerimee({ ...(p as object), grille: null, grille_params: reordonne } as never, r)).toBe(true)
  })
})

describe('réglages par technicien', () => {
  it('un technicien sans réglage propre suit les réglages généraux ; ses réglages priment sinon', async () => {
    const { tarifsPour, TARIFS_DEFAUT, paramsGrille, grillePerimee } = await import('./grille')
    const g = { ...TARIFS_DEFAUT, carburant: 'gazole' as const, gazole: 1.75, creneau: 'journee' as const, courbe: 'favorable' as const }
    expect(tarifsPour(null, g)).toBe(g); expect(tarifsPour({ reglages: {} }, g)).toBe(g)
    const e = tarifsPour({ reglages: { tarifs: { carburant: 'e10', gazole: 1.9, creneau: 'pointe', courbe: 'max' } } }, g)
    expect(e).toMatchObject({ carburant: 'e10', gazole: 1.9, creneau: 'pointe', courbe: 'max', base: g.base, simulations: g.simulations })
    const base = { depart_lat: 48.8, depart_lon: 2.3, prix_min: 70, prix_max: 85, interventions_min: 1, interventions_max: 3, conso: 9 }
    expect(paramsGrille({ ...base, reglages: { tarifs: { gazole: 2 } } }, g).gazole).toBe(2); expect(paramsGrille(base, g).gazole).toBe(1.75)
    // changer le carburant d'UN technicien périme sa grille, pas celle des autres
    const p = { ...base, grille: { v: 1 }, grille_params: paramsGrille(base, g) } as never
    expect(grillePerimee(p, g)).toBe(false)
    expect(grillePerimee({ ...(p as object), reglages: { tarifs: { gazole: 2 } } } as never, g)).toBe(true)
  })
  it('valeurs invalides ignorées (prix du litre hors limites)', async () => {
    const { tarifsPour, TARIFS_DEFAUT } = await import('./grille')
    expect(tarifsPour({ reglages: { tarifs: { gazole: 99 } } }, TARIFS_DEFAUT).gazole).toBe(TARIFS_DEFAUT.gazole)
  })
})
