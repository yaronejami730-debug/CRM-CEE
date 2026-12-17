import { describe, expect, it } from 'vitest'
import { REGLAGES_CADEAU_DEFAUT as R, budgetCadeau, coutReference, declencheDevis, impactMoyenne, modeActif, optionsCadeau } from './cadeau'

const noms = (marge: number, franchise = 0, moyenne: number | null = null) => {
  const b = budgetCadeau(R, marge, franchise, moyenne)
  const o = optionsCadeau(R, b)
  return { b, oui: o.filter((x) => x.proposable).map((x) => x.cadeau.id), non: o.filter((x) => !x.proposable).map((x) => x.cadeau.id), o }
}

describe('cadeau piloté par la marge (règle des 500 €)', () => {
  it('coût de référence : moyenne des prix relevés arrondie à l’euro supérieur', () => {
    expect(coutReference(R.catalogue.find((c) => c.id === 'trottinette')!)).toBe(135)
    expect(coutReference(R.catalogue.find((c) => c.id === 'creami')!)).toBe(179)
    expect(coutReference(R.catalogue.find((c) => c.id === 'ipad7')!)).toBe(130)
    expect(coutReference(R.catalogue.find((c) => c.id === 'pneus')!)).toBeNull()
  })
  it('a) marge 330, sans franchise → cadeau max 50, reste 280, pas d’alerte, analyse du devis lancée', () => {
    const { b, oui } = noms(330)
    expect(b.cadeauMax).toBe(50)
    expect(b.margeReference - b.cadeauMax).toBe(280)
    expect(declencheDevis(R, 330)).toEqual({ analyser: true, alerte: false })
    expect(oui).toEqual(['cheque_50'])
  })
  it('b) marge 630 → budget 130, plafond 135 → cadeau max 130 : Switch, Tineco, iPad 7, Air Fryer oui ; trottinette et Creami grisés', () => {
    const { b, oui, non, o } = noms(630)
    expect([b.budget, b.plafond, b.cadeauMax]).toEqual([130, 135, 130])
    expect(oui).toEqual(expect.arrayContaining(['switch_lite', 'tineco', 'ipad7', 'air_fryer']))
    expect(non).toEqual(expect.arrayContaining(['trottinette', 'creami']))
    expect(o.find((x) => x.cadeau.id === 'trottinette')!.manque).toBe(5)
  })
  it('c) marge 700, franchise 150 → référence 550, budget 50 → chèque 50 € uniquement', () => {
    const { b, oui } = noms(700, 150)
    expect([b.margeReference, b.budget, b.cadeauMax]).toEqual([550, 50, 50])
    expect(oui).toEqual(['cheque_50'])
  })
  it('d) marge 1 000 → budget 500, plafond 200 → cadeau max 200, reste 800', () => {
    const { b } = noms(1000)
    expect([b.budget, b.plafond, b.cadeauMax, b.margeReference - b.cadeauMax]).toEqual([500, 200, 200, 800])
  })
  it('e) marge 630 en rattrapage (moyenne 470, cible 550) → budget 80 → chèque 50 € uniquement', () => {
    expect(modeActif(R, 470).mode).toBe('rattrapage')
    const { b, oui } = noms(630, 0, 470)
    expect([b.cible, b.budget, b.cadeauMax]).toEqual([550, 80, 80])
    expect(oui).toEqual(['cheque_50'])
  })
  it('rattrapage+ sous 450 de moyenne (cible 600) ; normal à 500 et plus', () => {
    expect(modeActif(R, 440).cible).toBe(600)
    expect(modeActif(R, 520).mode).toBe('normal')
  })
  it('impact sur la moyenne glissante', () => {
    expect(impactMoyenne([600, 400], 30, 500)).toEqual({ avant: 500, apres: 500 })
  })
  it('marge qui manque : tient compte du plafond du palier (chèque 150 à 666 € de marge → palier 700)', () => {
    const { o } = noms(666.26)
    expect(o.find((x) => x.cadeau.id === 'cheque_150')!.manque).toBe(33.74)
    expect(o.find((x) => x.cadeau.id === 'creami')!.manque).toBe(33.74)
  })
})
