import { describe, expect, it } from 'vitest'
import { texteSuspendueAgenda, versLigneSuspendue } from '../../supabase/functions/_shared/agenda-suspendue'
import { texteSuspendue } from '../../supabase/functions/_shared/agenda-suspendue'

describe('pose prévue mais suspendue', () => {
  it('agenda : à la date et heure d’origine, avec la raison', () => {
    const l = versLigneSuspendue({ id: 'x', pose_suspendue_date: '2026-12-03', pose_suspendue_heure: '15:00:00', pose_suspendue_raison: 'rupture_piece', pose_suspendue_note: 'pièce pas identifiée' })
    expect(l.date_intervention).toBe('2026-12-03')
    expect(l.heure_intervention).toBe('15:00:00')
    expect(l.suspendue).toBe('Pose prévue mais suspendue : pièce en rupture / pas livrée (pièce pas identifiée)')
    expect(texteSuspendueAgenda(null, null)).toBe('Pose prévue mais suspendue : raison non précisée')
  })
  it('alerte bureau : demande quoi faire, rien envoyé au client', () => {
    const t = texteSuspendue({ client: 'Jérémy Martin', numero: 'D-26-0062', quand: 'demain', heure: '15:00:00', raison: 'meteo', note: null })
    expect(t.titre).toBe('⏸ Pose prévue demain mais suspendue : Jérémy Martin')
    expect(t.corps).toContain('était prévue demain à 15 h 00, mais elle est suspendue : météo. Qu’est-ce qu’on fait ?')
    expect(t.corps).toContain('Aucun message n’a été envoyé au client')
  })
})

import { versLigneCalibrage } from '../../supabase/functions/_shared/agenda-suspendue'
describe('calibrage dans l’agenda', () => {
  it('à la date et l’heure de Paris, 1 h, avec le calibreur', () => {
    const l = versLigneCalibrage({ id: 'd1' }, '2026-12-03T15:00:00Z', 'Speed Adas')
    expect([l.date_intervention, l.heure_intervention, l.heure_fin_intervention, l.calibrage]).toEqual(['2026-12-03', '16:00:00', '17:00:00', 'Speed Adas'])
    expect(versLigneCalibrage({ id: 'd1' }, '2026-12-03T15:00:00Z', 'X', true).calibrage).toBe('X · rapport reçu ✓')
  })
})
