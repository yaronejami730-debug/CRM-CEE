import { describe, expect, it } from 'vitest'
import { habiller } from '../../supabase/functions/_shared/alerte-texte'

const Q = new Date('2026-11-23T17:42:00Z')   // 18 h 42 à Paris
describe('texte des notifications du lien /saisie', () => {
  it('le nom du client, ce qu’il a fait, le dossier, l’heure', () => {
    const a = habiller('piece', 'Le client a envoyé l’avis d’impôt.', 'Sophie Martin', 'D-26-0035', Q)
    expect(a.titre).toBe('Sophie Martin · Document reçu')
    expect(a.corps).toBe('Sophie Martin a envoyé l’avis d’impôt.\nDossier D-26-0035 · le 23/11 à 18:42')
  })
  it('jamais « le client » : déclaration, relance', () => {
    expect(habiller('declaration', 'Le client a terminé sa déclaration.', 'Léa Petit', 'D-1', Q).corps).toMatch(/^Léa Petit a terminé sa déclaration\./)
    expect(habiller('relance', 'Relance automatique n° 2 envoyée. Il manque : avis d’impôt.', 'Léa Petit', 'D-1', Q).titre).toBe('Léa Petit · Rappel envoyé au client')
  })
  it('client sans nom : le numéro du dossier à la place', () => {
    const a = habiller('piece', 'Le client a envoyé une photo.', '', 'D-26-0035', Q)
    expect(a.titre).toBe('Dossier D-26-0035 · Document reçu')
    expect(a.corps).toBe('Dossier D-26-0035 a envoyé une photo.\nle 23/11 à 18:42')
  })
})
