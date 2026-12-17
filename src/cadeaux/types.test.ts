import { describe, expect, it } from 'vitest'
import { derniereAttestation, etatPreuves, lireReglagesCadeaux, REGLAGES_CADEAUX_DEFAUT } from './types'

describe('lireReglagesCadeaux', () => {
  it('valeurs par défaut', () => expect(lireReglagesCadeaux(null)).toEqual(REGLAGES_CADEAUX_DEFAUT))
  it('nettoie : lien non https refusé, date mal formée vidée, seuil et mois bornés, qualité vide → Président', () => {
    const r = lireReglagesCadeaux({ conditionsUrl: 'http://x', conditionsDate: '01/12/2026', seuilAlerte: -5, debutExercice: 13, signataireQualite: '  ', mentionDevis: 'oui' })
    expect(r).toMatchObject({ conditionsUrl: '', conditionsDate: '', seuilAlerte: 3000, debutExercice: 1, signataireQualite: 'Président', mentionDevis: false })
    expect(lireReglagesCadeaux({ conditionsUrl: 'https://crm-eco-cee.vercel.app/offre', mentionDevis: true, debutExercice: 7 })).toMatchObject({ conditionsUrl: 'https://crm-eco-cee.vercel.app/offre', mentionDevis: true, debutExercice: 7 })
  })
})
describe('preuves', () => {
  it('etatPreuves ne compte que les preuves', () => {
    expect(etatPreuves([{ kind: 'attestation' }, { kind: 'capture' }, { kind: 'avis_virement' }])).toEqual({ signature: false, capture: true, factureAchat: false, avisVirement: true, messageIban: false })
  })
  it('derniereAttestation', () => {
    expect(derniereAttestation([{ kind: 'attestation', version: 1 }, { kind: 'signature', version: null }, { kind: 'attestation', version: 3 }, { kind: 'attestation', version: 2 }])?.version).toBe(3)
    expect(derniereAttestation([{ kind: 'capture', version: null }])).toBeNull()
  })
})
