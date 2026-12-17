import { describe, expect, it } from 'vitest'
import { auPlus, quoiFaire } from './version'

describe('quoiFaire (contrôle de version à l’ouverture)', () => {
  it('ne fait rien si la version est la même, inconnue ou illisible', () => {
    expect(quoiFaire('1797430000000', '1797430000000', null, false)).toBe('rien')
    expect(quoiFaire(null, '1797430000000', null, false)).toBe('rien')      // hors ligne
    expect(quoiFaire('1797430000000', '', null, false)).toBe('rien')        // page sans identifiant
  })
  it('recharge toute seule une page périmée, une seule fois par version', () => {
    expect(quoiFaire('1797430000001', '1797430000000', null, false)).toBe('recharger')
    expect(quoiFaire('1797430000001', '1797430000000', '1797420000000', false)).toBe('recharger')   // essai fait pour une version plus ancienne
    expect(quoiFaire('1797430000001', '1797430000000', '1797430000001', false)).toBe('bandeau')     // déjà tenté : pas de boucle
  })
  it('ne recharge jamais d’office pendant une saisie ou en cours de travail : bandeau', () => {
    expect(quoiFaire('1797430000001', '1797430000000', null, true)).toBe('bandeau')
  })
})

describe('auPlus (jamais d’attente sans fin)', () => {
  it('rend la valeur si la promesse répond à temps', async () => { expect(await auPlus(Promise.resolve(7), 50)).toBe(7) })
  it('rend undefined si la promesse ne répond jamais (update() de Safari)', async () => { expect(await auPlus(new Promise<number>(() => { /* jamais */ }), 20)).toBeUndefined() })
  it('rend undefined si la promesse échoue ou manque', async () => {
    expect(await auPlus(Promise.reject(new Error('x')), 50)).toBeUndefined()
    expect(await auPlus(undefined, 50)).toBeUndefined()
  })
})
