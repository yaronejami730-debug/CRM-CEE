import { describe, expect, it } from 'vitest'
import { disposer, periode, titreVue } from './Agenda'

describe('agenda (esprit Google Agenda)', () => {
  it('rendez-vous qui se chevauchent : côte à côte', () => {
    const r = disposer([{ id: 'a', debut: 600, fin: 690 }, { id: 'b', debut: 630, fin: 720 }, { id: 'c', debut: 800, fin: 860 }])
    const de = (id: string) => r.find((x) => x.id === id)!
    expect([de('a').col, de('a').cols, de('b').col, de('b').cols]).toEqual([0, 2, 1, 2])
    expect([de('c').col, de('c').cols]).toEqual([0, 1])
  })
  it('périodes et titres', () => {
    const d = new Date(2026, 11, 2)
    expect(periode('semaine', d).du.getDate()).toBe(30)
    expect(periode('mois', d).au.getTime() - periode('mois', d).du.getTime()).toBe(41 * 86400_000)
    expect(titreVue('mois', d)).toBe('décembre 2026')
    expect(titreVue('semaine', new Date(2026, 11, 9))).toBe('7 – 13 décembre 2026')
  })
})
