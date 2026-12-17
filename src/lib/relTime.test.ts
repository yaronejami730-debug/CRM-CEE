import { describe, expect, it } from 'vitest'
import { ilYa } from './relTime'

const now = Date.parse('2026-10-29T12:00:00Z')
const ago = (s: number) => new Date(now - s * 1000).toISOString()

describe('ilYa', () => {
  it('secondes, minutes, heures, jours', () => {
    expect(ilYa(ago(2), now)).toBe('à l’instant')
    expect(ilYa(ago(30), now)).toBe('il y a 30 secondes')
    expect(ilYa(ago(60), now)).toBe('il y a 1 minute')
    expect(ilYa(ago(120), now)).toBe('il y a 2 minutes')
    expect(ilYa(ago(300), now)).toBe('il y a 5 minutes')
    expect(ilYa(ago(3600), now)).toBe('il y a 1 heure')
    expect(ilYa(ago(2 * 86400), now)).toBe('il y a 2 jours')
  })
  it('une date dans le futur (horloge décalée) reste « à l’instant »', () => { expect(ilYa(ago(-20), now)).toBe('à l’instant') })
})
