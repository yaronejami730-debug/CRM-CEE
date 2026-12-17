import { describe, expect, it } from 'vitest'
import { REGLAGES_DEVIS_DEFAUT, filtrer, lireCorps, type Contexte } from '../../supabase/functions/devis-optimise/lib'

const ctx = (camera: boolean | null): Contexte => ({ lignes: [], marque: 'Peugeot', modele: '3008', annee: '2021', vin: null, camera, capteurs: null, vitrage: 'pare_brise', assureur: 'MAAF', reseau: 'Réseau Glace', domicile: true, commune: 'Évry', reglages: REGLAGES_DEVIS_DEFAUT })
const p = (designation: string, prix_ht: number, type = 'ajout') => ({ type, designation, quantite: 1, prix_ht, gain_ht: prix_ht, confiance: 'élevée' })

describe('optimisation du devis : garde-fous serveur', () => {
  it('jamais de calibrage sans caméra, ni au-dessus du plafond', () => {
    expect(filtrer(ctx(false), [p('Calibrage ADAS caméra', 250)])).toHaveLength(0)
    expect(filtrer(ctx(true), [p('Calibrage ADAS caméra', 300)])).toHaveLength(0)
    expect(filtrer(ctx(true), [p('Calibrage ADAS caméra', 250)])).toHaveLength(1)
  })
  it('forfaits plafonnés : déplacement 45, fournitures 15, recyclage 12, taux horaire 90', () => {
    expect(filtrer(ctx(null), [p('Forfait déplacement à domicile', 60), p('Petites fournitures', 20), p('Recyclage du vitrage', 15), p('Alignement taux horaire main-d’œuvre', 95, 'alignement')])).toHaveLength(0)
    expect(filtrer(ctx(null), [p('Forfait déplacement à domicile', 45), p('Petites fournitures', 15), p('Recyclage du vitrage', 12)])).toHaveLength(3)
  })
  it('gain nul ou négatif écarté', () => expect(filtrer(ctx(null), [{ ...p('Joint', 10), gain_ht: 0 }])).toHaveLength(0))
  it('requête « analyser » validée', () => {
    expect(lireCorps(JSON.stringify({ action: 'analyser', dossier: '00000000-0000-0000-0000-000000000000', lignes: [{ designation: 'Pare-brise', total_ht: 300 }] })).ok).toBe(true)
    expect(lireCorps(JSON.stringify({ action: 'pirate', dossier: 'x' })).ok).toBe(false)
  })
})
