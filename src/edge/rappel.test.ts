import { describe, expect, it } from 'vitest'
import { CRENEAUX, mailConfirmation, mailRappel, parisVersDate, quandFr, rappelUtile, validerQuand } from '../../supabase/functions/_shared/rappel-temps'
import { bureauSeulement } from '../../supabase/functions/relance-lien/lib'
import { numeroExterne, texteAppel } from '../../supabase/functions/ringover/lib'

describe('rappels', () => {
  it('heure de Paris → instant, été comme hiver', () => {
    expect(parisVersDate('2026-11-25', '14:30')!.toISOString()).toBe('2026-11-25T13:30:00.000Z')
    expect(parisVersDate('2026-07-01', '09:00')!.toISOString()).toBe('2026-07-01T07:00:00.000Z')
    expect(parisVersDate('2026-13-01', '09:00')).toBeNull()
    expect(parisVersDate('2026-11-25', '25:00')).toBeNull()
  })
  it('libellé en français', () => {
    const now = new Date('2026-11-24T10:00:00Z')
    expect(quandFr(new Date('2026-11-24T13:30:00Z'), now)).toBe('aujourd’hui à 14 h 30')
    expect(quandFr(new Date('2026-11-25T08:00:00Z'), now)).toBe('demain à 9 h')
    expect(quandFr(new Date('2026-11-27T08:00:00Z'))).toBe('vendredi 27 novembre à 9 h')
  })
  it('instant accepté : futur, 60 jours au plus', () => {
    const now = new Date('2026-11-24T10:00:00Z')
    expect(validerQuand('2026-11-24T10:30:00Z', now)).toBeNull()
    expect(validerQuand('2026-11-24T09:00:00Z', now)).toMatch(/à venir/)
    expect(validerQuand('2027-03-01T09:00:00Z', now)).toMatch(/60 jours/)
    expect(validerQuand(42, now)).toMatch(/jour/)
  })
  it('e-mail 15 min avant seulement si le rappel est à plus de 20 min', () => {
    const c = new Date('2026-11-24T10:00:00Z')
    expect(rappelUtile(new Date('2026-11-24T10:19:00Z'), c)).toBe(false)
    expect(rappelUtile(new Date('2026-11-24T10:20:00Z'), c)).toBe(true)
  })
  it('e-mails', () => {
    const q = new Date('2026-11-25T13:30:00Z')
    const m = mailConfirmation({ prenom: 'Léa', quand: q, telephone: '06 12 34 56 78', numero: 'EPB-12', baseUrl: 'https://x.fr' })
    expect(m.subject).toBe('Eco Habitat : nous vous appelons le mercredi 25 novembre à 14 h 30')
    expect(m.text).toContain('au 06 12 34 56 78')
    expect(mailRappel({ quand: q, baseUrl: 'https://x.fr' }).text).toContain('dans 15 minutes, à 14 h 30')
    expect(CRENEAUX[0]).toBe('09:00'); expect(CRENEAUX[CRENEAUX.length - 1]).toBe('19:00')
  })
})

describe('relances : le client seulement pour l’avis d’impôt ou l’attestation', () => {
  it('avis d’impôt et attestation reçues', () => {
    expect(bureauSeulement(['photo_plan_large', 'photo_interieur', 'declaration'])).toBe(true)
    expect(bureauSeulement(['carte_grise', 'photo_plan_large'])).toBe(false)
    expect(bureauSeulement(['attestation:refaire', 'photo_gros_plan'])).toBe(false)
    expect(bureauSeulement(['declaration'])).toBe(true)
    expect(bureauSeulement(['date_sinistre', 'photo_interieur'])).toBe(true)
    expect(bureauSeulement([])).toBe(false)
  })
})

describe('ringover : appels dans la messagerie', () => {
  it('numéro du client', () => {
    expect(numeroExterne({ contact_number: '33612345678' })).toBe('33612345678')
    expect(numeroExterne({ direction: 'out', to_number: 33612345678 })).toBe('33612345678')
    expect(numeroExterne({ direction: 'in', from_number: '+33 6 12 34 56 78' })).toBe('33612345678')
    expect(numeroExterne({})).toBeNull()
  })
  it('texte du message', () => {
    expect(texteAppel({ id: '1', le: '', sens: 'entrant', etat: 'Décroché', decroche: true, duree: 192, par: 'Yanis', enregistrement: 'https://cdn.ringover.com/r', messagerie: null }))
      .toBe('📲 Appel reçu du client · Décroché · 3 min 12 s · par Yanis\nEnregistrement ci-dessous.')
  })
})

import { texteChangement } from '../../supabase/functions/_shared/etapes'
describe('changements notifiés', () => {
  it('texte', () => {
    expect(texteChangement({ quoi: 'etape', avant: 'attente_documents', apres: 'attente_verif_rg' })).toBe('Étape : Attente documents → À envoyer à Réseau Glace')
    expect(texteChangement({ quoi: 'statut', avant: 'Planifié', apres: 'Posé' })).toBe('Statut : Planifié → Posé')
  })
})

import { resumeEvenements } from '../../supabase/functions/_shared/etapes'
describe('notification de tout', () => {
  it('série de photos regroupée, type prioritaire', () => {
    const r = resumeEvenements([{ quoi: 'photo', avant: 'client', apres: 'Plan large (client)' }, { quoi: 'photo', avant: 'client', apres: 'Intérieur (client)' }, { quoi: 'document', avant: null, apres: 'carte_grise_client' }])
    expect(r).toEqual({ type: 'piece', texte: 'Avis d’impôt reçue.\n2 photos envoyées par le client : Plan large (client), Intérieur (client).' })
    expect(resumeEvenements([{ quoi: 'message', avant: 'Noam', apres: 'Client absent le matin' }]).texte).toBe('Message de Noam : « Client absent le matin »')
  })
})

// 12/12/2026 : rappel « sans prévenir le client » et rappel de lead
describe('rappel : prévenir ou non le client', () => {
  it('confirmation d’un lead : pas de promesse d’e-mail 15 minutes avant', () => {
    const quand = new Date('2026-12-14T09:00:00Z')
    expect(mailConfirmation({ prenom: 'Léa', quand, baseUrl: 'https://x.fr' }).text).toContain('15 minutes avant')
    expect(mailConfirmation({ prenom: 'Léa', quand, baseUrl: 'https://x.fr', sansRappelAvant: true }).text).not.toContain('minutes avant')
  })
})
