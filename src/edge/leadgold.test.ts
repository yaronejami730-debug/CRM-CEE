import { describe, expect, it } from 'vitest'
import { depuisLeadGold } from '../../supabase/functions/_shared/leadgold-lib'

describe('LeadGold → lead', () => {
  it('reprend nom, téléphone, besoin, code postal et véhicule', () => {
    const l = depuisLeadGold({ id: '6f1c', cree_le: '2026-11-28T13:24:16Z', nom: 'Julie Martin', telephone: '+33612345678', email: 'julie.martin@exemple.fr', besoin: 'Fissure',
      message: 'Code postal : 95470\nvehicule : Passat', details: { vehicule: 'Passat' }, photos: ['https://x.fr/a.jpg'], source: 'meta', statut: 'nouveau' })!
    expect(l.contact_prenom).toBe('Julie'); expect(l.contact_nom).toBe('Martin')
    expect(l.telephone).toBe('+33612345678'); expect(l.email).toBe('julie.martin@exemple.fr')
    expect(l.dommage).toBe('Fissure'); expect(l.vehicule).toBe('Passat'); expect(l.code_postal).toBe('95470')
    expect(l.source).toBe('LeadGold · Meta'); expect(l.external_id).toBe('lg:6f1c')
    expect(l.notes).toContain('https://x.fr/a.jpg')
  })
  it('refuse une demande sans téléphone ni e-mail', () => {
    expect(depuisLeadGold({ id: 'x', cree_le: '2026-11-28T13:24:16Z', nom: 'Sans contact' })).toBeNull()
  })
})
