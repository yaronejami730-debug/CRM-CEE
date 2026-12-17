import { describe, expect, it } from 'vitest'
import { CADEAUX, cadeauDe, mailCadeau, mailMerci, smsCadeau, smsMerci } from './cadeau-client'

describe('cadeau client', () => {
  it('liste : chèques de 10 à 200 € de 10 en 10, puis 250 et 300 € ; montant libre reconnu', () => {
    const v = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200, 250, 300]
    expect(CADEAUX.filter((c) => c.type === 'cheque' && !c.virement).map((c) => c.valeur)).toEqual(v)
    expect(CADEAUX.filter((c) => c.virement).map((c) => c.valeur)).toEqual(v)
    expect(cadeauDe('cheque_35')).toMatchObject({ valeur: 35, nom: 'Carte cadeau de 35 €' })
    expect(cadeauDe('virement_75')).toMatchObject({ valeur: 75, virement: true })
    expect(cadeauDe('cheque_0')).toBeUndefined(); expect(cadeauDe('cheque_5000')).toBeUndefined(); expect(cadeauDe('cheque_x')).toBeUndefined()
    expect(cadeauDe('trottinette')?.nom).toBe('Trottinette électrique')
    expect(cadeauDe('inconnu')).toBeUndefined()
  })
  it('confirmation : cadeau, date, réception à l’issue de l’intervention', () => {
    const k = cadeauDe('cheque_100')!
    const s = smsCadeau({ prenom: 'Jérémy', cadeau: k, quand: 'jeudi 3 décembre à 15 h 00', fait: false })
    expect(s).toContain('Carte cadeau de 100 €'); expect(s).toContain('jeudi 3 décembre à 15 h 00'); expect(s).toContain('À l’issue de l’intervention, dans les prochains jours, vous recevrez un e-mail avec le code de votre carte cadeau')
    const m = mailCadeau({ baseUrl: 'https://x.fr', prenom: 'Jérémy', cadeau: cadeauDe('ipad7')!, quand: null, fait: true })
    expect(m.text).toContain('Votre intervention est faite.'); expect(m.text).toContain('Dans les prochains jours, vous recevrez votre cadeau.')
  })
  it('virement instantané : montant, RIB, pas de « carte cadeau »', () => {
    const k = cadeauDe('virement_150')!
    const s = smsCadeau({ prenom: null, cadeau: k, quand: null, fait: false })
    expect(s).toContain('Virement instantané de 150 €'); expect(s).toContain('vous recevrez votre virement instantané de 150 €'); expect(s).toContain('RIB'); expect(s).not.toContain('carte cadeau')
    expect(smsMerci({ prenom: null, cadeau: k, avis: null })).toContain('Votre virement instantané de 150 € vous sera envoyé dans les prochains jours')
  })
  it('remerciement : avis Google seulement si le lien est réglé', () => {
    expect(smsMerci({ prenom: null, cadeau: null, avis: null })).not.toContain('avis')
    const m = mailMerci({ baseUrl: 'https://x.fr', prenom: 'A', cadeau: cadeauDe('cheque_50'), avis: 'https://g.page/r/abc/review' })
    expect(m.html).toContain('https://g.page/r/abc/review'); expect(m.text).toContain('Votre carte cadeau de 50 € vous sera envoyée par e-mail dans les prochains jours')
  })
})
