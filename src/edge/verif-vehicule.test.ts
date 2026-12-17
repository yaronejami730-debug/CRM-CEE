import { describe, expect, it } from 'vitest'
import { alertePlaque, decision, lectureDe, plaqueSiv, pieceDuSlot, type Lecture } from '../../supabase/functions/_shared/verif-vehicule'

const cg = (plaque: string, le: string, x: Partial<Lecture> = {}): Lecture => ({ piece: 'carte_grise', plaque, le, marque: 'M', modele: 'X', vin: null, annee: null, adresse_carte_grise: null, ...x })
const att = (plaque: string | null, le: string): Lecture => ({ piece: 'attestation', plaque, le })

describe('plaque : carte grise ↔ attestation d’assurance', () => {
  it('plaque SIV', () => { expect(plaqueSiv('ah 540 ck')).toBe('AH-540-CK'); expect(plaqueSiv('1234 AB 75')).toBeNull(); expect(pieceDuSlot('cl_memo_assurance')).toBe('attestation') })
  it('lecture : seuls les champs du véhicule de la carte grise', () => {
    expect(lectureDe('carte_grise', { plaque: 'ah540ck', vin: 'vf1jm1b0h12345678', marque: 'RENAULT', annee: 2009 }, 't')).toMatchObject({ plaque: 'AH-540-CK', vin: 'VF1JM1B0H12345678', marque: 'RENAULT', annee: 2009 })
    expect(lectureDe('attestation', { plaque: 'AH-540-CK', marque: 'X' }, 't')).toEqual({ piece: 'attestation', plaque: 'AH-540-CK', le: 't' })
  })
  it('cas Lamihi : 2 cartes grises, l’attestation arbitre', () => {
    const l = [cg('FJ-849-TK', '1', { marque: 'VOLKSWAGEN', modele: 'ARTEON' }), cg('AH-540-CK', '3', { marque: 'RENAULT', modele: 'MEGANE SCENIC' }), att('AH-540-CK', '2')]
    const d = decision('FJ-849-TK', l)
    expect(d.quoi).toBe('remplacer')
    expect(d.quoi === 'remplacer' && d.champs).toMatchObject({ plaque: 'AH-540-CK', marque: 'RENAULT', modele: 'MEGANE SCENIC' })
    expect(decision('AH-540-CK', l)).toEqual({ quoi: 'rien' })
  })
  it('l’attestation désigne la plus ANCIENNE carte grise : on la garde', () => {
    const d = decision('BB-222-BB', [cg('AA-111-AA', '1'), cg('BB-222-BB', '3'), att('AA-111-AA', '2')])
    expect(d.quoi === 'remplacer' && d.champs.plaque).toBe('AA-111-AA')
  })
  it('aucune carte grise ne porte la plaque de l’attestation : alerte, rien n’est changé', () => {
    expect(decision('AA-111-AA', [cg('AA-111-AA', '1'), att('CC-333-CC', '2')])).toMatchObject({ quoi: 'alerte' })
  })
  it('pas d’attestation lue : la dernière carte grise fait foi', () => {
    const d = decision('AA-111-AA', [cg('AA-111-AA', '1'), cg('BB-222-BB', '2'), att(null, '3')])
    expect(d.quoi === 'remplacer' && d.champs.plaque).toBe('BB-222-BB')
  })
  it('dossier sans plaque : rien (le remplissage normal s’en charge)', () => { expect(decision(null, [cg('AA-111-AA', '1')])).toEqual({ quoi: 'rien' }) })
})

describe('alertePlaque', () => {
  const L = (piece: 'carte_grise' | 'attestation', plaque: string | null, le: string) => ({ piece, plaque, le })
  it('carte grise et attestation différentes : alerte', () => {
    expect(alertePlaque([L('carte_grise', 'CL-819-GN', '1'), L('attestation', 'GE-006-TN', '2')])).toMatch(/CL-819-GN.*GE-006-TN/)
  })
  it('mêmes plaques (dernières pièces) : rien', () => {
    expect(alertePlaque([L('carte_grise', 'FJ-849-TK', '1'), L('carte_grise', 'AH-540-CK', '2'), L('attestation', 'AH-540-CK', '3')])).toBeNull()
  })
  it('carte grise illisible et attestations différentes : alerte', () => {
    expect(alertePlaque([L('carte_grise', null, '1'), L('attestation', 'CW-999-AZ', '2'), L('attestation', 'FF-562-LB', '3')])).toMatch(/carte grise n’est pas lisible/)
  })
})
