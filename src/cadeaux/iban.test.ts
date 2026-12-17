import { describe, expect, it } from 'vitest'
import { ibanCompact, ibanFin, ibanLisible, ibanValide, titulaireDiffere } from './iban'

// IBAN d'exemple publics (documentation ISO / banques), aucun compte réel
const FR = 'FR76 3000 6000 0112 3456 7890 189', DE = 'DE89 3704 0044 0532 0130 00', BE = 'BE68 5390 0754 7034'

describe('ibanValide', () => {
  it('accepte les exemples officiels, avec espaces, tirets ou minuscules', () => {
    for (const i of [FR, DE, BE, FR.toLowerCase(), FR.replace(/ /g, '-'), FR.replace(/ /g, ' ')]) expect(ibanValide(i)).toBe(true)
  })
  it('refuse une clé fausse, une longueur fausse pour le pays, une forme fausse', () => {
    expect(ibanValide(FR.replace('189', '188'))).toBe(false)
    expect(ibanValide(FR.slice(0, -1))).toBe(false)
    expect(ibanValide('FR76 3000')).toBe(false)
    expect(ibanValide('')).toBe(false)
    expect(ibanValide('7630006000011234567890189FR')).toBe(false)
  })
  it('deux chiffres inversés : refusé', () => expect(ibanValide('FR76 3000 6000 0112 3456 7890 198')).toBe(false))
})

describe('affichage', () => {
  it('compact, fin, lisible', () => {
    expect(ibanCompact(' fr76 3000-6000 ')).toBe('FR7630006000')
    expect(ibanFin(FR)).toBe('0189')
    expect(ibanLisible('fr7630006000011234567890189')).toBe(FR)
  })
})

describe('titulaireDiffere', () => {
  it('même nom de famille, quel que soit l’ordre, la casse ou les accents : pas d’alerte', () => {
    expect(titulaireDiffere('M. Paul MARTIN', 'Martin')).toBe(false)
    expect(titulaireDiffere('MARTIN PAUL', 'martin')).toBe(false)
    expect(titulaireDiffere('Mme Durand-Petit Claire', 'Durand Petit')).toBe(false)
  })
  it('autre nom : alerte', () => {
    expect(titulaireDiffere('SARL GARAGE DU CENTRE', 'Martin')).toBe(true)
    expect(titulaireDiffere('Martin Paul', 'Mart')).toBe(true)   // un morceau de nom ne suffit pas
  })
  it('champ vide : pas d’alerte (le champ requis est contrôlé ailleurs)', () => {
    expect(titulaireDiffere('', 'Martin')).toBe(false); expect(titulaireDiffere('Martin', '')).toBe(false)
  })
})
