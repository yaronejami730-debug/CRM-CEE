import type { ReactNode } from 'react'
import { Calculator, FolderOpen, Calendar, LayoutDashboard, Megaphone, ScanLine, Settings, Users } from '../ui/icons'
// 16/12/2026 : icône Gift prise directement dans lucide-react (import nominatif, embarquée seule ; pas encore dans ui/icons)
import { Gift } from 'lucide-react'
import type { Perm } from '../lib/permissions'
import type { Role } from '../dossiers/types'

export interface NavItem { to: string; label: string; short?: string; icon: ReactNode; end?: boolean; perm: Perm; admin?: boolean; plus?: boolean; actifSur?: string }
// Menu (21/11/2026, après audit) : Tableau de bord (page d'accueil « Aujourd'hui »), Dossiers, Agenda ; le reste dans « Plus ».
// Appels, Leads et Prospection supprimés (plus de landing, plus de leads).
const ITEMS: NavItem[] = [
  { to: '/', label: 'Tableau de bord', short: 'Accueil', icon: <LayoutDashboard />, end: true, perm: 'tableau_de_bord' },
  { to: '/dossiers', label: 'Dossiers', icon: <FolderOpen />, perm: 'dossiers', actifSur: '/dossiers' },
  { to: '/agenda', label: 'Agenda', short: 'Agenda', icon: <Calendar />, perm: 'tableau_de_bord' },
  // 28/11/2026 : leads LeadGold (Meta, Google), mêmes que l'app de saisie
  { to: '/leads', label: 'Leads', short: 'Leads', icon: <Megaphone />, perm: 'tableau_de_bord' },
  // 25/11/2026 : le calculateur de marge est dans chaque dossier (onglet « Marge ») ; ici, les statistiques
  { to: '/stats', label: 'Stats', short: 'Stats', icon: <Calculator />, perm: 'tableau_de_bord', admin: true },
  // 16/12/2026 (demande du propriétaire) : suivi comptable des cadeaux remis aux clients (attestations, export) ; admin, dans « Plus »
  { to: '/cadeaux', label: 'Cadeaux', short: 'Cadeaux', icon: <Gift />, perm: 'tableau_de_bord', admin: true, plus: true },
  { to: '/contacts', label: 'Équipe', short: 'Équipe', icon: <Users />, perm: 'contacts', plus: true },
  { to: '/reglages', label: 'Réglages', icon: <Settings />, perm: 'reglages', plus: true },
]

/** Le tableau de bord sert d'accueil au bureau (admin, opérateur… qui y ont droit), jamais au technicien ni au calibreur. */
export const accueilTableauDeBord = (can: (p: Perm) => boolean, role: Role) => can('tableau_de_bord') && role !== 'technicien' && role !== 'calibreur'

// Écrans du menu pour ce rôle. Sans tableau de bord (technicien, calibreur, opérateur par défaut), « Dossiers » est l'accueil (/) :
// « Interventions » pour un technicien, « Calibrages » pour un calibreur.
export function navItems(can: (p: Perm) => boolean, role: Role): NavItem[] {
  const dash = accueilTableauDeBord(can, role)
  return ITEMS.filter((i) => can(i.perm) && (!i.admin || role === 'admin') && (i.to !== '/' || dash)).map((i) => {
    if (i.to !== '/dossiers' || dash) return i
    const accueil = { ...i, to: '/', end: true }
    return role === 'calibreur' ? { ...accueil, label: 'Calibrages', icon: <ScanLine /> } : role === 'technicien' ? { ...accueil, label: 'Interventions', short: 'Chantiers' } : accueil
  })
}
