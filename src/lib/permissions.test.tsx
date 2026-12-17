import { describe, expect, it } from 'vitest'
import { DEFAULT_ROLES, resolveRole, slugRole, type RoleDef } from './permissions'
import { navItems } from '../layout/nav'

const menu = (key: string, roles: RoleDef[] = DEFAULT_ROLES) => {
  const r = resolveRole(roles, { role: roles.find((x) => x.key === key)!.base, role_key: key })
  return navItems((p) => r.permissions.includes(p), r.base).map((i) => i.label)
}

describe('droits par défaut = ce que chaque rôle voyait déjà', () => {
  it('super administrateur : tout', () => expect(menu('admin')).toEqual(['Tableau de bord', 'Dossiers', 'Agenda', 'Leads', 'Stats', 'Cadeaux', 'Équipe', 'Réglages']))
  it('technicien : ses interventions seulement', () => expect(menu('technicien')).toEqual(['Interventions']))
  it('calibreur : calibrages seulement', () => expect(menu('calibreur')).toEqual(['Calibrages']))
  it('téléprospecteur : plus aucun écran (Appels supprimé)', () => expect(menu('telepro')).toEqual([]))
  it('opérateur : Dossiers en accueil', () => expect(navItems((p) => p === 'dossiers', 'operateur')).toMatchObject([{ label: 'Dossiers', to: '/' }]))
  it('technicien : son accueil reste « / »', () => expect(navItems((p) => p === 'dossiers', 'technicien')).toMatchObject([{ label: 'Interventions', to: '/' }]))
  it('admin : le tableau de bord est l’accueil, Dossiers sur /dossiers', () => expect(navItems(() => true, 'admin').slice(0, 2).map((i) => i.to)).toEqual(['/', '/dossiers']))
})

describe('rôles personnalisés', () => {
  const roles: RoleDef[] = [...DEFAULT_ROLES, { key: 'gestionnaire', label: 'Gestionnaire', base: 'technicien', system: false, permissions: ['dossiers', 'contacts'] }]
  it('menu selon les droits choisis', () => expect(menu('gestionnaire', roles)).toEqual(['Interventions', 'Équipe']))   // niveau technicien : l'écran « Dossiers » s'appelle « Interventions »
  it('rôle introuvable : retombe sur les droits d’origine du niveau, jamais plus', () => {
    expect(resolveRole(DEFAULT_ROLES, { role: 'technicien', role_key: 'supprime' }).permissions).toEqual(['dossiers'])
    expect(resolveRole(DEFAULT_ROLES, { role: 'technicien' }).key).toBe('technicien')
  })
  it('clé de rôle : sans accents, unique, valide pour la base', () => {
    expect(slugRole('Gestionnaire Été', [])).toBe('gestionnaire_ete')
    expect(slugRole('Technicien', ['technicien'])).toBe('technicien_2')
    expect(slugRole('123', [])).toBe('r123')
    expect(slugRole('!!!', [])).toBe('role')
    for (const l of ['Gestionnaire Été', '123', '!!!', 'x'.repeat(60)]) expect(slugRole(l, [])).toMatch(/^[a-z][a-z0-9_]{1,30}$/)
  })
})
