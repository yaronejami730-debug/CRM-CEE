import { describe, expect, it } from 'vitest'
import { courbeJour, departPourArriver, dureeA, hhmm, parseHeure, partPointe, strategie } from './trajetHoraire'

describe('trajet selon l’heure', () => {
  it('pic le matin et le soir, creux la nuit et en milieu de journée', () => {
    expect(partPointe(8.4)).toBeGreaterThan(0.95); expect(partPointe(18)).toBeGreaterThan(0.9)
    expect(partPointe(3)).toBeCloseTo(0.1, 1); expect(partPointe(13)).toBeLessThan(0.45)
  })
  it('durée entre le temps fluide et le temps de pointe', () => {
    for (const h of [4, 8.5, 12, 18, 23]) { const d = dureeA(h, 30, 60); expect(d).toBeGreaterThanOrEqual(30); expect(d).toBeLessThanOrEqual(60) }
  })
  it('la stratégie propose un départ hors pointe', () => {
    const s = strategie(courbeJour(30, 60))
    expect(s.best.min).toBeLessThan(s.worst.min); expect(s.gain).toBeGreaterThan(15)
    expect([8, 8.25, 8.5, 8.75, 17.5, 17.75, 18, 18.25, 18.5]).toContain(s.worst.h)   // le pire départ tombe dans un des deux pics
    expect(s.best.h < 7 || s.best.h > 20 || (s.best.h > 10 && s.best.h < 16)).toBe(true)
  })
  it('départ conseillé pour arriver à l’heure', () => {
    const arr = 9, d = departPourArriver(arr, 30, 60)
    expect(d + dureeA(d, 30, 60) / 60).toBeCloseTo(arr, 2); expect(d).toBeLessThan(arr)
  })
  it('format des heures', () => { expect(hhmm(8.5)).toBe('08:30'); expect(hhmm(25.25)).toBe('01:15'); expect(parseHeure('7:05')).toBeCloseTo(7.083, 2); expect(parseHeure('x')).toBeNull() })
})

describe('Mapbox : heure de départ transmise seulement si elle est à venir', () => {
  it('passé ou invalide : pas de depart_at (trafic en direct) ; futur : transmis', async () => {
    const { departAt } = await import('./mapboxTrafic')
    const now = new Date(2026, 10, 2, 17, 0)
    expect(departAt('2026-11-02T08:00', now)).toBe('')
    expect(departAt('2026-11-02T17:00', now)).toBe('')           // dans moins d'une minute
    expect(departAt('2026-11-03T08:00', now)).toBe('&depart_at=2026-11-03T08%3A00')
    expect(departAt('pas une date', now)).toBe('')
  })
})
