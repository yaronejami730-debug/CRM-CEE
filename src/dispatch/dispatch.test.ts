import { describe, expect, it } from 'vitest'
import { flowChip } from './flow'
import { calibreurMessage, mailLink, smsLink, techMessage, waLink } from './messages'
import type { Dossier } from '../dossiers/types'

const base = { id: 'd1', plaque: 'AB-123-CD', vin: 'VF1RFB00X56789012', marque: 'Renault', modele: 'Clio', equipements: { camera_adas: 'oui' }, calibrage_requis: false,
  date_intervention: '2026-10-12', creneau: 'Matin', client_telephone: '0612345678', client_adresse: '1 rue Secrète', franchise: 150,
  sent_to_tech_at: null, tech_seen_at: null, tech_done_at: null, sent_to_calibreur_at: null } as unknown as Dossier
const d = (o: Partial<Dossier>) => ({ ...base, ...o }) as Dossier

describe('parcours du dossier', () => {
  it('puces côté admin : non envoyé → envoyé → en cours → terminé → envoyé au calibreur', () => {
    expect(flowChip(d({}), true)?.label).toBe('Non envoyé')
    expect(flowChip(d({ sent_to_tech_at: 'x' }), true)?.label).toBe('Envoyé · pas ouvert')
    expect(flowChip(d({ sent_to_tech_at: 'x', tech_seen_at: 'y' }), true)?.label).toBe('Technicien : en cours')
    expect(flowChip(d({ tech_done_at: 'z' }), true)).toEqual({ label: 'Terminé · à envoyer au calibreur', tone: 'orange' })
    expect(flowChip(d({ tech_done_at: 'z', sent_to_calibreur_at: 'w' }), true)?.label).toBe('Envoyé au calibreur')
  })
  it('côté technicien : « Nouveau » tant que non ouvert, puis rien, puis « Terminé »', () => {
    expect(flowChip(d({ sent_to_tech_at: 'x' }), false)?.label).toBe('Nouveau')
    expect(flowChip(d({ sent_to_tech_at: 'x', tech_seen_at: 'y' }), false)).toBeNull()
    expect(flowChip(d({ tech_done_at: 'z' }), false)?.label).toBe('Terminé ✓')
  })
  it('sans calibrage : terminé = fin du parcours (pas de relance calibreur)', () => {
    expect(flowChip(d({ equipements: {}, tech_done_at: 'z' } as Partial<Dossier>), true)).toEqual({ label: 'Terminé ✓', tone: 'green' })
  })
})

describe('messages d\'envoi', () => {
  it('le message technicien ne contient ni téléphone, ni adresse, ni montant', () => {
    const m = techMessage(d({}), 'Karim', 'https://app.test/dossiers/d1')
    expect(m).toContain('AB-123-CD'); expect(m).toContain('https://app.test/dossiers/d1')
    for (const secret of ['0612345678', 'rue Secrète', '150']) expect(m).not.toContain(secret)
  })
  it('le message calibreur donne VIN, équipements, lien et échéance', () => {
    const m = calibreurMessage(d({}), null, 'https://x/y', new Date('2026-10-15T10:00:00Z'))
    expect(m).toContain('VF1RFB00X56789012'); expect(m).toContain('Caméra ADAS'); expect(m).toContain('https://x/y'); expect(m).toContain('valable jusqu')
    expect(m).not.toContain('0612345678')
  })
  it('liens : WhatsApp (0X → 33X), SMS, email encodés', () => {
    expect(waLink('06 12 34 56 78', 'a b')).toBe('https://wa.me/33612345678?text=a%20b')
    expect(waLink('+33 6 12 34 56 78', 'x')).toBe('https://wa.me/33612345678?text=x')
    expect(smsLink('0612345678', 'é&')).toBe('sms:0612345678?&body=%C3%A9%26')
    expect(mailLink('a@b.fr', 'S ujet', 'c\nd')).toBe('mailto:a@b.fr?subject=S%20ujet&body=c%0Ad')
  })
})
