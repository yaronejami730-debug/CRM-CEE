import { describe, expect, it } from 'vitest'
import { ASSUREURS } from '../portal/assureurs'
import { ASSUREURS_LANDING, assureurConnu, isAssureurLanding } from '../../supabase/functions/_shared/assureurs'
import { ADVISOR_HOURS, PREP_MAIL_DELAY_MIN, advisorsOnDuty, buildLeadPrepEmail, fromParisWall, parisWall, prepMailDueAt, sendSms } from '../../supabase/functions/_shared/lead-followup'
import { brevoEmailPayload, buildLeadAckEmail, buildLeadAlertEmail, portalLink } from '../../supabase/functions/send-client-link/lib'

const Z = (s: string) => new Date(s)
const due = (s: string) => prepMailDueAt(Z(s)).toISOString()
const MIDI = Z('2026-01-15T11:00:00Z') // 12:00 Paris : un conseiller est présent
const prep = (o: { prenom?: string | null; assureur?: string | null }, at: Date = MIDI) => buildLeadPrepEmail({ prenom: o.prenom, assureur: o.assureur, at, baseUrl: 'https://crm-eco-cee.vercel.app' })

describe('liste des assureurs (landing)', () => {
  it('est la liste du portail + « Je ne sais pas », identique côté fonction Edge et côté application', () => {
    expect([...ASSUREURS_LANDING]).toEqual([...ASSUREURS, 'Je ne sais pas'])
    expect(ASSUREURS_LANDING).toContain('Autre')
  })
  it('assureurConnu : nom cité seulement pour un assureur précis', () => {
    expect(assureurConnu('MAIF')).toBe('MAIF'); expect(assureurConnu('Autre')).toBeNull(); expect(assureurConnu('Je ne sais pas')).toBeNull()
    expect(assureurConnu(null)).toBeNull(); expect(assureurConnu('Inventée')).toBeNull()
    expect(isAssureurLanding('AXA')).toBe(true); expect(isAssureurLanding('axa')).toBe(false); expect(isAssureurLanding(3)).toBe(false)
  })
})

describe('prepMailDueAt : toujours +10 min ; advisorsOnDuty : 07:30–21:00 heure de Paris', () => {
  it('constantes attendues', () => {
    expect(PREP_MAIL_DELAY_MIN).toBe(10); expect(ADVISOR_HOURS.start).toEqual({ hour: 7, minute: 30 }); expect(ADVISOR_HOURS.end).toEqual({ hour: 21, minute: 0 })
  })
  it('envoi 10 min après la demande, de jour comme de nuit (pas de report au matin)', () => {
    expect(due('2026-01-15T09:00:00Z')).toBe('2026-01-15T09:10:00.000Z')
    expect(due('2026-01-15T02:00:00Z')).toBe('2026-01-15T02:10:00.000Z')      // 03:00 Paris
    expect(due('2026-01-15T22:55:00Z')).toBe('2026-01-15T23:05:00.000Z')
  })
  it('hiver (UTC+1) : conseillers présents de 07:30 inclus à 21:00 exclu', () => {
    const on = (s: string) => advisorsOnDuty(Z(s))
    expect(on('2026-01-15T06:29:59Z')).toBe(false)   // 07:29:59
    expect(on('2026-01-15T06:30:00Z')).toBe(true)    // 07:30
    expect(on('2026-01-15T11:00:00Z')).toBe(true)    // 12:00
    expect(on('2026-01-15T19:59:59Z')).toBe(true)    // 20:59:59
    expect(on('2026-01-15T20:00:00Z')).toBe(false)   // 21:00
    expect(on('2026-01-15T23:00:00Z')).toBe(false)   // 00:00
  })
  it('été (UTC+2) : mêmes heures de Paris', () => {
    const on = (s: string) => advisorsOnDuty(Z(s))
    expect(on('2026-07-15T05:29:59Z')).toBe(false); expect(on('2026-07-15T05:30:00Z')).toBe(true)
    expect(on('2026-07-15T18:59:59Z')).toBe(true); expect(on('2026-07-15T19:00:00Z')).toBe(false)
  })
  it('e-mail 2 de nuit : « vous recontactera au plus vite », sans « a pris connaissance »', () => {
    const nuit = prep({ prenom: 'Jean' }, Z('2026-01-15T22:00:00Z'))   // 23:00 Paris
    expect(nuit.text).toContain('Un conseiller Eco Habitat vous recontactera au plus vite.')
    expect(nuit.text).toContain('Veuillez préparer les documents ci-dessous.')
    expect(nuit.text).not.toContain('pris connaissance'); expect(nuit.html).not.toContain('pris connaissance')
    expect(nuit.html).toContain('Un conseiller vous recontactera au plus vite : voici les documents à préparer.')
    const matin = prep({ prenom: 'Jean' }, Z('2026-01-15T06:00:00Z'))  // 07:00 Paris
    expect(matin.text).not.toContain('pris connaissance')
    expect(prep({ prenom: 'Jean' }, Z('2026-01-15T06:30:00Z')).text).toContain('a pris connaissance') // 07:30
  })
})

