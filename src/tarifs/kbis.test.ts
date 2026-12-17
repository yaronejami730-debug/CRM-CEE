import { describe, expect, it } from 'vitest'
import { buildKbisRequest, nettoyerKbis, parseKbisRequest } from '../../supabase/functions/kbis-extract/lib'

describe('lecture du Kbis', () => {
  it('nettoie SIREN / SIRET / noms', () => {
    const k = nettoyerKbis({ raison_sociale: ' VITRAGE  EXPRESS 92 ', siren: '812 345 678', siret: '812 345 678 00019', dirigeant_prenom: 'JEAN-MARC', dirigeant_nom: 'DUPONT', code_postal: '92100', date_immatriculation: '2019-04-02' })!
    expect(k.raison_sociale).toBe('VITRAGE EXPRESS 92'); expect(k.siren).toBe('812345678'); expect(k.siret).toBe('81234567800019')
    expect(k.dirigeant_prenom).toBe('Jean-Marc'); expect(k.dirigeant_nom).toBe('Dupont'); expect(k.code_postal).toBe('92100')
  })
  it('SIRET incohérent avec le SIREN : écarté', () => expect(nettoyerKbis({ siren: '812345678', siret: '99999999900019', raison_sociale: 'X' })!.siret).toBeNull())
  it('rien de lu : null', () => { expect(nettoyerKbis({ siren: 'abc' })).toBeNull(); expect(nettoyerKbis(null)).toBeNull() })
  it('requête : formats acceptés seulement', () => {
    expect(parseKbisRequest(JSON.stringify({ mime: 'application/pdf', data: 'QUJD' })).ok).toBe(true)
    expect(parseKbisRequest(JSON.stringify({ mime: 'text/plain', data: 'QUJD' })).ok).toBe(false)
    expect(parseKbisRequest('{').ok).toBe(false)
  })
  it('PDF envoyé en input_file, photo en input_image, schéma strict', () => {
    const p = buildKbisRequest('m', 'application/pdf', 'QUJD') as { input: { content: { type: string }[] }[]; text: { format: { strict: boolean } } }
    expect(p.input[0]!.content[1]!.type).toBe('input_file'); expect(p.text.format.strict).toBe(true)
    expect((buildKbisRequest('m', 'image/png', 'QUJD') as { input: { content: { type: string }[] }[] }).input[0]!.content[1]!.type).toBe('input_image')
  })
})
