import { describe, expect, it } from 'vitest'
import { MAX_DEFAUTS, NOM_PHASE, PHASES, blocageTech, estHorodatee, estPhase, horodatageValide, lireNoteDefauts, parseRequete, jetonHorodatage, lireDemandees, phasesFaites, phasesRequises, refLisible } from '../../supabase/functions/technicien/lib'

const S = 'secret-de-test', D = '11111111-2222-3333-4444-555555555555'
describe('photos du technicien : horodatage signé (phase 2)', () => {
  it('accepte une photo prise après le jeton, dans les 20 minutes', async () => {
    const t = '2026-11-28T20:00:00.000Z', sig = await jetonHorodatage(S, D, 'avant', t)
    expect(await horodatageValide(S, D, 'avant', t, sig, '2026-11-28T20:01:30.000Z', Date.parse('2026-11-28T20:02:00Z'))).toBe(true)
  })
  it('refuse un jeton trafiqué, une autre phase, un autre dossier, une photo trop vieille ou dans le futur', async () => {
    const t = '2026-11-28T20:00:00.000Z', sig = await jetonHorodatage(S, D, 'avant', t), now = Date.parse('2026-11-28T20:02:00Z')
    expect(await horodatageValide(S, D, 'avant', t, sig.slice(0, -1) + 'A', '2026-11-28T20:01:00Z', now)).toBe(false)
    expect(await horodatageValide(S, D, 'apres', t, sig, '2026-11-28T20:01:00Z', now)).toBe(false)
    expect(await horodatageValide(S, '99999999-2222-3333-4444-555555555555', 'avant', t, sig, '2026-11-28T20:01:00Z', now)).toBe(false)
    // 10/12/2026 (audit) : prise à 20 h 01, envoyée à 20 h 30 (réseau revenu) → acceptée ; prise 25 min après le jeton → refusée ; envoi après 6 h → refusé
    expect(await horodatageValide(S, D, 'avant', t, sig, '2026-11-28T20:01:00Z', Date.parse('2026-11-28T20:30:00Z'))).toBe(true)
    expect(await horodatageValide(S, D, 'avant', t, sig, '2026-11-28T20:25:00Z', Date.parse('2026-11-28T20:30:00Z'))).toBe(false)
    expect(await horodatageValide(S, D, 'avant', t, sig, '2026-11-28T20:01:00Z', Date.parse('2026-11-29T02:30:00Z'))).toBe(false)
    expect(await horodatageValide(S, D, 'avant', t, sig, '2026-11-28T19:50:00Z', now)).toBe(false)
    expect(await horodatageValide(S, D, 'avant', t, sig, '2026-11-28T20:10:00Z', now)).toBe(false)
  })
  it('référence lisible stable, sans caractères ambigus', () => {
    const r = refLisible('a3f09c1e5b7d2468ffee0011aa22bb33')
    expect(r).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/)
    expect(refLisible('a3f09c1e5b7d2468ffee0011aa22bb33')).toBe(r)
  })
})
describe('photos du constat', () => {
  it('une photo du client remplace celle du technicien (constat seulement)', () => {
    const f = phasesFaites(['avant'], ['cl_bris_2', 'cl_bris_1'])
    expect([...f].sort()).toEqual(['avant', 'constat_impact', 'constat_plaque'])
    expect(f.has('constat_compteur')).toBe(false)
  })

  it('photos redemandées par le bureau (SQL 132) : seulement celles-là, même si le client les a envoyées', () => {
    expect(phasesRequises(null, ['constat_impact'])).toEqual(['constat_impact', 'avant', 'pendant', 'apres'])
    expect(phasesRequises('non', [])).toEqual(['avant', 'pendant', 'apres'])
    expect(phasesRequises(null, null)).toEqual(['constat_impact', 'constat_compteur', 'constat_plaque', 'avant', 'pendant', 'apres'])
    const f = phasesFaites([], ['cl_bris_2', 'cl_bris_1'], ['constat_impact'])
    expect(f.has('constat_impact')).toBe(false)
    expect(f.has('constat_plaque')).toBe(true)
    expect(lireDemandees(['constat_plaque', 'pirate', 'constat_impact'])).toEqual(['constat_impact', 'constat_plaque'])
    expect(lireDemandees('x')).toBeNull()
  })

  it('après la pose ou annulé : plus d’action technicien (30/11/2026)', () => {
    expect(blocageTech({ statut: 'Planifié', etape_bureau: 'attente_facturation' })).toMatch(/déjà faite/)
    expect(blocageTech({ statut: 'Posé' })).toMatch(/déjà faite/)
    expect(blocageTech({ statut: 'Planifié', tech_done_at: '2026-11-27T10:00:00Z' })).toMatch(/déjà faite/)
    expect(blocageTech({ statut: 'Annulé' })).toMatch(/annulé/)
    expect(blocageTech({ statut: 'Planifié', etape_bureau: 'intervention_planifiee' })).toBeNull()
  })

  it('défauts déjà présents (SQL 159) : horodatés, facultatifs, jamais exigés', () => {
    expect(estPhase('defauts')).toBe(true)
    expect(PHASES).toContain('defauts')
    expect(estHorodatee('defauts')).toBe(true)
    expect(estHorodatee('constat_impact')).toBe(false)
    expect(estHorodatee('pieces')).toBe(false)
    expect(NOM_PHASE.defauts).toMatch(/Défaut/)
    expect(MAX_DEFAUTS).toBe(6)
    // jamais exigés pour terminer la pose, quel que soit le réglage
    for (const v of [null, 'oui', 'non'] as const) for (const dem of [null, [], ['constat_impact']]) expect(phasesRequises(v, dem)).not.toContain('defauts')
    // une photo de défaut ne compte pas comme une photo de la pose
    expect(phasesFaites(['defauts'], [], null).has('avant')).toBe(false)
    expect(lireNoteDefauts('  rayure   portière\narrière ')).toBe('rayure portière arrière')
    expect(lireNoteDefauts('   ')).toBeNull()
    expect(lireNoteDefauts(42)).toBeNull()
    expect(lireNoteDefauts('x'.repeat(500))).toHaveLength(300)
    const T = 'a'.repeat(43), ID = '11111111-2222-4333-8444-555555555555'
    expect(parseRequete(JSON.stringify({ token: T, session: 's', action: 'defauts', id: ID, note: ' bosse aile ' }))).toMatchObject({ ok: true, req: { action: 'defauts', id: ID, note: 'bosse aile' } })
    expect(parseRequete(JSON.stringify({ token: T, session: 's', action: 'defauts', id: ID }))).toMatchObject({ ok: true, req: { action: 'defauts', note: null } })
    expect(parseRequete(JSON.stringify({ token: T, session: 's', action: 'defauts', id: 'x' })).ok).toBe(false)
  })
})
