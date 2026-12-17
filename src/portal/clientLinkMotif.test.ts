import { describe, expect, it } from 'vitest'
import { buildEmail, parseSend } from '../../supabase/functions/send-client-link/lib'

const U = '11111111-2222-3333-4444-555555555555'
const base = { link: 'https://crm-eco-cee.vercel.app/c/abc', expires: new Date('2026-11-10T10:00:00Z'), baseUrl: 'https://crm-eco-cee.vercel.app', prenom: 'Sophie' }
describe('send-client-link : motif', () => {
  it('sans motif : envoi normal inchangé', () => {
    const r = parseSend({ dossier_id: U }); expect(r.ok && r.req.motif).toBeUndefined()
    const m = buildEmail(base); expect(m.subject).toBe('Eco Habitat : vos documents à fournir'); expect(m.text).toContain('1. Votre avis d’impôt')
  })
  it('motif accepté : email_modifie, document, refaire ; autre refusé ; message limité à 300', () => {
    for (const motif of ['email_modifie', 'document', 'refaire']) expect(parseSend({ dossier_id: U, motif }).ok).toBe(true)
    expect(parseSend({ dossier_id: U, motif: 'autre' }).ok).toBe(false)
    expect(parseSend({ dossier_id: U, motif: 'refaire', message: 'x'.repeat(301) }).ok).toBe(false)
    const r = parseSend({ dossier_id: U, motif: 'document', message: '  permis  ' }); expect(r.ok && r.req.message).toBe('permis')
  })
  it('e-mail modifié : « a bien été prise en compte » + lien du portail, sans liste de documents', () => {
    const m = buildEmail({ ...base, motif: 'email_modifie' })
    expect(m.subject).toBe('Eco Habitat : votre e-mail a bien été modifié')
    expect(m.text).toContain('La modification de votre e-mail a bien été prise en compte.'); expect(m.text).toContain(base.link); expect(m.text).not.toContain('1. Votre avis d’impôt')
    expect(m.html).toContain('Accéder à mon portail')
  })
  it('document demandé / photo à refaire : le message du conseiller est dans l’e-mail, échappé', () => {
    const d = buildEmail({ ...base, motif: 'document', message: 'Permis de <conduire>' })
    expect(d.subject).toBe('Eco Habitat : une pièce vous est demandée'); expect(d.text).toContain('document supplémentaire'); expect(d.text).toContain('« Permis de <conduire> »')
    expect(d.html).toContain('Permis de &lt;conduire&gt;'); expect(d.html).not.toContain('<conduire>')
    const r = buildEmail({ ...base, motif: 'refaire', message: 'Photo floue' }); expect(r.text).toContain('refaire une photo'); expect(r.text).toContain('Photo floue'); expect(r.text).toContain(base.link)
  })
})
