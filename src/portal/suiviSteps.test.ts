import { describe, expect, it } from 'vitest'
import type { Suivi, SuiviEtape } from './api'
import { frise } from './suiviSteps'

// L'intervention est fixée tôt (date + créneau déjà là). Le calibrage est fusionné avec l'intervention quand il est demandé dans le CRM.
const base = (o: { dec?: boolean; date?: string | null; enCours?: boolean; real?: boolean; cal?: SuiviEtape['etat']; calReal?: boolean; clos?: boolean }): Suivi => ({
  numero: 'D-26-0007', prenom: 'Léa', annule: false, expires_at: '2027-01-01T00:00:00Z',
  etapes: [
    { key: 'declaration', label: 'Déclaration', etat: o.dec === false ? 'en_cours' : 'fait', date: '2026-10-22T10:00:00Z' },
    { key: 'intervention', label: 'Intervention', etat: o.date === null ? 'a_venir' : 'fait', date: o.date === undefined ? '2026-10-30T08:00:00Z' : o.date, creneau: 'matin', realisee: !!o.real, en_cours: !!o.enCours },
    { key: 'calibrage', label: 'Calibrage', etat: o.cal ?? 'a_venir', realisee: !!o.calReal, date: null },
    { key: 'cloture', label: 'Clôture', etat: o.clos ? 'fait' : 'a_venir', date: o.clos ? '2026-11-02T10:00:00Z' : null },
  ],
})
const st = (s: Suivi) => Object.fromEntries(frise(s).map((e) => [e.key, e.state]))
const keys = (s: Suivi) => frise(s).map((e) => e.key)

describe('frise du suivi', () => {
  it('après la déclaration : le conseiller Réseauglass va appeler (en cours), intervention déjà datée mais à venir', () => {
    expect(st(base({}))).toEqual({ creation: 'fait', declaration: 'fait', contact: 'en_cours', intervention: 'a_venir', cloture: 'a_venir' })
    expect(frise(base({})).find((e) => e.key === 'intervention')!.detail).toBe('Prévue le 30 octobre 2026 (matin)')
  })
  it('déclaration pas encore faite : contact à venir', () => {
    expect(st(base({ dec: false })).contact).toBe('a_venir')
  })
  it('pas encore de date : on le dit simplement', () => {
    expect(frise(base({ date: null })).find((e) => e.key === 'intervention')!.detail).toBe('La date est fixée avec votre conseiller')
  })
  it('calibrage demandé dans le CRM : une seule ligne « Intervention et calibrage » ; sinon « Intervention » ; « non requis » : pas de calibrage', () => {
    const avec = frise(base({ cal: 'a_venir' })), sans = frise(base({ cal: 'non_requis' }))
    expect(keys(base({ cal: 'a_venir' }))).toEqual(['creation', 'declaration', 'contact', 'intervention', 'cloture'])
    expect(avec.find((e) => e.key === 'intervention')!.title).toBe('Intervention programmée (avec calibrage)')
    expect(sans.find((e) => e.key === 'intervention')!.title).toBe('Intervention programmée')
    expect(avec.some((e) => e.key === 'calibrage')).toBe(false)
  })
  it('intervention en cours : contact fait, intervention en cours ; réalisée mais calibrage à faire : encore en cours', () => {
    expect(st(base({ enCours: true }))).toMatchObject({ contact: 'fait', intervention: 'en_cours' })
    expect(st(base({ real: true, cal: 'a_venir' })).intervention).toBe('en_cours')
    expect(st(base({ real: true, cal: 'non_requis' })).intervention).toBe('fait')
  })
  it('tout fait', () => {
    expect(st(base({ real: true, cal: 'fait', calReal: true, clos: true }))).toEqual({ creation: 'fait', declaration: 'fait', contact: 'fait', intervention: 'fait', cloture: 'fait' })
  })
  it('ne parle jamais d\'assurance, d\'accord, de montant ni de décision', () => {
    for (const o of [{}, { enCours: true }, { real: true, cal: 'fait' as const, calReal: true, clos: true }]) {
      expect(JSON.stringify(frise(base(o)))).not.toMatch(/assur|accord|montant|prise en charge|refus/i)
    }
  })
})
