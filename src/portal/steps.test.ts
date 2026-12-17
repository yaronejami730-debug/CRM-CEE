import { describe, expect, it } from 'vitest'
import { firstRedo, missing, premiereManquante, prochaineEtape, startStep, stepDone, STEP_NUMBER, STEP_ORDER, STEP_SLOT } from './steps'
import type { PortalState, SlotState } from './api'

// Parcours CEE (SQL 170) : avis d'impôt (cl_carte_grise) → taxe foncière (cl_memo_assurance) → carte d'identité (cl_identite) → adresse → récapitulatif
const slot = (s: string, photos: number, statut: SlotState['statut'] = photos ? 'recue' : 'manquante', message?: string): SlotState => ({ slot: s, photos, statut, ...(message ? { message } : {}) })
const state = (o: { slots?: SlotState[]; declared?: string | null; adresse?: boolean } = {}): PortalState => ({
  form: {},
  completude: { recus: 0, attendus: 3, form_ok: false, date_ok: true, slots: o.slots ?? [] }, expires_at: '2027-01-01T00:00:00Z', declared_at: o.declared ?? null, renseigne: { adresse: o.adresse ?? false },
})
const AVIS = slot('cl_carte_grise', 1), TAXE = slot('cl_memo_assurance', 1), CNI = slot('cl_identite', 2)

describe('parcours CEE', () => {
  it('ordre des écrans et pièces attendues', () => {
    expect(STEP_ORDER).toEqual(['avis_impot', 'taxe_fonciere', 'identite', 'adresse', 'recap'])
    expect(STEP_SLOT).toEqual({ avis_impot: 'cl_carte_grise', taxe_fonciere: 'cl_memo_assurance', identite: 'cl_identite', radiateurs: 'cl_bris_1', chauffage: 'cl_bris_2', ballon: 'cl_bris_3' })
    expect(STEP_NUMBER.recap).toBe(4)
  })
  it('étape de départ déduite de l’état serveur', () => {
    expect(startStep(state())).toEqual({ step: 'avis_impot' })
    expect(startStep(state({ slots: [AVIS] }))).toEqual({ step: 'taxe_fonciere' })
    expect(startStep(state({ slots: [AVIS, TAXE] }))).toEqual({ step: 'identite' })
    expect(startStep(state({ slots: [AVIS, TAXE, CNI] }))).toEqual({ step: 'adresse' })
    expect(startStep(state({ slots: [AVIS, TAXE, CNI], adresse: true }))).toEqual({ step: 'recap' })
    expect(startStep(state({ declared: '2026-12-17T10:00:00Z' })).step).toBe('done')
  })
  it('une pièce « à refaire » ouvre son écran', () => {
    const st = state({ slots: [AVIS, slot('cl_memo_assurance', 1, 'a_refaire', 'Illisible'), CNI] })
    expect(firstRedo(st)).toBe('cl_memo_assurance')
    expect(startStep(st)).toEqual({ step: 'taxe_fonciere', redo: 'cl_memo_assurance' })
    expect(stepDone('taxe_fonciere', st)).toBe(false)
  })
  it('ce qui manque, et la suite après « plus tard »', () => {
    expect(missing(state())).toEqual(['l’avis d’impôt', 'la taxe foncière', 'la carte d’identité'])
    expect(missing(state({ slots: [AVIS, TAXE, CNI] }))).toEqual([])
    expect(premiereManquante(state({ slots: [AVIS, CNI] }))).toBe('taxe_fonciere')
    expect(prochaineEtape('avis_impot', state({ slots: [TAXE] }), new Set())).toBe('identite')
    expect(prochaineEtape('identite', state({ slots: [AVIS, TAXE, CNI], adresse: true }), new Set())).toBe('recap')
  })
})
