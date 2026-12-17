import { describe, expect, it } from 'vitest'
import { parseRequete } from '../../supabase/functions/saisie-dossier/lib'

describe('saisie : moteur de rendez-vous (10/12/2026)', () => {
  const base = { action: 'rdv', token: 't'.repeat(40), session: 's'.repeat(40), id: '11111111-1111-4111-8111-111111111111' }
  const cr = '22222222-2222-4222-8222-222222222222'
  it('opérations connues seulement ; la saisie peut confirmer un créneau', () => {
    expect(parseRequete(JSON.stringify({ ...base, op: 'voir' })).ok).toBe(true)
    expect(parseRequete(JSON.stringify({ ...base, op: 'relancer' })).ok).toBe(true)
    expect(parseRequete(JSON.stringify({ ...base, op: 'confirmer', creneau: cr })).ok).toBe(true)
    expect(parseRequete(JSON.stringify({ ...base, op: 'confirmer' })).ok).toBe(false)
    expect(parseRequete(JSON.stringify({ ...base, op: 'supprimer' })).ok).toBe(false)
  })
  it('souhaits : jour + matin / après-midi / HH:MM ; les invalides sont écartés', () => {
    const r = parseRequete(JSON.stringify({ ...base, op: 'lancer', souhaits: [{ date: '2026-12-15', moment: 'matin' }, { date: '2026-12-16', moment: '10:00' }, { date: 'demain', moment: 'matin' }, { date: '2026-12-17', moment: 'soir' }] }))
    expect(r.ok && r.req.action === 'rdv' && r.req.souhaits).toEqual([{ date: '2026-12-15', moment: 'matin' }, { date: '2026-12-16', moment: '10:00' }])
    expect(parseRequete(JSON.stringify({ ...base, op: 'lancer', souhaits: [] })).ok).toBe(false)
  })
  it('créneau : identifiant obligatoire ; réponse de la cliente oui / non', () => {
    expect(parseRequete(JSON.stringify({ ...base, op: 'client', creneau: 'x' })).ok).toBe(false)
    const r = parseRequete(JSON.stringify({ ...base, op: 'client', creneau: cr, ok: false }))
    expect(r.ok && r.req.action === 'rdv' && r.req.ok).toBe(false)
    expect(parseRequete(JSON.stringify({ ...base, op: 'ajouter', date: '2026-12-15', heure: '09:30' })).ok).toBe(true)
    expect(parseRequete(JSON.stringify({ ...base, op: 'ajouter', date: '2026-12-15', heure: '9h' })).ok).toBe(false)
  })
})
