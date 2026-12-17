import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { kindFor, mapGraphLead, parseWebhook, verifySignature } from '../../supabase/functions/meta-leads/lib'

const SECRET = 'app-secret-de-test'
const sign = (raw: string, s = SECRET) => 'sha256=' + createHmac('sha256', s).update(raw).digest('hex')

describe('webhook Meta : signature', () => {
  const raw = JSON.stringify({ object: 'page', entry: [] })
  it('accepte une signature valide', async () => { expect(await verifySignature(raw, sign(raw), SECRET)).toBe(true) })
  it('refuse : mauvais secret, corps modifié, en-tête absent ou mal formé, secret vide', async () => {
    expect(await verifySignature(raw, sign(raw, 'autre'), SECRET)).toBe(false)
    expect(await verifySignature(raw + ' ', sign(raw), SECRET)).toBe(false)
    expect(await verifySignature(raw, null, SECRET)).toBe(false)
    expect(await verifySignature(raw, 'md5=abc', SECRET)).toBe(false)
    expect(await verifySignature(raw, sign(raw, ''), '')).toBe(false)
    expect(await verifySignature(raw, 'sha256=' + 'a'.repeat(10), SECRET)).toBe(false)
  })
})

describe('webhook Meta : lecture de l\'évènement', () => {
  it('extrait les leads annoncés', () => {
    const body = { object: 'page', entry: [{ changes: [{ field: 'leadgen', value: { leadgen_id: '444444444444', form_id: '9988', page_id: '77' } }, { field: 'feed', value: { leadgen_id: '1' } }] }] }
    expect(parseWebhook(body)).toEqual([{ leadgen_id: '444444444444', form_id: '9988', page_id: '77' }])
  })
  it('ignore tout ce qui n\'est pas un lead de page ; refuse un identifiant qui ne serait pas numérique (il finit dans une URL)', () => {
    expect(parseWebhook({ object: 'user', entry: [] })).toEqual([])
    expect(parseWebhook(null)).toEqual([])
    expect(parseWebhook({ object: 'page', entry: [{ changes: [{ field: 'leadgen', value: { leadgen_id: '../../etc/passwd' } }, { field: 'leadgen', value: { leadgen_id: '1?x=y' } }] }] })).toEqual([])
  })
})

describe('lead Meta → lead de l\'application', () => {
  const g = { id: '444444444444', created_time: '2026-10-11T10:30:00+0000', ad_name: 'Visuel été', adset_name: 'IDF 25-55', campaign_name: 'Pare-brise Octobre', platform: 'ig',
    field_data: [{ name: 'full_name', values: ['Léa Bernard'] }, { name: 'phone_number', values: ['+33783356489'] }, { name: 'email', values: ['lea@x.fr'] }, { name: 'city', values: ['Paris'] },
      { name: 'j_accepte_d_etre_contacte_par_telephone', values: ['Oui'] }, { name: 'type_de_vehicule', values: ['SUV'] }] }
  it('avec case de consentement cochée : consentement daté, preuve (formulaire, campagne, id du lead), campagne et annonce', () => {
    const m = mapGraphLead(g, 'client', 'Devis pare-brise'); expect(m.ok).toBe(true); if (!m.ok) return
    expect(m.lead).toMatchObject({ contact_nom: 'Léa Bernard', telephone: '+33783356489', campagne: 'Pare-brise Octobre', ensemble_pub: 'IDF 25-55', annonce: 'Visuel été', plateforme: 'ig', external_id: '444444444444', source: 'Meta Ads', ville: 'Paris' })
    expect(m.lead.consent_at).toBe('2026-10-11T10:30:00.000Z'); expect(m.lead.consent_proof).toContain('Devis pare-brise'); expect(m.lead.consent_proof).toContain('444444444444')
    expect(m.lead.notes).toContain('type de vehicule : SUV')
  })
  it('sans question de consentement dans le formulaire : aucun consentement (donc jamais appelé)', () => {
    const m = mapGraphLead({ ...g, field_data: g.field_data.filter((f) => !f.name.startsWith('j_accepte')) }, 'client'); expect(m.ok && m.lead.consent_at).toBeNull()
  })
  it('type de lead selon le formulaire, « client » par défaut', () => {
    expect(kindFor('12', '{"12":"partenaire"}', undefined)).toBe('partenaire'); expect(kindFor('99', '{"12":"partenaire"}', undefined)).toBe('client')
    expect(kindFor(undefined, 'pas du json', 'partenaire')).toBe('partenaire'); expect(kindFor('12', '{"12":"n-importe-quoi"}', undefined)).toBe('client')
  })
})
