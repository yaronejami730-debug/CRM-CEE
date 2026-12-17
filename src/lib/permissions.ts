import type { Role } from '../dossiers/types'

// Écrans que l'on peut autoriser ou non, rôle par rôle (réglable dans Réglages → Rôles et droits)
export const PERMS = [
  { key: 'dossiers', label: 'Dossiers', desc: 'Liste et fiches des dossiers (écran « Calibrages » pour un calibreur)' },
  { key: 'tableau_de_bord', label: 'Tableau de bord et agenda', desc: 'Page d’accueil « Aujourd’hui », agenda et calculateur de marge' },
  { key: 'contacts', label: 'Équipe', desc: 'Techniciens, partenaires techniciens, calibreurs, apporteurs' },
  { key: 'reglages', label: 'Menu Réglages', desc: 'Accès au menu des réglages' },
  { key: 'utilisateurs', label: 'Utilisateurs et rôles', desc: 'Créer des comptes, changer les rôles et les droits' },
  { key: 'modeles', label: 'Tarifs, modèles et parkings', desc: 'Tarifs partenaires, facturation, parkings, checklist et en-tête des exports' },
  { key: 'rgpd', label: 'RGPD et conservation', desc: 'Durée de conservation, suppression des dossiers anciens' },
] as const
export type Perm = (typeof PERMS)[number]['key']

// Niveau d'accès aux données : c'est lui que les règles de sécurité de la base appliquent
export const BASES: { key: Role; label: string; desc: string }[] = [
  { key: 'technicien', label: 'Technicien', desc: 'Ses propres dossiers uniquement' },
  { key: 'calibreur', label: 'Calibreur', desc: 'Dossiers qui lui sont confiés, données client masquées' },
  { key: 'telepro', label: 'Téléprospecteur', desc: 'Ancien rôle des appels (supprimés) : aucun dossier, aucun écran' },
  { key: 'operateur', label: 'Opérateur', desc: 'Crée et modifie les dossiers, envoie les liens client, gère les documents (ne force pas les statuts, ne gère pas les comptes)' },
  { key: 'admin', label: 'Administrateur', desc: 'Accès complet aux données' },
]

export interface RoleDef { key: string; label: string; base: Role; permissions: string[]; system: boolean }

// Même contenu que supabase/17_roles.sql : ce que chaque rôle avait déjà avant les rôles configurables
export const DEFAULT_ROLES: RoleDef[] = [
  { key: 'admin', label: 'Super administrateur', base: 'admin', system: true, permissions: PERMS.map((p) => p.key) },
  { key: 'technicien', label: 'Technicien', base: 'technicien', system: true, permissions: ['dossiers'] },
  { key: 'calibreur', label: 'Calibreur', base: 'calibreur', system: true, permissions: ['dossiers'] },
  { key: 'telepro', label: 'Téléprospecteur', base: 'telepro', system: true, permissions: [] },
  { key: 'operateur', label: 'Opérateur', base: 'operateur', system: true, permissions: ['dossiers'] },
]

// Rôle d'un profil : par sa clé, sinon par son niveau. Jamais de droits « par défaut » élargis si le rôle est introuvable.
export function resolveRole(roles: RoleDef[], profile: { role: Role; role_key?: string | null }): RoleDef {
  return roles.find((r) => r.key === (profile.role_key ?? profile.role))
    ?? DEFAULT_ROLES.find((r) => r.key === profile.role)!
}

export const slugRole = (label: string, taken: string[]) => {
  const base = label.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^[0-9]/, 'r$&').slice(0, 24) || 'role'
  let k = base, i = 2
  while (taken.includes(k)) k = `${base}_${i++}`
  return k
}
