import { describe, expect, it } from 'vitest'
import { blocages, categorie, lireQualif, manquantes, plafond, QUALIF_VIDE, resume, zoneDe } from '../../supabase/functions/_shared/cee'

describe('barème Anah 2025 (ancien barème)', () => {
  it('plafonds officiels, et personnes supplémentaires', () => {
    expect(plafond('tres_modeste', 'idf', 1)).toBe(23768)
    expect(plafond('tres_modeste', 'hors_idf', 4)).toBe(35285)
    expect(plafond('modeste', 'hors_idf', 5)).toBe(51775)
    expect(plafond('modeste', 'idf', 7)).toBe(68123 + 2 * 8568)
    expect(plafond('intermediaire', 'hors_idf', 6)).toBe(73098 + 9254)
  })
  it('fiche : bleue, jaune, violette, rose (plafond inclus)', () => {
    expect(categorie(17173, 1, 'hors_idf')).toBe('tres_modeste')
    expect(categorie(17174, 1, 'hors_idf')).toBe('modeste')
    expect(categorie(30844, 1, 'hors_idf')).toBe('intermediaire')
    expect(categorie(30845, 1, 'hors_idf')).toBe('superieur')
    expect(categorie(30000, 3, 'idf')).toBe('tres_modeste')
    expect(categorie(45000, 3, 'idf')).toBe('modeste')
    expect(categorie(60000, 3, 'idf')).toBe('intermediaire')
  })
  it('zone par code INSEE ou postal', () => {
    expect(zoneDe('93066')).toBe('idf')
    expect(zoneDe('77100')).toBe('idf')
    expect(zoneDe('69123')).toBe('hors_idf')
    expect(zoneDe('2A004')).toBe('hors_idf')
    expect(zoneDe('abc')).toBeNull()
  })
})

describe('questions', () => {
  it('lecture sûre : bornes et liste blanche', () => {
    const q = lireQualif({ maison_individuelle: true, surface_m2: '120', hauteur_plafond: '2,5', radiateurs: ['fonte', 'x', 'fonte'], chauffage: 'fioul', rfr: '25 000', nb_personnes: 99, compteur: 'tri' })
    expect(q).toMatchObject({ maison_individuelle: true, surface_m2: 120, hauteur_plafond: 2.5, radiateurs: ['fonte'], chauffage: 'fioul', rfr: 25000, nb_personnes: null, compteur: 'tri' })
  })
  it('blocages et manquantes', () => {
    expect(manquantes(QUALIF_VIDE)).toHaveLength(12)
    expect(blocages({ ...QUALIF_VIDE, maison_individuelle: false, batiment_france: true, plus_15_ans: false, chauffage: 'electrique' })).toHaveLength(4)
    expect(blocages({ ...QUALIF_VIDE, maison_individuelle: true, batiment_france: false, plus_15_ans: true, chauffage: 'gaz' })).toEqual([])
  })
  it('résumé avec catégorie', () => {
    const r = resume({ ...QUALIF_VIDE, rfr: 20000, nb_personnes: 2, chauffage: 'gaz' }, 'hors_idf')
    expect(r.categorie).toBe('tres_modeste')
    expect(r.texte).toContain('Fiche bleue')
  })
})
