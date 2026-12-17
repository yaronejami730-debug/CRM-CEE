import { afterEach, describe, expect, it, vi } from 'vitest'
import { rechercherSocietes } from './siret'

afterEach(() => vi.unstubAllGlobals())
const reponse = (results: unknown[]) => vi.fn(async () => ({ ok: true, json: async () => ({ results }) }) as Response)
describe('autocomplétion des sociétés', () => {
  it('moins de 3 caractères : aucune requête', async () => {
    const f = reponse([]); vi.stubGlobal('fetch', f)
    expect(await rechercherSocietes('ab')).toEqual([]); expect(f).not.toHaveBeenCalled()
  })
  it('renvoie société, SIRET du siège, code postal et ville ; ignore les résultats sans SIRET', async () => {
    const f = reponse([
      { nom_complet: 'DUPONT VITRAGE', siege: { siret: '12345678901234', code_postal: '75011', libelle_commune: 'PARIS' } },
      { nom_complet: 'SANS SIRET', siege: {} }, { siege: { siret: '99999999999999' } }])
    vi.stubGlobal('fetch', f)
    expect(await rechercherSocietes('dupont vitrage')).toEqual([{ siret: '12345678901234', societe: 'DUPONT VITRAGE', code_postal: '75011', ville: 'PARIS' }])
    expect(String((f.mock.calls[0] as unknown[])[0])).toContain('q=dupont%20vitrage')
  })
  it('service indisponible : erreur levée (le formulaire reste utilisable)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false }) as Response))
    await expect(rechercherSocietes('dupont')).rejects.toThrow('Service indisponible')
  })
})
