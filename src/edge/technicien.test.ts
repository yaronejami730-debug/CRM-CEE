import { describe, expect, it } from 'vitest'
import { creerSession, parseRequete, quandFr, sessionValide, smsTechnicien, texteNouvelle, validerCreneaux } from '../../supabase/functions/technicien/lib'
import { resumeEvenements, texteChangement } from '../../supabase/functions/_shared/etapes'

// Web app du technicien (25/11/2026, SQL 92)
const NOW = new Date('2026-11-25T10:00:00Z')
const T = 'a'.repeat(43), ID = '11111111-2222-4333-8444-555555555555'
const req = (o: Record<string, unknown>) => parseRequete(JSON.stringify({ token: T, session: 's', ...o }), NOW)

describe('technicien', () => {
  it('1 à 3 créneaux différents, à venir, triés', () => {
    const c = ['2026-11-27T09:00:00Z', '2026-11-26T09:00:00Z', '2026-11-26T09:00:00Z', '2026-11-28T14:00:00Z']
    const v = validerCreneaux(c, NOW)
    expect(v.ok && v.creneaux.map((d) => d.toISOString())).toEqual(['2026-11-26T09:00:00.000Z', '2026-11-27T09:00:00.000Z', '2026-11-28T14:00:00.000Z'])
    expect(validerCreneaux([], NOW)).toMatchObject({ ok: false, error: expect.stringMatching(/au moins une/) })
    expect(validerCreneaux(['2026-11-26T09:00:00Z'], NOW).ok).toBe(true)
    expect(validerCreneaux([...c, '2026-11-29T09:00:00Z'], NOW)).toMatchObject({ ok: false, error: expect.stringMatching(/3 créneaux au plus/) })
    expect(validerCreneaux(['2026-11-25T10:10:00Z', ...c], NOW)).toMatchObject({ ok: false })   // déjà (presque) passé
    expect(req({ action: 'creneaux', id: ID, creneaux: c })).toMatchObject({ ok: true, req: { action: 'creneaux', id: ID } })
  })
  it('requêtes : lien, code à 4 chiffres, identifiants', () => {
    expect(parseRequete(JSON.stringify({ token: 'court', action: 'info' })).ok).toBe(false)
    expect(req({ action: 'login', code: '12a4' }).ok).toBe(false)
    expect(req({ action: 'login', code: '0042' })).toMatchObject({ ok: true })
    expect(req({ action: 'fiche', id: 'x' }).ok).toBe(false)
    expect(req({ action: 'photo', id: ID, photo: ID })).toMatchObject({ ok: true })
    expect(req({ action: 'abonner', sub: { endpoint: 'https://evil.example.com/x', keys: { p256dh: 'a'.repeat(60), auth: 'b'.repeat(20) } } }).ok).toBe(false)
  })
  it('session : liée au technicien et au lien ; un nouveau lien la ferme', async () => {
    const { session } = await creerSession('sec', 'c1', 'h1')
    expect(await sessionValide('sec', 'c1', 'h1', session)).toBe(true)
    expect(await sessionValide('sec', 'c2', 'h1', session)).toBe(false)
    expect(await sessionValide('sec', 'c1', 'h2', session)).toBe(false)
  })
  it('textes', () => {
    expect(quandFr(new Date('2026-12-02T08:30:00Z'))).toBe('mercredi 2 décembre à 9 h 30')
    expect(texteNouvelle({ client: 'Léa Durand', ville: 'Meaux', vitrage: 'pare_brise' }).corps).toBe('Léa Durand · Meaux · pare-brise\nProposez vos disponibilités (jusqu’à 3 dates).')
    expect(smsTechnicien('lien', { lien: 'https://x/tech/a/', code: '0042' })).toContain('code 0042')
    expect(texteChangement({ quoi: 'creneaux', avant: 'PB Services', apres: 'mardi 1 décembre à 9 h' })).toMatch(/^PB Services propose : mardi/)
    expect(resumeEvenements([{ quoi: 'photo_tech', avant: 'PB Services', apres: 'Avant' }]).type).toBe('technicien')
  })
})
