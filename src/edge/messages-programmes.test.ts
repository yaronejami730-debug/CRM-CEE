import { describe, expect, it } from 'vitest'
import {
  choixPossibles, defautProgramme, destinataires, estPour, etatMessage, etiquettePour, libelleProgramme, ouvertureConversation, pourValide,
  suggestions, validerEnvoi, voitCalibreur, voitTechnicien,
} from '../../supabase/functions/_shared/messages-programmes'
import { parseRequete } from '../../supabase/functions/saisie-dossier/lib'

// 10/12/2026 (SQL 155) : parler au technicien OU au calibreur, et messages programmés
const MAINTENANT = new Date('2026-12-10T10:00:00Z')   // 11 h à Paris

describe('à qui ?', () => {
  it('destinataires selon « pour »', () => {
    expect(destinataires('equipe')).toEqual({ technicien: false, calibreur: false })
    expect(destinataires('technicien')).toEqual({ technicien: true, calibreur: false })
    expect(destinataires('calibreur')).toEqual({ technicien: false, calibreur: true })
    expect(destinataires('tous')).toEqual({ technicien: true, calibreur: true })
    expect(destinataires(null)).toEqual({ technicien: false, calibreur: false })
    expect(estPour('tous')).toBe(true); expect(estPour('client')).toBe(false)
  })
  it('gros boutons : toujours les quatre, actifs seulement si la personne est sur le dossier', () => {
    expect(choixPossibles([]).map((c) => [c.pour, c.actif])).toEqual([['equipe', true], ['technicien', false], ['calibreur', false], ['tous', false]])
    expect(choixPossibles(['technicien']).filter((c) => c.actif).map((c) => c.pour)).toEqual(['equipe', 'technicien'])
    expect(choixPossibles(['calibreur']).filter((c) => c.actif).map((c) => c.pour)).toEqual(['equipe', 'calibreur'])
    expect(choixPossibles(['technicien', 'calibreur']).every((c) => c.actif)).toBe(true)
    expect(choixPossibles([]).find((c) => c.pour === 'calibreur')!.aide).toMatch(/calibreur/)
  })
  it('choix gardé seulement s’il est encore possible', () => {
    expect(pourValide('technicien', ['technicien'])).toBe('technicien')
    expect(pourValide('technicien', [])).toBe('equipe')
    expect(pourValide('tous', ['technicien'])).toBe('equipe')
    expect(pourValide('equipe', [])).toBe('equipe')
  })
  it('étiquette sous le message', () => {
    expect(etiquettePour('calibreur')).toBe('→ 📐 Calibreur')
    expect(etiquettePour('equipe')).toBe('')
  })
})

describe('confidentialité : technicien et calibreur ne se voient jamais', () => {
  const bureau = (pour: string, x: Record<string, string | null> = {}) => ({ author_role: 'admin', pour, ...x })
  it('le technicien voit ses messages et ceux de l’équipe qui lui sont adressés', () => {
    expect(voitTechnicien({ author_role: 'technicien_app' })).toBe(true)
    expect(voitTechnicien(bureau('technicien'))).toBe(true)
    expect(voitTechnicien(bureau('tous'))).toBe(true)
    expect(voitTechnicien({ author_role: 'saisie', pour: 'technicien' })).toBe(true)
    expect(voitTechnicien({ author_role: 'operateur', pour: 'technicien' })).toBe(true)
  })
  it('… jamais ceux du calibreur, adressés au calibreur, à l’équipe, Réseau Glace, appels', () => {
    expect(voitTechnicien({ author_role: 'calibreur_app' })).toBe(false)
    expect(voitTechnicien(bureau('calibreur'))).toBe(false)
    expect(voitTechnicien(bureau('equipe'))).toBe(false)
    expect(voitTechnicien({ author_role: 'admin', pour: null })).toBe(false)
    expect(voitTechnicien({ author_role: 'reseauglace', pour: 'tous' })).toBe(false)
    expect(voitTechnicien({ author_role: 'appel', pour: 'technicien' })).toBe(false)
    expect(voitTechnicien({ author_role: 'calibreur', pour: 'technicien' })).toBe(false)   // calibreur connecté qui choisirait « technicien »
  })
  it('le calibreur : pareil de son côté', () => {
    expect(voitCalibreur({ author_role: 'calibreur_app' })).toBe(true)
    expect(voitCalibreur(bureau('calibreur'))).toBe(true)
    expect(voitCalibreur(bureau('tous'))).toBe(true)
    expect(voitCalibreur({ author_role: 'technicien_app' })).toBe(false)
    expect(voitCalibreur(bureau('technicien'))).toBe(false)
    expect(voitCalibreur(bureau('equipe'))).toBe(false)
  })
  it('programmé : invisible avant l’envoi, visible une fois parti, jamais s’il est annulé', () => {
    const prog = { envoyer_at: '2026-12-11T17:00:00Z' }
    expect(voitTechnicien(bureau('technicien', prog))).toBe(false)
    expect(voitTechnicien(bureau('technicien', { ...prog, envoye_at: '2026-12-11T17:00:30Z' }))).toBe(true)
    expect(voitTechnicien(bureau('technicien', { ...prog, annule_at: '2026-12-10T12:00:00Z' }))).toBe(false)
    expect(voitCalibreur(bureau('calibreur', prog))).toBe(false)
    expect(voitCalibreur(bureau('tous', { ...prog, envoye_at: '2026-12-11T17:00:30Z' }))).toBe(true)
  })
})

