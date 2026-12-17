import { describe, expect, it } from 'vitest'
import { autoTarget, photoStatut } from './autoStatus'
import { browserLabel } from './audit'
import { PHOTO_STEPS } from './photoSteps'
import { STATUTS_TECHNICIEN, STATUT_VERS_TECHNICIEN, STATUTS_DOSSIER, TECHNICIEN_VERS_STATUT, type Dossier } from './types'
import { progressVue } from '../ui/Stepper'

const d = (o: Partial<Dossier> = {}) => ({ id: 'x', statut: 'Nouveau', sent_to_tech_at: '2026-01-01', equipements: {}, ...o }) as Dossier
const keys = (...phases: string[]) => new Set(PHOTO_STEPS.filter((s) => phases.includes(s.phase) && s.required && s.who !== 'calibreur').map((s) => s.key))

describe('avance automatique', () => {
  it('le technicien ne prend que Avant pose → Posé, le plus avancé permis', () => {
    expect(autoTarget('technicien', 'Garantie vérifiée', 'Nouveau')).toBeNull()
    expect(autoTarget('technicien', 'Facturé', 'Avant pose')).toBe('Posé')
    expect(autoTarget('technicien', 'Pendant pose', 'Avant pose')).toBe('Pendant pose')
    expect(autoTarget('technicien', 'Avant pose', 'Avant pose')).toBeNull()
    expect(autoTarget('technicien', 'Planifié', 'Nouveau')).toBeNull()
  })
  it('l\'opérateur ne prend jamais les statuts de pose', () => {
    expect(autoTarget('operateur', 'Pendant pose', 'Planifié')).toBeNull()
    expect(autoTarget('operateur', 'Facturé', 'Posé')).toBeNull() // facturation : hors parcours
    expect(autoTarget('operateur', 'Clos', 'Posé')).toBe('Clos')
    expect(autoTarget('operateur', 'Posé', 'Nouveau')).toBe('Planifié')
  })
  it('le super administrateur prend tout, rien ne bouge sur un dossier annulé ou en arrière', () => {
    expect(autoTarget('admin', 'Payé', 'Nouveau')).toBe('Payé')
    expect(autoTarget('admin', 'Posé', 'Payé')).toBeNull()
    expect(autoTarget('admin', 'Posé', 'Annulé')).toBeNull()
    expect(autoTarget('calibreur', 'Posé', 'Nouveau')).toBeNull()
  })
  it('« En cours » (ancien) compte comme Avant pose', () => {
    expect(autoTarget('technicien', 'Pendant pose', 'En cours')).toBe('Pendant pose')
    expect(autoTarget('technicien', 'Avant pose', 'En cours')).toBeNull()
  })
  it('le statut du technicien suit ses photos envoyées, étape par étape', () => {
    expect(photoStatut(d({ sent_to_tech_at: null }), keys('Avant'))).toBeNull()
    expect(photoStatut(d(), new Set())).toBe('Avant pose')
    expect(photoStatut(d(), keys('Avant'))).toBe('Pendant pose')
    expect(photoStatut(d(), keys('Avant', 'Pendant'))).toBe('Après pose')
    expect(photoStatut(d(), keys('Après'))).toBe('Avant pose')   // pas de saut sans les étapes précédentes
    expect(photoStatut(d(), keys('Avant', 'Pendant', 'Après'))).toBe('Posé')
  })
})

describe('vue technicien', () => {
  it('chaque statut a un équivalent technicien, jamais garantie / facturé / payé', () => {
    for (const s of [...STATUTS_DOSSIER, 'En cours', 'Annulé'] as const) expect(STATUTS_TECHNICIEN).toContain(STATUT_VERS_TECHNICIEN[s])
    expect(Object.values(STATUT_VERS_TECHNICIEN).join()).not.toMatch(/Factur|Pay|Garantie|Accord/)
    for (const t of STATUTS_TECHNICIEN) expect(STATUT_VERS_TECHNICIEN[TECHNICIEN_VERS_STATUT[t]]).toBe(t)
  })
  it('progression simplifiée de 1/6 à 6/6', () => {
    expect(progressVue('Nouveau', true)).toBe(17)
    expect(progressVue('Facturé', true)).toBe(83)
    expect(progressVue('Clos', true)).toBe(100)
  })
})

describe('historique', () => {
  it('navigateur lisible', () => {
    expect(browserLabel('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36')).toBe('Chrome 126 · Android')
    expect(browserLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1')).toBe('Safari 17 · iPhone/iPad')
    expect(browserLabel('curl/8')).toBe('curl/8')
  })
})