describe('e-mail 2 « préparation de votre dossier »', () => {
  const INTRO = 'Un conseiller Eco Habitat a pris connaissance de votre demande. Vous allez être contacté très rapidement.\n\nVeuillez préparer les documents ci-dessous.'
  const ITEMS = ['Votre avis d’impôt (scannée si possible)', 'Votre taxe foncière ou Mémo Véhicule Assuré (PDF)', 'La date du sinistre']
  it('sujet, bandeau, aperçu, salutation et introduction', () => {
    const m = prep({ prenom: 'Jean', assureur: 'MAIF' })
    expect(m.subject).toBe('Eco Habitat : votre demande est prise en charge')
    expect(m.html).toContain('>Votre demande est prise en charge</h1>'); expect(m.html).toContain('Un conseiller a pris connaissance de votre demande : voici les documents à préparer.')
    expect(m.html).toContain('logo-couleur.png'); expect(m.html).toContain('dans le cadre de votre demande.')
    expect(m.text.startsWith(`Bonjour Jean,\n\n${INTRO}`)).toBe(true)
  })
  it('très court : 3 éléments, ni photos, ni déroulé, ni espace client, ni signature en plus du pied de page', () => {
    const m = prep({ prenom: 'Jean', assureur: 'MAIF' })
    expect(m.text).toBe(`Bonjour Jean,\n\n${INTRO}\n\n- ${ITEMS.join('\n- ')}`)
    expect(m.html.match(/<li /g)).toHaveLength(3); for (const t of ITEMS) expect(m.html).toContain(`<li style="margin-bottom:6px">${t}</li>`)
    expect(m.text.toLowerCase()).not.toMatch(/photo|comment cela va se passer|réseauglass|espace client|très bientôt/)
    expect(m.text.length).toBeLessThan(330)
  })
  it('ni bouton ni lien ni note ; ne parle jamais de remplacement, de boîte à gants, de compte ou de mot de passe, et n’invite pas à appeler l’assureur', () => {
    const m = prep({ prenom: 'Jean', assureur: 'MAIF' })
    expect(m.html).not.toContain('<a href'); expect(m.html).not.toContain('Commencer ma déclaration'); expect(m.text).not.toContain('http')
    for (const s of [m.text.toLowerCase(), m.html.toLowerCase()]) {
      expect(s).not.toMatch(/remplacement|boîte à gants|créer un compte|aucun compte|mot de passe/)
      expect(s).not.toMatch(/appelez|contactez|téléphonez/)
    }
    expect(portalLink('https://crm-eco-cee.vercel.app/', 'tok')).toBe('https://crm-eco-cee.vercel.app/c/tok')
  })
  it('le même texte pour tous les assureurs (aucun nom d’assureur n’apparaît)', () => {
    for (const a of ['MAIF', 'AXA', 'Autre', 'Je ne sais pas', null, undefined, 'Inventée SA']) {
      const m = prep({ prenom: 'Jean', assureur: a })
      expect(m.text).toBe(`Bonjour Jean,\n\n${INTRO}\n\n- ${ITEMS.join('\n- ')}`)
    }
  })
  it('échappe le HTML (prénom hostile), pas d’injection dans le texte ; sans prénom, « Bonjour, »', () => {
    const m = prep({ prenom: '<b>Jean</b>&"', assureur: 'AXA' })
    expect(m.html).not.toContain('<b>Jean</b>'); expect(m.html).toContain('&lt;b&gt;Jean&lt;/b&gt;&amp;&quot;')
    expect(m.text).toContain('Bonjour <b>Jean</b>&",')
    expect(prep({ prenom: '  ' }).text.startsWith('Bonjour,\n\n')).toBe(true)
    expect(prep({ prenom: null }).html).toContain('<p style="margin:0 0 14px">Bonjour,</p>')
  })
  it('sendSms : point d’accroche sans fournisseur, ne fait rien', async () => {
    expect(await sendSms({ to: '+33600000000', text: 'test' })).toEqual({ sent: false, reason: 'non-configure' })
  })
})

describe('e-mail 1 (confirmation) et alerte interne', () => {
  const base = 'https://crm-eco-cee.vercel.app'
  it('confirmation : enregistrée, remerciement, rappel par un conseiller, court', () => {
    const m = buildLeadAckEmail({ prenom: 'Jean', baseUrl: base })
    expect(m.subject).toBe('Eco Habitat : votre demande a bien été enregistrée')
    expect(m.text).toContain('Bonjour Jean,'); expect(m.text).toContain('a bien été enregistrée'); expect(m.text).toContain('remercions'); expect(m.text).toContain('conseiller')
    expect(m.text.length).toBeLessThan(600)
    expect(m.html).toContain('Votre demande a bien été enregistrée'); expect(m.html).not.toContain('<a href')
    expect(buildLeadAckEmail({ prenom: '<i>', baseUrl: base }).html).toContain('&lt;i&gt;')
  })
  it('alerte : l’assureur remplace l’immatriculation, valeurs échappées', () => {
    const m = buildLeadAlertEmail({ nom: 'Jean <Test>', telephone: '06 11 22 33 44', email: 'j@x.fr', ville: 'Lyon', assureur: 'MAIF', doublon: false, crmUrl: `${base}/prospection`, baseUrl: base })
    expect(m.text).toContain('Assureur : MAIF'); expect(m.text).not.toContain('Immatriculation')
    expect(m.html).toContain('Jean &lt;Test&gt;'); expect(m.html).toContain('>MAIF<')
    expect(buildLeadAlertEmail({ nom: 'A', telephone: '0611223344', doublon: true, crmUrl: base, baseUrl: base }).text).toContain('Assureur : —')
  })
  it('charge Brevo : sujet, expéditeur, destinataire, HTML et texte', () => {
    const p = brevoEmailPayload({ senderName: 'Eco Habitat', senderEmail: 'ne-pas-repondre@x.fr', to: 'j@x.fr', toName: 'Jean', mail: prep({ prenom: 'Jean', assureur: 'MAIF' }) })
    expect(p).toMatchObject({ sender: { name: 'Eco Habitat', email: 'ne-pas-repondre@x.fr' }, to: [{ email: 'j@x.fr', name: 'Jean' }] })
    expect(p.subject).toContain('prise en charge'); expect(p.htmlContent).toContain('<!doctype html>'); expect(p.textContent).toContain('avis d’impôt')
  })
})

