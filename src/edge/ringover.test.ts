import { describe, expect, it } from 'vitest'
import { contactRingover, e164, fenetres, fusionner, porteNumero, resumeAppel } from '../../supabase/functions/ringover/lib'

describe('Ringover', () => {
  it('numéro au format Ringover', () => {
    expect(e164('06 12 34 56 78')).toBe('33612345678')
    expect(e164('+33 6 12 34 56 78')).toBe('33612345678')
    expect(e164('0033612345678')).toBe('33612345678')
    expect(e164('abc')).toBeNull()
    expect(e164('')).toBeNull()
  })
  it('contact : nom, numéro entier, partagé, numéro du dossier en société', () => {
    const c = contactRingover({ numero: 'D-26-0035', client_prenom: ' Sophie ', client_nom: 'Martin' }, '33612345678')
    expect(c).toEqual({ firstname: 'Sophie', lastname: 'Martin', company: 'Eco Habitat · D-26-0035', is_shared: true, numbers: [{ number: 33612345678, type: 'mobile' }] })
    expect(contactRingover({ numero: null, client_prenom: null, client_nom: null }, '33612345678').firstname).toBe('Client')
  })
  it('reconnaît un contact qui porte déjà le numéro', () => {
    expect(porteNumero({ numbers: [{ number: 33612345678 }] }, '33612345678')).toBe(true)
    expect(porteNumero({ numbers: [{ number: '+33612345678' }] }, '33612345678')).toBe(true)
    expect(porteNumero({ numbers: [{ number: 33699999999 }] }, '33612345678')).toBe(false)
    expect(porteNumero({}, '33612345678')).toBe(false)
  })
  it('fenêtres de 15 jours, bornées par le début', () => {
    const now = new Date('2026-11-24T12:00:00Z')
    const f = fenetres(now, new Date('2026-11-01T00:00:00Z'))
    expect(f).toHaveLength(2)
    expect(f[1].start_date).toBe('2026-11-01T00:00:00.000Z')
    for (const x of f) expect(new Date(x.end_date).getTime() - new Date(x.start_date).getTime()).toBeLessThanOrEqual(15 * 86400_000)
    expect(fenetres(now, new Date('2020-01-01T00:00:00Z'))).toHaveLength(4)
  })
  it('appel : sens, état en français, lien d’enregistrement limité à Ringover', () => {
    const a = resumeAppel({ cdr_id: 7, direction: 'in', is_answered: true, last_state: 'ANSWERED', start_time: '2026-11-24T16:24:00Z', incall_duration: 98, record: 'https://cdn.ringover.com/records/1/a.mp3', user: { concat_name: 'Paul D' } })
    expect(a).toMatchObject({ id: '7', sens: 'entrant', etat: 'Décroché', decroche: true, duree: 98, par: 'Paul D', enregistrement: 'https://cdn.ringover.com/records/1/a.mp3' })
    expect(resumeAppel({ start_time: '2026-11-24T16:24:00Z', record: 'https://ailleurs.example/a.mp3', direction: 'out', last_state: 'CANCELLED' })).toMatchObject({ sens: 'sortant', etat: 'Annulé', enregistrement: null })
    expect(resumeAppel({})).toBeNull()
  })
  it('fusion : sans doublon, le plus récent d’abord', () => {
    const l = fusionner([[{ cdr_id: 1, start_time: '2026-11-20T10:00:00Z' }], [{ cdr_id: 2, start_time: '2026-11-22T10:00:00Z' }, { cdr_id: 1, start_time: '2026-11-20T10:00:00Z' }]])
    expect(l.map((x) => x.id)).toEqual(['2', '1'])
  })
})
