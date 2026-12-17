import { describe, expect, it } from 'vitest'
import { versLead } from '../../supabase/functions/leads-pub/lib'
import { plaqueSaisie } from '../../supabase/functions/saisie-dossier/lib'

describe('leads des pubs', () => {
  it('Google Ads (webhook formulaire)', () => {
    const r = versLead({ lead_id: 'abc', google_key: 'x', campaign_id: 12, is_test: true, user_column_data: [
      { column_id: 'FULL_NAME', string_value: 'Marie Dupont' }, { column_id: 'PHONE_NUMBER', string_value: '+33612345678' },
      { column_id: 'EMAIL', string_value: 'Marie@Ex.fr' }, { column_id: 'QUESTION_1', column_name: 'Plaque d’immatriculation', string_value: 'ab123cd' }] }, 'Google Ads')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.test).toBe(true)
    expect(r.lead).toMatchObject({ source: 'Google Ads', contact_prenom: 'Marie', contact_nom: 'Dupont', telephone: '+33612345678', email: 'marie@ex.fr', plaque: 'AB-123-CD', external_id: 'abc' })
  })
  it('forme simple Meta, e-mail seul', () => {
    const r = versLead({ source: 'facebook', email: 'a@b.fr', campagne: 'IDF' }, 'Publicité')
    expect(r.ok && r.lead.source).toBe('Meta Ads')
    expect(r.ok && r.lead.telephone).toBe(null)
  })
  it('field_data Meta', () => {
    const r = versLead({ field_data: [{ name: 'phone_number', values: ['0611223344'] }, { name: 'immatriculation', values: ['GH 482 KL'] }] }, 'Meta Ads')
    expect(r.ok && r.lead.plaque).toBe('GH-482-KL')
  })
  it('refuse sans contact', () => { expect(versLead({ nom: 'X' }, 'Publicité').ok).toBe(false) })
  it('plaque du formulaire', () => { expect(plaqueSaisie(' ab-123 cd ')).toBe('AB-123-CD'); expect(plaqueSaisie('')).toBe(null) })
})
