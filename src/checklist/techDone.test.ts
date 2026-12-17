import { describe, expect, it } from 'vitest'
import def from './legacy/ancien-modele.json'
import { evaluate, techDone, techProgress, type Item, type Template } from './engine'
import type { Dossier } from '../dossiers/types'

const tpl = def as unknown as Template
const d = (cam: 'oui' | 'non') => ({ statut: 'Planifié', equipements: { camera_adas: cam }, franchise: 100, date_declaration: '2026-10-01', vin: 'X', ref_pare_brise: 'R', date_intervention: '2026-10-12' }) as unknown as Dossier
const it_ = (k: string, note?: string): Item => ({ step_key: k, step_label: k, done: true, value: null, note: note ?? null, done_by: 'u', done_at: '', lat: null, lng: null, accuracy: null })
// photos obligatoires de la phase « apres » (qui comprend « pendant »), caméra comprise, + celles d'« avant » : source = src/dossiers/photoSteps.ts
const CAM = { equipements: { camera_adas: 'oui' as const } }
// + deux prises de vue que l'ANCIEN modèle (legacy) exige par leur clé : le modèle technicien actuel ne demande que les photos essentielles
const ALL_PHOTOS = ['av_face', 'av_dommage_zoom', 'av_tableau', 'av_camera', 'pe_baie', 'pe_cordon', 'ap_finale', 'ap_tableau', 'ap_camera_fenetre', 'pe_feuillure', 'pe_etiquette']   // liste de l'ancien modèle (figée)
const docs = new Set(['attestation_garantie', 'accord', 'cession', 'ordre', 'devis'])

describe('intervention terminée', () => {
  it('non terminée tant qu\'il manque une photo obligatoire', () => {
    const p = evaluate(tpl, d('non'), [], new Set(ALL_PHOTOS.filter((x) => x !== 'pe_cordon').filter((x) => x !== 'av_camera')), docs)
    expect(techDone(p)).toBe(false)
  })
  it('terminée sans attendre le rapport du calibreur (caméra = oui)', () => {
    const p = evaluate(tpl, d('oui'), [], new Set(ALL_PHOTOS), docs) // pas de photo 13 ni de rapport : fait après le technicien
    expect(p.flatMap((x) => x.steps).find((s) => s.step.key === 'p4_calibrage')?.done).toBe(false)
    expect(p.find((x) => x.phase.key === 'p4')?.complete).toBe(false) // la phase 4 attend le rapport…
    expect(techDone(p)).toBe(true) // …mais le travail du technicien est fini
    const q = techProgress(p); expect(q.done).toBe(q.total)
  })
  it('la phase 4 attend la réponse « calibré » du calibreur (un rapport seul ne suffit pas)', () => {
    const step = (dos: Dossier, kinds: Set<string>) => evaluate(tpl, dos, [], new Set(ALL_PHOTOS), kinds).flatMap((x) => x.steps).find((s) => s.step.key === 'p4_calibrage')
    const base = d('oui')
    expect(step(base, new Set([...docs, 'rapport_calibrage']))?.done).toBe(false)
    expect(step({ ...base, calibration_status: 'non_calibre' } as Dossier, docs)?.done).toBe(false)
    expect(step({ ...base, calibration_status: 'calibre' } as Dossier, docs)?.done).toBe(true)
    const p = evaluate(tpl, { ...base, calibration_status: 'calibre' } as Dossier, [], new Set(ALL_PHOTOS), docs)
    expect(p.find((x) => x.phase.key === 'p4')?.complete).toBe(true)
  })
  it('sans caméra : terminée avec les photos obligatoires', () => {
    const p = evaluate(tpl, d('non'), [], new Set(ALL_PHOTOS.filter((x) => x !== 'av_camera')), docs)
    expect(techDone(p)).toBe(true)
  })
})
