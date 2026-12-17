import { describe, expect, it } from 'vitest'
import { lieuOk, verifierCirconstances } from './circonstances-regle'

const ok = (t: string) => verifierCirconstances(t).ok
describe('circonstances cohérentes', () => {
  it('vraies circonstances acceptées', () => {
    expect(ok('Projection de gravillon sur l’autoroute A86, impact côté conducteur.')).toBe(true)
    expect(ok('Le client a retrouvé son pare-brise fissuré le matin sur le parking de son immeuble.')).toBe(true)
    expect(ok('Vandalisme pendant la nuit, la lunette arrière a été cassée devant chez lui.')).toBe(true)
    expect(ok('En roulant sur la N104 un camion a projeté un caillou sur le pare-brise.')).toBe(true)
    expect(ok('Grêle violente samedi après-midi pendant que la voiture était garée dehors.')).toBe(true)
  })
  it('refusées : vide, trop court, charabia, rien sur ce qui s’est passé', () => {
    expect(ok('')).toBe(false)
    expect(ok('test')).toBe(false)
    expect(ok('RAS')).toBe(false)
    expect(ok('a')).toBe(false)
    expect(ok('qsdkjf qsdfkj qsdflkj qsdf qsdf qsdf qsdf')).toBe(false)
    expect(ok('aaaaaaaa aaaaaaa aaaaaaa aaaaaaa aaaaaa aaaa')).toBe(false)
  })
  it('09/12/2026 : un mot suffit', () => {
    expect(ok('caillou')).toBe(true)
    expect(ok('Bris')).toBe(true)
    expect(ok('impact pare-brise')).toBe(true)
    expect(ok('caillou autoroute')).toBe(true)
    expect(ok('pare-brise fissuré')).toBe(true)
  })
  it('lieu : ville choisie ou code postal', () => {
    expect(lieuOk('Meaux (77100)', '77284')).toBe(true)
    expect(lieuOk('Paris 75011', null)).toBe(true)
    expect(lieuOk('autoroute A86', null)).toBe(false)
    expect(lieuOk('parking', null)).toBe(false)
    expect(lieuOk('', '77284')).toBe(false)
  })
})
