import { describe, expect, it } from 'vitest'
import { entierEnLettres, montantEnLettres } from './montantEnLettres'

describe('entierEnLettres', () => {
  it.each([
    [0, 'zéro'], [1, 'un'], [16, 'seize'], [17, 'dix-sept'], [20, 'vingt'], [21, 'vingt et un'], [22, 'vingt-deux'],
    [30, 'trente'], [61, 'soixante et un'], [70, 'soixante-dix'], [71, 'soixante et onze'], [72, 'soixante-douze'], [79, 'soixante-dix-neuf'],
    [80, 'quatre-vingts'], [81, 'quatre-vingt-un'], [90, 'quatre-vingt-dix'], [91, 'quatre-vingt-onze'], [99, 'quatre-vingt-dix-neuf'],
    [100, 'cent'], [101, 'cent un'], [180, 'cent quatre-vingts'], [200, 'deux cents'], [201, 'deux cent un'], [250, 'deux cent cinquante'],
    [1000, 'mille'], [1001, 'mille un'], [1200, 'mille deux cents'], [2000, 'deux mille'], [21_000, 'vingt et un mille'],
    [80_000, 'quatre-vingt mille'], [200_000, 'deux cent mille'], [999_999, 'neuf cent quatre-vingt-dix-neuf mille neuf cent quatre-vingt-dix-neuf'],
  ])('%i → %s', (n, attendu) => expect(entierEnLettres(n)).toBe(attendu))
  it('hors plage ou non entier : rien', () => { for (const n of [-1, 1_000_000, 1.5, NaN, Infinity]) expect(entierEnLettres(n)).toBe('') })
})

describe('montantEnLettres', () => {
  it.each([
    [0, 'zéro euro'], [1, 'un euro'], [2, 'deux euros'], [30, 'trente euros'], [200, 'deux cents euros'], [250, 'deux cent cinquante euros'],
    [0.01, 'zéro euro et un centime'], [250.5, 'deux cent cinquante euros et cinquante centimes'], [1.21, 'un euro et vingt et un centimes'],
    [199.999, 'deux cents euros'],   // arrondi au centime
  ])('%f → %s', (v, attendu) => expect(montantEnLettres(v)).toBe(attendu))
  it('illisible, négatif ou trop grand : chaîne vide, jamais un montant faux', () => {
    for (const v of [-1, NaN, Infinity, 1_000_000, '200' as unknown as number]) expect(montantEnLettres(v)).toBe('')
  })
})
