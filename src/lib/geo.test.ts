import { afterEach, describe, expect, it, vi } from 'vitest'
import { getFix } from './geo'

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('getFix', () => {
  it('ne bloque jamais quand l\'autorisation GPS reste en attente (aucun callback)', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: () => { /* demande d'autorisation sans réponse */ } } })
    const p = getFix(3000)
    await vi.advanceTimersByTimeAsync(3600)
    await expect(p).resolves.toBeNull()
  })
  it('renvoie la position quand elle est disponible', async () => {
    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: (ok: (p: unknown) => void) => ok({ coords: { latitude: 48.85, longitude: 2.35, accuracy: 7 } }) } })
    await expect(getFix()).resolves.toEqual({ lat: 48.85, lng: 2.35, accuracy: 7 })
  })
  it('renvoie null si l\'utilisateur refuse', async () => {
    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: (_ok: unknown, ko: () => void) => ko() } })
    await expect(getFix()).resolves.toBeNull()
  })
})
