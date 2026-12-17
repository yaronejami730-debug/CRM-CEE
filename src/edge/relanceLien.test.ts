import { describe, expect, it } from 'vitest'
import { buildRelanceBureauEmail, buildRelanceEmail, buildRelanceSms, dansFenetreEnvoi, DELAIS_H, ETAPES_BUREAU, ETAPES_SMS, piecesClient, manquantsCourts, manquantsLongs } from '../../supabase/functions/relance-lien/lib'

const TOUT = ['carte_grise', 'attestation', 'photo_gros_plan', 'photo_plan_large', 'photo_interieur', 'date_sinistre', 'declaration']

describe('relances du lien sécurisé', () => {
  it('relances à J+1, J+2, J+4, J+7 ; e-mail et SMS à chaque fois ; bureau 2 fois à 48 h', () => { expect([...DELAIS_H]).toEqual([24, 48, 96, 168]); expect([...ETAPES_SMS]).toEqual([1, 2, 3, 4]); expect(ETAPES_BUREAU.map((e) => DELAIS_H[e - 1]! )).toEqual([48, 96]); expect(piecesClient(['carte_grise', 'photo_gros_plan', 'date_sinistre', 'attestation:refaire'])).toEqual(['carte_grise', 'attestation:refaire']) })
  it('fenêtre d’envoi 08:00–21:00 heure de Paris', () => {
    expect(dansFenetreEnvoi(new Date('2026-11-02T06:59:00Z'))).toBe(false)   // 07:59 Paris
    expect(dansFenetreEnvoi(new Date('2026-11-02T07:00:00Z'))).toBe(true)    // 08:00 Paris
    expect(dansFenetreEnvoi(new Date('2026-11-02T19:59:00Z'))).toBe(true)    // 20:59 Paris
    expect(dansFenetreEnvoi(new Date('2026-11-02T20:00:00Z'))).toBe(false)   // 21:00 Paris
  })
  it('libellés des éléments manquants, « à refaire » signalé', () => {
    expect(manquantsLongs(['carte_grise', 'photo_gros_plan:refaire', 'photo_plan_large', 'photo_interieur', 'date_sinistre']))
      .toEqual(['Avis d’impôt', 'Photo 1 · gros plan de l’impact (à refaire)', 'Photo 2 · plan large', 'Photo 3 · intérieur', 'Date du sinistre'])
    expect(manquantsCourts(['attestation', 'photo_plan_large:refaire', 'declaration'])).toEqual(['taxe foncière', 'photo plan large (à refaire)', 'déclaration à enregistrer'])
  })
  it('e-mail : lien, liste à puces de ce qui manque, la 4e relance est le dernier rappel', () => {
    const o = { prenom: 'Léo', link: 'https://x.io/c/abc', expires: new Date('2026-11-09T10:00:00Z'), baseUrl: 'https://x.io', manquants: ['photo_gros_plan:refaire', 'declaration'] }
    const m1 = buildRelanceEmail({ ...o, etape: 1 })
    expect(m1.text).toContain('https://x.io/c/abc'); expect(m1.html).toContain('https://x.io/c/abc'); expect(m1.text).toContain('Bonjour Léo,')
    expect(m1.text).toContain('- Photo 1 · gros plan de l’impact (à refaire)\n- Enregistrer votre déclaration')
    expect(m1.text).not.toContain('Avis d’impôt')
    expect(m1.html).toContain('<li style="margin:0 0 4px">Photo 1 · gros plan de l’impact (à refaire)</li>')
    expect(m1.subject).not.toContain('dernier rappel')
    expect(buildRelanceEmail({ ...o, etape: 4 }).subject).toContain('dernier rappel')
  })
  it('SMS : jamais de lien, liste courte, renvoie à la boîte mail, STOP', () => {
    const s = buildRelanceSms({ etape: 2, manquants: ['carte_grise', 'photo_plan_large'] })
    expect(s).toBe('Eco Habitat : votre dossier attend encore : avis d’impôt, photo plan large. Toutes les infos et le lien de votre espace sont dans votre boîte mail. STOP au 36180')
    expect(s).not.toMatch(/https?:|\/c\//)
    expect(buildRelanceSms({ etape: 4, manquants: TOUT })).toContain('dernier rappel')
    expect(buildRelanceSms({ etape: 4, manquants: TOUT })).not.toMatch(/https?:/)
  })
})

describe('relances : e-mail au bureau', () => {
  it('coordonnées, liste de ce qui manque, dernier rappel', () => {
    const m = buildRelanceBureauEmail({ etape: 4, numero: 'D-26-0012', plaque: 'IJ-987-KL', prenom: 'Léo', nom: 'Roux', email: 'l@r.fr', telephone: '06 12 34 56 78', manquants: ['attestation', 'photo_interieur:refaire'], canaux: 'email', crmUrl: 'https://x.io/crm/dossiers/1', baseUrl: 'https://x.io' })
    expect(m.text).toContain('06 12 34 56 78'); expect(m.text).toContain('Il manque : Taxe foncière ; Photo 3 · intérieur (à refaire)'); expect(m.text).toContain('appelez le client')
    expect(m.subject).toBe('Relance 4/4 · Léo Roux · D-26-0012'); expect(m.text).toContain('Relance 4/4 (J+7)')
  })
})
