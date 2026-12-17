import { describe, expect, it } from 'vitest'
import { estMorceauIntrouvable } from './BarriereErreur'

// 10/12/2026 (audit) : barrière d'erreur, message « nouvelle version » quand un morceau de code n'existe plus après un déploiement
describe('barrière d’erreur', () => {
  it('reconnaît un morceau de code introuvable (Chrome, Safari, Firefox)', () => {
    expect(estMorceauIntrouvable(new TypeError('Failed to fetch dynamically imported module: https://x/assets/Doc-abc.js'))).toBe(true)
    expect(estMorceauIntrouvable(new TypeError('Importing a module script failed.'))).toBe(true)
    expect(estMorceauIntrouvable(new TypeError('error loading dynamically imported module'))).toBe(true)
    expect(estMorceauIntrouvable(new RangeError('Invalid time value'))).toBe(false)
    expect(estMorceauIntrouvable(null)).toBe(false)
  })
})
