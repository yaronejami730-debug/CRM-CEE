import { describe, expect, it } from 'vitest'
import { slotChanges } from './PortalPage'
import type { PortalState, SlotState } from './api'

const state = (slots: SlotState[]): PortalState => ({ form: {}, completude: { recus: 0, attendus: 5, form_ok: false, slots }, expires_at: '2026-12-01T00:00:00Z' })

describe('changements de statut signalés au client', () => {
  it('une pièce validée par l’équipe', () => {
    const prev = state([{ slot: 'cl_carte_grise', photos: 1, statut: 'recue' }])
    const next = state([{ slot: 'cl_carte_grise', photos: 1, statut: 'validee' }])
    const c = slotChanges(prev, next)
    expect(c).toHaveLength(1)
    expect(c[0]!.kind).toBe('ok')
    expect(c[0]!.text).toBe('✓ Votre avis d’impôt a été validé par notre équipe')
  })
  it('une photo à refaire, avec le message de l’équipe', () => {
    const prev = state([{ slot: 'cl_bris_2', photos: 1, statut: 'recue' }])
    const next = state([{ slot: 'cl_bris_2', photos: 1, statut: 'a_refaire', message: 'trop floue' }])
    const c = slotChanges(prev, next)
    expect(c[0]!.kind).toBe('warn')
    expect(c[0]!.text).toBe('Notre équipe vous demande de reprendre la photo « Gros plan de l’impact » : trop floue')
  })
  it('rien quand le statut ne change pas, ni pour un simple envoi (manquante → recue)', () => {
    const a = state([{ slot: 'cl_carte_grise', photos: 1, statut: 'validee' }, { slot: 'cl_bris_1', photos: 0, statut: 'manquante' }])
    const b = state([{ slot: 'cl_carte_grise', photos: 1, statut: 'validee' }, { slot: 'cl_bris_1', photos: 1, statut: 'recue' }])
    expect(slotChanges(a, b)).toEqual([])
  })
})
