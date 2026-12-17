import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildWelcomeLinkEmail, generateEmail, generatePassword, parseNewUser, ROLES } from '../../supabase/functions/admin-users/lib'

describe('admin-users : entrée', () => {
  it('accepte une demande valide et normalise', () => {
    const r = parseNewUser({ email: '  Jean.Dupont@Exemple.FR ', nom: '  Jean   Dupont ', role: 'technicien' })
    expect(r).toEqual({ ok: true, user: { email: 'jean.dupont@exemple.fr', nom: 'Jean Dupont', role: 'technicien' } })
  })
  it('refuse e-mail, nom ou rôle invalides', () => {
    for (const b of [null, 'x', {}, { email: 'pas-un-mail', nom: 'Jean', role: 'admin' }, { email: 'a@b.fr', nom: 'J', role: 'admin' },
      { email: 'a@b.fr', nom: 'Jean', role: 'Super Admin' }, { email: 'a@b.fr', nom: 'Jean', role: 'a;drop' }, { email: 'a@b.fr', nom: 'Jean', role: '' }, { email: 'a@b.fr', nom: 'x'.repeat(81), role: 'admin' },
      { email: 'a b@c.fr', nom: 'Jean', role: 'admin' }, { email: 'a@b.fr', nom: 'Jean', role: ['admin'] }])
      expect(parseNewUser(b).ok).toBe(false)
  })
  it('les 4 rôles d\'origine restent connus ; un rôle personnalisé passe par sa clé', () => {
    expect(parseNewUser({ email: 'a@b.fr', nom: 'Jean', role: 'gestionnaire' }).ok).toBe(true)
    expect([...ROLES].sort()).toEqual(['admin', 'calibreur', 'operateur', 'technicien', 'telepro'])
  })
})

describe('admin-users : identifiant généré', () => {
  it('e-mail et nom facultatifs', () => {
    expect(parseNewUser({ role: 'telepro' })).toEqual({ ok: true, user: { email: '', nom: '', role: 'telepro' } })
    expect(parseNewUser({ role: 'admin', email: '', nom: '' }).ok).toBe(true)
  })
  it('identifiant lisible, sans accents, avec 4 chiffres', () => {
    expect(generateEmail('Noam', 'admin')).toMatch(/^noam\.\d{4}@expresspb\.app$/)
    expect(generateEmail('Élodie Dupont-Müller', 'telepro')).toMatch(/^elodie\.dupont\.muller\.\d{4}@expresspb\.app$/)
    expect(generateEmail('', 'calibreur')).toMatch(/^calibreur\.\d{4}@expresspb\.app$/)
    expect(generateEmail('!!!', 'admin')).toMatch(/^admin\.\d{4}@/)
  })
})

describe('admin-users : mot de passe choisi', () => {
  const base = { email: 'a@b.fr', nom: 'Jean', role: 'technicien' }
  it('accepte 12 à 72 caractères et le transmet', () => {
    expect(parseNewUser({ ...base, password: 'x'.repeat(12) })).toEqual({ ok: true, user: { ...base, password: 'x'.repeat(12) } })
    expect(parseNewUser({ ...base, password: 'x'.repeat(72) }).ok).toBe(true)
  })
  it('refuse trop court, trop long ou non texte ; vide = généré', () => {
    for (const password of ['x'.repeat(11), 'x'.repeat(73), 12345678901234, ['x'.repeat(12)]]) expect(parseNewUser({ ...base, password }).ok).toBe(false)
    expect(parseNewUser({ ...base, password: '' })).toEqual({ ok: true, user: base })
  })
})

describe('admin-users : mot de passe temporaire', () => {
  it('16 caractères, avec majuscule, minuscule, chiffre et symbole, sans caractères ambigus', () => {
    for (let i = 0; i < 300; i++) {
      const p = generatePassword()
      expect(p).toHaveLength(16)
      expect(p).toMatch(/[A-Z]/); expect(p).toMatch(/[a-z]/); expect(p).toMatch(/[0-9]/); expect(p).toMatch(/[#$%&*+\-=?@]/)
      expect(p).not.toMatch(/[0OIl1]/)
    }
  })
  it('jamais deux fois le même', () => {
    expect(new Set(Array.from({ length: 500 }, () => generatePassword())).size).toBe(500)
  })
  it('longueur configurable et jamais en dessous des 4 classes', () => {
    expect(generatePassword(20)).toHaveLength(20)
    expect(generatePassword(4)).toHaveLength(4)
  })
})

describe('admin-users : garde-fous de la fonction', () => {
  const src = readFileSync('supabase/functions/admin-users/index.ts', 'utf8')
  it('vérifie le jeton, puis is_admin (MFA) avant toute création', () => {
    expect(src.indexOf('/auth/v1/user')).toBeGreaterThan(-1)
    expect(src.indexOf('rpc/is_admin')).toBeGreaterThan(src.indexOf('/auth/v1/user'))
    expect(src.indexOf('/auth/v1/admin/users')).toBeGreaterThan(src.indexOf('rpc/is_admin'))
  })
  it('ne journalise jamais le mot de passe et annule la création si le profil échoue', () => {
    expect(src).toMatch(/details: \{ cible: created\.id, role \}/)
    expect(src).toMatch(/method: 'DELETE'/)
  })
})

describe('admin-users : mail de bienvenue avec lien', () => {
  it('la personne crée son mot de passe : bouton + lien, aucun mot de passe dans le mail', () => {
    const m = buildWelcomeLinkEmail({ nom: 'Yarone', email: 'y@exemple.fr', link: 'https://www.expressparebrise.io/reset-password?token_hash=abc&type=recovery', baseUrl: 'https://www.expressparebrise.io', roleLabel: 'Technicien' })
    expect(m.subject).toContain('créez votre mot de passe'); expect(m.text).toContain('Créer mon mot de passe : https://www.expressparebrise.io/reset-password?token_hash=abc')
    expect(m.text).not.toMatch(/provisoire/i); expect(m.html).toContain('Créer mon mot de passe'); expect(m.html).toContain('Votre rôle : Technicien.'.replace('Votre rôle : ', ''))
  })
})