describe('messages programmés', () => {
  it('état', () => {
    expect(etatMessage({})).toBe('immediat')
    expect(etatMessage({ envoyer_at: 'x' })).toBe('programme')
    expect(etatMessage({ envoyer_at: 'x', envoye_at: 'y' })).toBe('envoye')
    expect(etatMessage({ envoyer_at: 'x', annule_at: 'y' })).toBe('annule')
  })
  it('jour + heure de Paris → instant, dans le futur, 90 jours au plus', () => {
    expect(validerEnvoi('2026-12-10', '19:00', MAINTENANT)).toEqual({ ok: true, iso: '2026-12-10T18:00:00.000Z' })
    expect(validerEnvoi('2027-07-01', '08:00', new Date('2027-06-30T10:00:00Z'))).toEqual({ ok: true, iso: '2027-07-01T06:00:00.000Z' })   // heure d'été
    expect(validerEnvoi('2026-12-10', '11:01', MAINTENANT).ok).toBe(false)   // moins de 2 min
    expect(validerEnvoi('2026-12-10', '10:00', MAINTENANT).ok).toBe(false)   // passé
    expect(validerEnvoi('2027-04-01', '10:00', MAINTENANT).ok).toBe(false)   // > 90 jours
    expect(validerEnvoi('2026-13-01', '10:00', MAINTENANT).ok).toBe(false)
    expect(validerEnvoi(undefined, '10:00', MAINTENANT).ok).toBe(false)
  })
  it('libellé « ⏰ Programmé pour … »', () => {
    expect(libelleProgramme('2026-12-11T17:00:00Z', MAINTENANT)).toMatch(/^⏰ Programmé pour demain à 18 h/)
  })
  it('raccourcis : ce soir, demain, veille du rendez-vous ; seulement ceux à venir', () => {
    const s = suggestions(MAINTENANT, '2026-12-15')
    expect(s.map((x) => x.label)).toEqual(['Ce soir 18 h', 'Demain 8 h', 'Veille du RDV 18 h', 'Jour du RDV 7 h 30'])
    expect(s[2]).toEqual({ label: 'Veille du RDV 18 h', jour: '2026-12-14', heure: '18:00' })
    const tard = suggestions(new Date('2026-12-10T19:00:00Z'), '2026-12-11')   // 20 h à Paris, RDV demain
    expect(tard.map((x) => x.label)).toEqual(['Demain 8 h', 'Jour du RDV 7 h 30'])
    expect(suggestions(MAINTENANT, null).map((x) => x.label)).toEqual(['Ce soir 18 h', 'Demain 8 h'])
  })
  it('valeurs par défaut : demain, heure ronde (8 h à 20 h)', () => {
    expect(defautProgramme(MAINTENANT)).toEqual({ jour: '2026-12-11', heure: '12:00' })
    expect(defautProgramme(new Date('2026-12-10T04:00:00Z'))).toEqual({ jour: '2026-12-11', heure: '08:00' })
    expect(defautProgramme(new Date('2026-12-10T21:30:00Z'))).toEqual({ jour: '2026-12-11', heure: '20:00' })
  })
  it('ouverture de la conversation du technicien pour qu’il voie le message', () => {
    expect(ouvertureConversation(null, '2026-12-11T17:00:00Z')).toBe('2026-12-11T17:00:00Z')
    expect(ouvertureConversation('2026-12-11T08:00:00Z', '2026-12-11T17:00:00Z')).toBe('2026-12-11T08:00:00Z')
    expect(ouvertureConversation('2026-12-11T18:00:00Z', '2026-12-11T17:00:00Z')).toBe('2026-12-11T17:00:00Z')
  })
})

describe('lien /saisie : écrire, programmer, annuler', () => {
  const T = 'a'.repeat(40), ID = '00000000-0000-4000-8000-000000000001'
  const p = (o: Record<string, unknown>) => parseRequete(JSON.stringify({ token: T, session: 's', id: ID, ...o }))
  it('sans heure : tout de suite', () => {
    const r = p({ action: 'ecrire', texte: 'Bonjour', pour: 'calibreur' })
    expect(r.ok && r.req.action === 'ecrire' && [r.req.pour, r.req.envoyer_at]).toEqual(['calibreur', null])
  })
  it('programmé : jour + heure contrôlés', () => {
    const demain = new Date(Date.now() + 86400_000)
    const jour = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(demain)
    const r = p({ action: 'ecrire', texte: 'Rappel : RDV demain 9 h', pour: 'technicien', envoyer_jour: jour, envoyer_heure: '18:00' })
    expect(r.ok && r.req.action === 'ecrire' && typeof r.req.envoyer_at === 'string').toBe(true)
    expect(p({ action: 'ecrire', texte: 'x', envoyer_jour: '2020-01-01', envoyer_heure: '18:00' }).ok).toBe(false)
    expect(p({ action: 'ecrire', texte: 'x', envoyer_jour: jour }).ok).toBe(false)
  })
  it('annuler : identifiant de message entier', () => {
    expect(p({ action: 'annuler_message', message: 42 }).ok).toBe(true)
    expect(p({ action: 'annuler_message', message: '42' }).ok).toBe(false)
    expect(p({ action: 'annuler_message', message: -1 }).ok).toBe(false)
  })
})
