import { describe, expect, it } from 'vitest'
import { cleSession, lireSessionLocale } from './sessionLocale'

describe('session enregistrée sur l’appareil (11/12/2026)', () => {
  it('clé par défaut de supabase-js', () => {
    expect(cleSession('https://gbzzhhdoxynjwwpxzvff.supabase.co')).toBe('sb-gbzzhhdoxynjwwpxzvff-auth-token')
    expect(cleSession('https://x.supabase.co', 'autre')).toBe('autre')
    expect(cleSession('pas une url')).toBe('')
  })
  it('session lue seulement si complète (jeton de rafraîchissement + utilisateur)', () => {
    const s = { access_token: 'a', refresh_token: 'r', expires_at: 1, user: { id: 'u1' } }
    expect(lireSessionLocale(JSON.stringify(s))?.user.id).toBe('u1')
    expect(lireSessionLocale(JSON.stringify({ ...s, refresh_token: '' }))).toBeNull()
    expect(lireSessionLocale(JSON.stringify({ ...s, user: null }))).toBeNull()
    expect(lireSessionLocale('null')).toBeNull()
    expect(lireSessionLocale('{pas du json')).toBeNull()
    expect(lireSessionLocale(null)).toBeNull()
  })
})
