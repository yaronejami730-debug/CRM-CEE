import { describe, expect, it } from 'vitest'
import { missingForTech, missingText } from './missing'

const full = { plaque: 'AB-123-CD', vin: 'VF1AAAAAAAAAAAAAA', marque: 'Renault', modele: 'Clio', annee: 2020, client_prenom: 'Jean', client_nom: 'Dupont', client_telephone: '0612345678',
  client_adresse: '1 rue X, 75015 Paris', client_email: 'j@d.fr', assureur: 'AXA', n_sinistre: 'S1', date_sinistre: '2026-10-01', date_declaration: '2026-10-02', franchise: 0 }

describe('missingForTech', () => {
  it('dossier complet : rien ne manque', () => expect(missingForTech(full)).toEqual([]))
  it('liste les informations absentes ou blanches', () => {
    expect(missingForTech({ ...full, vin: null, client_telephone: '  ' })).toEqual(['téléphone'])
    // seule la date du sinistre est obligatoire côté sinistre : le reste viendra de Réseauglass
    expect(missingForTech({ ...full, assureur: null, n_sinistre: null, date_declaration: null, franchise: null })).toEqual([])
    expect(missingForTech({ ...full, date_sinistre: null })).toEqual(['date du sinistre'])
  })
  it('le prénom du client est exigé', () => expect(missingForTech({ ...full, client_prenom: '' })).toEqual(['prénom du client']))
  it('phrase lisible', () => {
    expect(missingText(['VIN'])).toBe('Il manque : VIN')
    expect(missingText(['VIN', 'téléphone', 'franchise'])).toBe('Il manque : VIN, téléphone et franchise')
  })
})
