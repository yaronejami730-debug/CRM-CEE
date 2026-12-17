import { describe, expect, it } from 'vitest'
import { unzipSync } from 'fflate'
import { zipReseauGlace } from './zipRG'

describe('zipReseauGlace', () => {
  it('range documents, photos et fiche sinistre sous PLAQUE - NOM', async () => {
    const b = (t: string) => new Blob([new Uint8Array([1, 2, 3])], { type: t })
    const z = await zipReseauGlace([
      { quoi: 'carte_grise', blob: b('application/pdf') }, { quoi: 'attestation', blob: b('image/jpeg') },
      { quoi: 'photo', slot: 'cl_bris_2', blob: b('image/jpeg') }, { quoi: 'photo', slot: 'cl_bris_1', blob: b('image/jpeg') }, { quoi: 'photo', slot: 'cl_bris_3', blob: b('image/png') },
    ], { numero: 'D-26-0001', client: 'MARTIN Lucas', telephone: '06 00 00 00 00', email: null, adresse: null, adresseIntervention: '1 rue X 75011 Paris', plaque: 'ab-123-cd', vehicule: 'Renault Clio',
      vin: null, assureur: 'MAIF', contrat: null, sinistre: null, dateSinistre: '01/12/2026', declare: false, lieu: 'Paris', elements: ['Pare-brise'], circonstances: 'Gravillon 😀', rg: null })
    const noms = Object.keys(unzipSync(new Uint8Array(await z.blob.arrayBuffer())))
    expect(z.nom).toBe('AB-123-CD - MARTIN Lucas.zip')
    expect(z.n).toBe(5)
    expect(noms).toEqual(expect.arrayContaining([
      'AB-123-CD - MARTIN Lucas/Documents/Avis d’impôt - AB-123-CD.pdf', 'AB-123-CD - MARTIN Lucas/Documents/Assurance - AB-123-CD.jpg',
      'AB-123-CD - MARTIN Lucas/Photos du bris de glace/Gros plan de l’impact - AB-123-CD.jpg', 'AB-123-CD - MARTIN Lucas/Photos du bris de glace/Plan large - AB-123-CD.jpg',
      'AB-123-CD - MARTIN Lucas/Photos du bris de glace/Kilometrage - AB-123-CD.png', 'AB-123-CD - MARTIN Lucas/Fiche sinistre - AB-123-CD.pdf']))
  })
})
