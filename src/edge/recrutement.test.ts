import { describe, expect, it } from 'vitest'
import { estRecrutement } from '../../supabase/functions/_shared/leadgold-lib'

describe('leads de recrutement séparés des leads clients (SQL 150)', () => {
  it('une demande de la campagne recrutement est reconnue', () => {
    expect(estRecrutement({ besoin: 'Recrutement technicien pare-brise' })).toBe(true)
    expect(estRecrutement({ besoin: 'Candidature', message: 'Je suis poseur depuis 5 ans' })).toBe(true)
    expect(estRecrutement({ details: { campagne: 'On recrute des poseurs IDF' } })).toBe(true)
    expect(estRecrutement({ message: 'Offre d’emploi vue sur Facebook' })).toBe(true)
  })
  it('une demande client reste un lead client', () => {
    expect(estRecrutement({ besoin: 'Remplacement pare-brise', message: 'Code postal : 95470\nvehicule : Passat' })).toBe(false)
    expect(estRecrutement({ besoin: 'Réparation impact', details: { assurance: 'MAIF' }, source: 'meta' })).toBe(false)
  })
})
