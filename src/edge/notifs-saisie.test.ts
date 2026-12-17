import { describe, expect, it } from 'vitest'
import {
  complet, dureeFr, enJournee, instantParis, interventionFr, jamaisAppele, notifDocsPasRecus, notifLeadsNuit, notifMessage, notifNouveauLead, notifPasAppele,
  notifRappel, nuitDe, pageListe, pasAppeleDu, photosManquantes, pieceDuChangement, piecesRecues, precomplet, prochain9h, quandFr,
} from '../../supabase/functions/_shared/notifs-saisie-texte'
import { ongletDeLUrl, selectionDeLUrl, texteSelection } from '../saisie/lienProfond'

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222'

describe('notifications de la saisie (09/12/2026) : heures de Paris', () => {
  it('journée 9 h – 21 h', () => {
    expect(enJournee(new Date('2026-12-09T08:00:00Z'))).toBe(true)    // 9 h Paris (hiver)
    expect(enJournee(new Date('2026-12-09T07:59:00Z'))).toBe(false)
    expect(enJournee(new Date('2026-12-09T19:59:00Z'))).toBe(true)    // 20 h 59
    expect(enJournee(new Date('2026-12-09T20:00:00Z'))).toBe(false)   // 21 h
    expect(enJournee(new Date('2026-07-09T07:00:00Z'))).toBe(true)    // 9 h Paris (été)
  })
  it('instant de Paris, prochain 9 h, nuit de 21 h à 9 h', () => {
    expect(instantParis('2026-12-09', 9).toISOString()).toBe('2026-12-09T08:00:00.000Z')
    expect(instantParis('2026-07-09', 9).toISOString()).toBe('2026-07-09T07:00:00.000Z')
    expect(prochain9h(new Date('2026-12-09T21:30:00Z')).toISOString()).toBe('2026-12-10T08:00:00.000Z')   // 22 h 30 → demain 9 h
    expect(prochain9h(new Date('2026-12-09T02:00:00Z')).toISOString()).toBe('2026-12-09T08:00:00.000Z')   // 3 h → 9 h
    const n = nuitDe(new Date('2026-12-09T08:00:00Z'))
    expect([n.debut.toISOString(), n.fin.toISOString()]).toEqual(['2026-12-08T20:00:00.000Z', '2026-12-09T08:00:00.000Z'])
  })
  it('textes de date', () => {
    const now = new Date('2026-12-09T10:00:00Z')   // mercredi 11 h
    expect(quandFr(new Date('2026-12-09T13:30:00Z'), now)).toBe('aujourd’hui à 14 h 30')
    expect(quandFr(new Date('2026-12-10T08:00:00Z'), now)).toBe('demain à 9 h')
    expect(quandFr(new Date('2026-12-11T08:00:00Z'), now)).toBe('vendredi 11/12 à 9 h')
    expect(interventionFr('2026-12-11', '09:00:00')).toBe('vendredi 11/12 à 9 h')
    expect(interventionFr('2026-12-11', null)).toBe('vendredi 11/12')
    expect([dureeFr(15), dureeFr(65), dureeFr(720)]).toEqual(['15 min', '1 h 05', '12 h'])
  })
})

describe('lead toujours pas appelé : une fois, 15 min après (lead de nuit : 9 h 15)', () => {
  it('journée', () => {
    const cree = new Date('2026-12-09T13:00:00Z')
    expect(pasAppeleDu(cree, new Date('2026-12-09T13:10:00Z'))).toBeNull()
    expect(pasAppeleDu(cree, new Date('2026-12-09T13:15:00Z'))).toBe(15)
    expect(pasAppeleDu(cree, new Date('2026-12-09T16:00:00Z'))).toBeNull()   // plus de 2 h de retard : on ne rattrape pas
  })
  it('nuit', () => {
    const cree = new Date('2026-12-08T22:00:00Z')   // 23 h
    expect(pasAppeleDu(cree, new Date('2026-12-09T07:30:00Z'))).toBeNull()   // 8 h 30 : nuit
    expect(pasAppeleDu(cree, new Date('2026-12-09T08:15:00Z'))).toBe(615)    // 9 h 15 : depuis 10 h 15
    expect(notifPasAppele(A, 615)).toMatchObject({ titre: '⚫ Lead toujours pas appelé', corps: 'Depuis 10 h 15', icon: '/notif/pas-appele.png', page: `?v=leads&id=${A}` })
  })
  it('appelé = Appeler / numéro touché / état changé', () => {
    expect(jamaisAppele({ call_count: 0, etat: 'nouveau' })).toBe(true)
    expect(jamaisAppele({ call_count: 1, etat: 'nouveau' })).toBe(false)
    expect(jamaisAppele({ call_count: 0, last_call_at: '2026-12-09T10:00:00Z' })).toBe(false)
    expect(jamaisAppele({ call_count: 0, etat: 'nrp1' })).toBe(false)
  })
})

