import { describe, expect, it } from 'vitest'
import { buildRequest, bytesToBase64, parseResponse, SCHEMA } from '../../supabase/functions/client-portal/extract'

describe('extraction IA des documents', () => {
  it('requête : image ou PDF, sans conservation chez le fournisseur', () => {
    const img = buildRequest('m', 'image/jpeg', 'AAA'), pdf = buildRequest('m', 'application/pdf', 'AAA')
    expect(img.store).toBe(false); expect(img.input[0].content[1]).toMatchObject({ type: 'input_image', image_url: 'data:image/jpeg;base64,AAA' })
    expect(pdf.input[0].content[1]).toMatchObject({ type: 'input_file', file_data: 'data:application/pdf;base64,AAA' })
    expect(SCHEMA.required).toHaveLength(Object.keys(SCHEMA.properties).length)   // mode strict : tous les champs listés
  })
  it('réponse : lit le texte JSON, ignore tout le reste', () => {
    const ok = { output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: '{"plaque":"AB-123-CD"}' }] }] }
    expect(parseResponse(ok)).toEqual({ plaque: 'AB-123-CD' })
    for (const b of [null, {}, { output: [] }, { output: [{ content: [{ type: 'output_text', text: 'pas du json' }] }] }, { output: [{ content: [{ type: 'output_text', text: '[1]' }] }] }]) expect(parseResponse(b)).toBeNull()
  })
  it('base64 par blocs (gros fichiers)', () => {
    const big = new Uint8Array(100_000).fill(65)
    expect(atob(bytesToBase64(big)).length).toBe(100_000)
  })
})
