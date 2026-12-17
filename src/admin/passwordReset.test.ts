import { describe, expect, it } from 'vitest'
import { buildResetEmail, parseReset, resetLink, TOKEN_HASH_RE } from '../../supabase/functions/send-password-reset/lib'

describe('réinitialisation du mot de passe (Brevo)', () => {
  it('valide et normalise l’adresse', () => {
    expect(parseReset({ email: '  Yarone@Exemple.FR ' })).toBe('yarone@exemple.fr')
    for (const b of [null, {}, { email: 3 }, { email: 'pas-une-adresse' }, { email: 'a@b' }]) expect(parseReset(b)).toBeNull()
  })
  it('lien vers le site, jeton encodé', () => {
    expect(resetLink('https://x.fr/', 'ab_cd-12')).toBe('https://x.fr/reset-password?token_hash=ab_cd-12&type=recovery')
    expect(TOKEN_HASH_RE.test('a'.repeat(30))).toBe(true); expect(TOKEN_HASH_RE.test('<script>')).toBe(false)
  })
  it('e-mail : lien, validité, aucune mention de Supabase', () => {
    const m = buildResetEmail({ link: 'https://x.fr/reset-password?token_hash=T&type=recovery', baseUrl: 'https://x.fr' })
    expect(m.html).toContain('href="https://x.fr/reset-password?token_hash=T&amp;type=recovery"'); expect(m.text).toContain('token_hash=T')
    expect(m.html + m.text).not.toMatch(/supabase/i)
  })
})

import { buildInviteEmail } from '../../supabase/functions/admin-users/lib'
describe('mail d’accès utilisateur', () => {
  it('identifiant et mot de passe provisoire présents, HTML échappé', () => {
    const m = buildInviteEmail({ nom: '<b>Noam</b>', email: 'a@b.fr', password: 'Xy&9<z', loginUrl: 'https://x.fr', baseUrl: 'https://x.fr', roleLabel: 'Opérateur' })
    expect(m.text).toContain('Xy&9<z'); expect(m.text).toContain('a@b.fr'); expect(m.html).toContain('Xy&amp;9&lt;z'); expect(m.html).not.toContain('<b>Noam')
    expect(m.html).toContain('href="https://x.fr"'); expect(m.subject).toBe('Eco Habitat : bienvenue'); expect(m.text).toContain('Bienvenue chez Eco Habitat.'); expect(m.text).toContain('Veuillez vous connecter via le bouton ci-dessous.'); expect(m.html).toContain('>Me connecter</a>'); expect(m.text).toContain('première connexion')
  })
})
