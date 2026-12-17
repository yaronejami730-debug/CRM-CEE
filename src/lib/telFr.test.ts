import { describe, expect, it } from 'vitest'
import { telFr } from './telFr'
describe('telFr', () => {
  it('format français', () => {
    expect(telFr('0753308483')).toBe('07 53 30 84 83')
    expect(telFr('+33753308483')).toBe('07 53 30 84 83')
    expect(telFr('07.53.30.84.83')).toBe('07 53 30 84 83')
  })
  it('étranger et vide', () => {
    expect(telFr('+32491989381')).toBe('+32 491 98 93 81')
    expect(telFr(null)).toBe('')
  })
})
