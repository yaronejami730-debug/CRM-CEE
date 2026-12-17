import { describe, expect, it } from 'vitest'
import { NOM_PHASE } from '../../supabase/functions/technicien/lib'
import { classerPhotos, planZip, type PhotoClientF, type PhotoTechF } from './photosFamilles'

// 15/12/2026 : deux familles de photos, jamais mélangées (CRM et ZIP)
const tp = (id: string, phase: PhotoTechF['phase'], heure: string, horo = true, extra: Partial<PhotoTechF> = {}): PhotoTechF =>
  ({ id, phase, path: `d/tech/${id}.jpg`, created_at: `2026-12-15T${heure}:00Z`, horo_at: horo ? `2026-12-15T${heure}:00Z` : null, ...extra })
const cl = (id: string, step_key: string, heure: string): PhotoClientF => ({ id, step_key, path_original: `d/client/${id}.jpg`, server_time: `2026-12-1${heure}` })
const q = (iso: string) => iso.slice(11, 16).replace(':', 'h')

describe('familles de photos', () => {
  const tech = [
    tp('a1', 'avant', '09:00'), tp('p1', 'pendant', '09:30'), tp('x1', 'apres', '10:00'),
    tp('d1', 'defauts', '08:50', true, { note: 'rayure portière' }), tp('d2', 'defauts', '08:52'),
    tp('c1', 'constat_compteur', '08:40', false), tp('pi', 'pieces', '07:00', false),
  ]
  const client = [cl('k1', 'cl_bris_3', '0T10:00:00Z'), cl('k2', 'cl_bris_2', '1T10:00:00Z'), cl('cg', 'cl_carte_grise', '1T10:00:00Z')]

  it('classe sans mélange', () => {
    const f = classerPhotos(tech, client)
    expect(f.pose.map((p) => p.id)).toEqual(['a1', 'p1', 'x1'])
    expect(f.defauts.map((p) => p.id)).toEqual(['d1', 'd2'])
    expect(f.autres.map((p) => p.id)).toEqual(['pi'])
    // compteur : photo du technicien (15/12) plus récente que celle du client (10/12)
    expect(f.bureau.map((b) => [b.type, b.versions.map((v) => `${v.source}:${v.id}`)])).toEqual([
      ['constat_compteur', ['technicien:c1', 'client:k1']], ['constat_impact', ['client:k2']], ['constat_plaque', []]])
  })

  it('arborescence du ZIP', () => {
    const plan = planZip('AB-123-CD - BOD Mickaël', classerPhotos(tech, client), (p) => NOM_PHASE[p], q)
    expect(plan.map((e) => e.chemin)).toEqual([
      'AB-123-CD - BOD Mickaël/Photos de pose/Avant la pose - 09h00.jpg',
      'AB-123-CD - BOD Mickaël/Photos de pose/Pendant la pose - 09h30.jpg',
      'AB-123-CD - BOD Mickaël/Photos de pose/Après la pose - 10h00.jpg',
      'AB-123-CD - BOD Mickaël/Photos de pose/Défauts avant la pose/Défaut 1 - 08h50.jpg',
      'AB-123-CD - BOD Mickaël/Photos de pose/Défauts avant la pose/Défaut 2 - 08h52.jpg',
      'AB-123-CD - BOD Mickaël/Photos de pose/Défauts avant la pose/Note du technicien.txt',
      'AB-123-CD - BOD Mickaël/Photos redemandées par le bureau/Compteur.jpg',
      'AB-123-CD - BOD Mickaël/Photos redemandées par le bureau/Compteur (2).jpg',
      'AB-123-CD - BOD Mickaël/Photos redemandées par le bureau/Gros plan de l\'impact.jpg',
    ])
    // pose = imprimée ; redemandée = telle quelle ; jamais l’avis d’impôt
    expect(plan.filter((e) => e.quoi === 'pose')).toHaveLength(5)
    expect(plan.filter((e) => e.quoi === 'bureau')).toHaveLength(3)
    expect(plan.some((e) => e.chemin.includes('cg'))).toBe(false)
  })

  it('pas de sous-dossier vide ; photos de pose non horodatées exclues', () => {
    const seulBureau = planZip('X', classerPhotos([tp('a0', 'avant', '09:00', false)], [cl('k', 'cl_bris_1', '0T10:00:00Z')]), (p) => NOM_PHASE[p], q)
    expect(seulBureau.map((e) => e.chemin)).toEqual(['X/Photos redemandées par le bureau/Face avant.jpg'])
    const seulPose = planZip('X', classerPhotos([tp('a', 'apres', '11:00')], []), (p) => NOM_PHASE[p], q)
    expect(seulPose.map((e) => e.chemin)).toEqual(['X/Photos de pose/Après la pose - 11h00.jpg'])
    expect(planZip('X', classerPhotos([], []), (p) => NOM_PHASE[p], q)).toEqual([])
  })
})
