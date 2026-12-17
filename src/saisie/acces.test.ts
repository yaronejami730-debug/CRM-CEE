import { beforeEach, describe, expect, it } from 'vitest'
import { codeComplet, envoiApresPause, longueurCode, memoriserLongueur } from './acces'

// 11/12/2026 : le code d'accès n'est plus envoyé tout seul « au 4e chiffre » (code de 6 à 8 chiffres possible)
describe('code d’accès : envoi automatique', () => {
  beforeEach(() => {
    const m = new Map<string, string>()
    ;(globalThis as unknown as { localStorage: Pick<Storage, 'getItem' | 'setItem'> }).localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v) } }
  })
  it('longueur connue : envoi à cette longueur seulement', () => {
    expect(codeComplet('1234', 4)).toBe(true)
    expect(codeComplet('1234', 6)).toBe(false)
    expect(codeComplet('123456', 6)).toBe(true)
    expect(envoiApresPause('1234', 6)).toBe(false)
  })
  it('longueur inconnue : jamais d’envoi immédiat, envoi après une pause dès 4 chiffres', () => {
    expect(codeComplet('1234', 0)).toBe(false)
    expect(envoiApresPause('123', 0)).toBe(false)
    expect(envoiApresPause('1234', 0)).toBe(true)
    expect(envoiApresPause('123456', 0)).toBe(true)
  })
  it('mémorise la longueur du dernier code accepté (4 à 8 seulement)', () => {
    expect(longueurCode()).toBe(0)
    memoriserLongueur(3); expect(longueurCode()).toBe(0)
    memoriserLongueur(undefined); expect(longueurCode()).toBe(0)
    memoriserLongueur(6); expect(longueurCode()).toBe(6)
  })
})