describe('pièces du client : pré-complet et complet', () => {
  it('avis d’impôt + attestation = pré-complet ; + kilométrage + 2 photos = complet', () => {
    const r = piecesRecues([{ step_key: 'cl_bris_2' }], [{ kind: 'carte_grise_client' }, { kind: 'attestation_client' }])
    expect(precomplet(r)).toBe(true)
    expect(complet(r)).toBe(false)
    expect(photosManquantes(r)).toEqual(['kilométrage', 'plan large'])
    const t = piecesRecues([{ step_key: 'cl_carte_grise' }, { step_key: 'cl_memo_assurance' }, { step_key: 'cl_bris_1' }, { step_key: 'cl_bris_2' }, { step_key: 'cl_bris_3' }], [])
    expect(complet(t)).toBe(true)
  })
  it('événement de la file → pièce reçue', () => {
    expect(pieceDuChangement({ quoi: 'document', avant: null, apres: 'carte_grise_client' })).toBe('avis d’impôt')
    expect(pieceDuChangement({ quoi: 'document', avant: null, apres: 'attestation_client' })).toBe('assurance')
    expect(pieceDuChangement({ quoi: 'photo', avant: 'client', apres: 'Intérieur (client)' })).toBe('kilométrage')
    expect(pieceDuChangement({ quoi: 'photo', avant: 'client', apres: 'Gros plan de l\'impact (client)' })).toBe('photos')
    expect(pieceDuChangement({ quoi: 'photo', avant: 'technicien', apres: 'Avant' })).toBeNull()
  })
})

describe('contenu des notifications', () => {
  it('pastille, icône, adresse', () => {
    expect(notifNouveauLead(A)).toEqual({ titre: '🟠 Nouveau lead', corps: '', icon: '/notif/lead.png', page: `?v=leads&id=${A}`, tag: `lead-${A}` })
    expect(notifLeadsNuit([A, B]).titre).toBe('🔴 2 leads reçus cette nuit')
    expect(notifLeadsNuit([A]).page).toBe(`?v=leads&ids=${A}&sel=nuit`)
    expect(notifDocsPasRecus([A, B])).toMatchObject({ titre: '⚪ 2 clients : documents pas reçus', icon: '/notif/lien.png', page: `?v=dossiers&ids=${A},${B}&sel=docs` })
    const now = new Date('2026-12-09T10:00:00Z')
    expect(notifRappel({ nom: 'Sophie Martin', quand: new Date('2026-12-09T13:30:00Z'), now, dossierId: A, cle: 'x' })).toMatchObject({ titre: '🟢 Rappel client', corps: 'Sophie Martin · aujourd’hui à 14 h 30', page: `?v=fiche&id=${A}` })
    expect(notifRappel({ nom: 'Sophie Martin', quand: now, now, leadId: B, cle: 'x' }).page).toBe(`?v=leads&id=${B}`)
    expect(notifMessage({ dossierId: A, client: 'Sophie Martin', auteur: 'Sophie Martin', deClient: true, texte: 'Bonjour  voici', id: 3 })).toMatchObject({ corps: 'Sophie Martin : Bonjour voici', page: `?v=chat&id=${A}` })
    expect(notifMessage({ dossierId: A, client: 'Sophie Martin', auteur: 'Mehdi', deClient: false, texte: 'Je passe à 9 h' }).corps).toBe('Sophie Martin · Mehdi : Je passe à 9 h')
  })
  it('adresse courte : 60 identifiants au plus', () => {
    expect(pageListe('dossiers', Array.from({ length: 100 }, () => A), 'docs').split(',').length).toBe(60)
  })
})

describe('liens profonds de l\'app (front)', () => {
  it('sélection et bandeau', () => {
    const s = selectionDeLUrl(`?v=dossiers&ids=${A},${B},pas-un-id&sel=docs`)
    expect(s).toEqual({ v: 'dossiers', ids: [A, B], sel: 'docs' })
    expect(texteSelection(s!)).toBe('2 clients : documents pas reçus')
    expect(texteSelection(selectionDeLUrl(`?v=leads&ids=${A}&sel=nuit`)!)).toBe('1 lead reçu cette nuit')
    expect(selectionDeLUrl('?v=fiche&id=' + A)).toBeNull()
    expect(selectionDeLUrl(`?ids=${A}`)?.v).toBe('dossiers')
  })
  it('partie de la fiche', () => {
    expect(ongletDeLUrl(`?v=fiche&id=${A}&onglet=messages`)).toBe('messages')
    expect(ongletDeLUrl(`?v=fiche&id=${A}&onglet=pieces`)).toBe('pieces')
    expect(ongletDeLUrl(`?v=fiche&id=${A}&onglet=autre`)).toBe('')
  })
})

// 10/12/2026 (audit) : message programmé de la saisie (noté « ⏰ … » à l'envoi) : retrouvé, donc jamais notifié à la saisie elle-même
import { memeMessage } from '../../supabase/functions/_shared/notifs-saisie-texte'
describe('file des changements : retrouver le message', () => {
  it('message immédiat et message programmé (préfixe ⏰)', () => {
    expect(memeMessage('Rappel : pose demain 9 h', 'Rappel : pose demain 9 h')).toBe(true)
    expect(memeMessage('Rappel : pose demain 9 h', '⏰ Rappel : pose demain 9 h')).toBe(true)
    const long = 'x'.repeat(400)
    expect(memeMessage(long, `⏰ ${long}`.slice(0, 300))).toBe(true)
    expect(memeMessage('Autre', '⏰ Rappel')).toBe(false)
  })
})
