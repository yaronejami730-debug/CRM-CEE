import { describe, expect, it } from 'vitest'
import { lignesEtiquette, texteQr } from './etiquetteQr'

describe('étiquette QR', () => {
  const d = { numero: 'D-26-0091', plaque: 'hf-155-nq', marque: 'RENAULT', modele: 'CLIO', client_nom: 'Sarrea', client_prenom: 'Vincent', client_telephone: '06 12 34 56 78' }
  it('sans n° Réseau Glace : la ligne est absente', () => {
    expect(lignesEtiquette(d).map((l) => l.k)).not.toContain('Dossier Réseau Glace')
    expect(texteQr(d)).toContain('Plaque : HF-155-NQ')
    expect(texteQr(d)).toContain('Client : SARREA Vincent')
  })
  it('avec n° Réseau Glace : présent', () => {
    expect(texteQr({ ...d, rg_dossier: '232622' })).toContain('Dossier Réseau Glace : 232622')
  })
})
