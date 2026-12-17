import { describe, expect, it } from 'vitest'
import { documentsAllValidated, type Completude } from '../../supabase/functions/_shared/docs-verified'
import { cleanSiret, siretValide } from '../lib/siret'

const slot = (slot: string, statut: Completude['slots'][number]['statut'], photos = 1) => ({ slot, photos, statut })
const base = (statuts: Completude['slots'][number]['statut'][]): Completude => ({ recus: 5, attendus: 5, date_ok: true,
  slots: ['cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1', 'cl_bris_2', 'cl_bris_3'].map((s, i) => slot(s, statuts[i]!)) })

describe('documentsAllValidated', () => {
  it('tout est validé : oui', () => expect(documentsAllValidated(base(Array(5).fill('validee')))).toBe(true))
  it('une pièce seulement reçue : non', () => expect(documentsAllValidated(base(['validee', 'validee', 'validee', 'validee', 'recue']))).toBe(false))
  it('une pièce à refaire : non', () => expect(documentsAllValidated({ ...base(Array(5).fill('validee')), recus: 4 })).toBe(false))
  it('une photo supplémentaire non validée bloque', () => {
    const c = base(Array(5).fill('validee')); c.slots.push(slot('cl_bris_4', 'recue'))
    expect(documentsAllValidated(c)).toBe(false)
  })
  it('date du sinistre absente : non', () => expect(documentsAllValidated({ ...base(Array(5).fill('validee')), date_ok: false })).toBe(false))
  it('aucune donnée : non', () => expect(documentsAllValidated(null)).toBe(false))
})

describe('SIRET', () => {
  it('nettoie et limite à 14 chiffres', () => expect(cleanSiret('356 000 000 04816x')).toBe('35600000004816'.slice(0, 14)))
  it('clé de Luhn', () => { expect(siretValide('35600000000048')).toBe(true); expect(siretValide('35600000000049')).toBe(false); expect(siretValide('123')).toBe(false) })
})
