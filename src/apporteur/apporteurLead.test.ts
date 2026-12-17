import { describe, expect, it } from 'vitest'
import { apporteurNom, isFrenchPhone, parseRequest, uploadAllowed, UPLOAD_WINDOW_MS } from '../../supabase/functions/apporteur-lead/lib'

const TOKEN = 'a'.repeat(43)

describe('apporteur-lead : requêtes', () => {
  it('refuse un jeton mal formé', () => {
    expect(parseRequest(JSON.stringify({ action: 'info', token: 'court' }))).toEqual({ ok: false, error: 'Lien invalide.' })
  })
  it('accepte « info »', () => {
    expect(parseRequest(JSON.stringify({ action: 'info', token: TOKEN }))).toEqual({ ok: true, req: { action: 'info', token: TOKEN } })
  })
  it('crée un client avec identité et téléphone français', () => {
    const r = parseRequest(JSON.stringify({ action: 'create', token: TOKEN, prenom: ' Yann ', nom: 'Voisin', telephone: '06 12 34 56 78', email: 'Yan@Example.com', adresse: ' 12 rue  des Lilas\n75015 Paris ' }))
    expect(r).toEqual({ ok: true, req: { action: 'create', token: TOKEN, robot: false, client: { prenom: 'Yann', nom: 'Voisin', telephone: '06 12 34 56 78', email: 'yan@example.com', adresse: '12 rue des Lilas 75015 Paris', lat: null, lon: null, insee: null, commune: null } } })
    const g = parseRequest(JSON.stringify({ action: 'create', token: TOKEN, prenom: 'A', nom: 'B', telephone: '0612345678', adresse: '12 rue des Lilas 75015 Paris', lat: 48.84, lon: 2.29, insee: '75115', commune: 'Paris' }))
    expect(g).toMatchObject({ ok: true, req: { client: { lat: 48.84, lon: 2.29, insee: '75115', commune: 'Paris' } } })
    const h = parseRequest(JSON.stringify({ action: 'create', token: TOKEN, prenom: 'A', nom: 'B', telephone: '0612345678', adresse: '12 rue des Lilas 75015 Paris', lat: 0, lon: 2.29, insee: 'xx', commune: 'Paris' }))
    expect(h).toMatchObject({ ok: true, req: { client: { lat: null, lon: null, insee: null, commune: null } } })
  })
  it('exige prénom, nom, un vrai numéro et l’adresse d’intervention', () => {
    expect(parseRequest(JSON.stringify({ action: 'create', token: TOKEN, prenom: '', nom: 'X', telephone: '0612345678' }))).toMatchObject({ ok: false })
    expect(parseRequest(JSON.stringify({ action: 'create', token: TOKEN, prenom: 'A', nom: 'B', telephone: '12345' }))).toEqual({ ok: false, error: 'Numéro de téléphone invalide.' })
    expect(parseRequest(JSON.stringify({ action: 'create', token: TOKEN, prenom: 'A', nom: 'B', telephone: '0612345678', email: 'pas-un-mail', adresse: '1 rue Longue 75001 Paris' }))).toEqual({ ok: false, error: 'Adresse e-mail invalide.' })
    expect(parseRequest(JSON.stringify({ action: 'create', token: TOKEN, prenom: 'A', nom: 'B', telephone: '0612345678' }))).toEqual({ ok: false, error: 'Indiquez l’adresse d’intervention (rue, code postal, ville).' })
  })
  it('un leurre rempli passe pour un robot (la fonction fera semblant)', () => {
    const r = parseRequest(JSON.stringify({ action: 'create', token: TOKEN, website: 'spam', prenom: '', nom: '', telephone: '' }))
    expect(r).toMatchObject({ ok: true, req: { robot: true } })
  })
})

describe('apporteur-lead : règles', () => {
  it('reconnaît les numéros français', () => {
    expect(isFrenchPhone('06 12 34 56 78')).toBe(true)
    expect(isFrenchPhone('+33 6 12 34 56 78')).toBe(true)
    expect(isFrenchPhone('0033612345678')).toBe(true)
    expect(isFrenchPhone('0012345678')).toBe(false)
    expect(isFrenchPhone('612345678')).toBe(false)
  })
  it('nomme l’apporteur par sa société, sinon prénom + nom', () => {
    expect(apporteurNom({ prenom: 'Yann', nom: 'Voisin', entreprise: null })).toBe('Yann Voisin')
    expect(apporteurNom({ prenom: 'Noam', nom: 'B.', entreprise: 'Eco Habitat' })).toBe('Eco Habitat')
  })
  it('n’accepte une pièce que sur un dossier de cet apporteur, créé il y a moins de deux heures', () => {
    const now = Date.parse('2026-11-02T12:00:00Z')
    const d = { apporteur_contact_id: 'c1', created_at: '2026-11-02T11:00:00Z' }
    expect(uploadAllowed(d, 'c1', now)).toBe(true)
    expect(uploadAllowed(d, 'c2', now)).toBe(false)
    expect(uploadAllowed({ ...d, created_at: new Date(now - UPLOAD_WINDOW_MS - 1000).toISOString() }, 'c1', now)).toBe(false)
    expect(uploadAllowed({ apporteur_contact_id: null, created_at: d.created_at }, 'c1', now)).toBe(false)
  })
})
