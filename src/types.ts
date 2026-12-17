// Contacts internes : nos employés, nos partenaires techniciens (sociétés sous-traitantes) et les calibreurs.
export const TYPES = ['Technicien', 'Partenaire technicien', 'Calibreur', "Apporteur d'affaires"] as const
// Anciens types, conservés pour les fiches existantes mais plus proposés
export const TYPES_ANCIENS = ['Partenaire', 'Support / Fournisseur', 'À contacter'] as const
export const STATUTS = ['Actif', 'À contacter', 'En attente', 'Inactif'] as const
export type ContactType = (typeof TYPES)[number] | (typeof TYPES_ANCIENS)[number]
/** Libellé court d'un type (le technicien est « interne », le partenaire a sa propre société) */
export const TYPE_HINT: Record<string, string> = { Technicien: 'Employé Eco Habitat', 'Partenaire technicien': 'Société sous-traitante (camion, matériel)', Calibreur: 'Calibrage ADAS', "Apporteur d'affaires": 'Ramène des clients avec son lien (commission)' }
export type Statut = (typeof STATUTS)[number]

export interface Contact {
  id: string
  nom: string
  prenom: string
  entreprise: string | null
  type: ContactType
  telephone: string | null
  whatsapp: string | null
  email: string | null
  ville: string | null
  site_web?: string | null
  statut: Statut
  notes: string | null
  created_at: string
}

export type ContactInput = Omit<Contact, 'id' | 'created_at'>

// Onglets de filtre : libellé pluriel + type associé
export const TABS: { key: 'Tous' | ContactType; label: string }[] = [
  { key: 'Tous', label: 'Tous' },
  { key: 'Technicien', label: 'Techniciens' },
  { key: 'Partenaire technicien', label: 'Partenaires techniciens' },
  { key: 'Calibreur', label: 'Calibreurs' },
  { key: "Apporteur d'affaires", label: 'Apporteurs d’affaires' },
]

export const TYPE_CLASS: Record<ContactType, string> = {
  Technicien: 't-tech',
  'Partenaire technicien': 't-part',
  Partenaire: 't-part',
  Calibreur: 't-cal',
  "Apporteur d'affaires": 't-part',
  'Support / Fournisseur': 't-supp',
  'À contacter': 't-todo',
}

// Adresse email stricte : refuse tout ce qui permettrait d'ajouter des paramètres au lien mailto (?bcc=, &body=…)
export const okEmail = (e: string) => /^[^\s@?&,;<>]+@[^\s@?&,;<>]+\.[^\s@?&,;<>]+$/.test(e)
export const mailHref = (e: string) => (okEmail(e.trim()) ? `mailto:${e.trim()}` : undefined)
export const webHref = (u: string) => (/^https?:\/\//i.test(u) ? u : `https://${u}`)

export const digits = (s: string) => s.replace(/[^\d+]/g, '')

export function telHref(n: string) {
  return `tel:${digits(n)}`
}

// Numéro international sans "+" pour wa.me ; 0X… => 33X… (France)
export function waHref(n: string) {
  let d = n.replace(/[^\d+]/g, '')
  if (d.startsWith('+')) d = d.slice(1)
  else if (d.startsWith('00')) d = d.slice(2)
  else if (d.startsWith('0')) d = '33' + d.slice(1)
  return `https://wa.me/${d}`
}

export const displayName = (c: Pick<Contact, 'prenom' | 'nom' | 'email' | 'entreprise'>) =>
  `${c.prenom} ${c.nom}`.trim() || c.entreprise || c.email || 'Sans nom'

export const initials = (c: Pick<Contact, 'prenom' | 'nom' | 'email' | 'entreprise'>) => {
  const n = `${c.prenom[0] ?? ''}${c.nom[0] ?? ''}`
  return n || (c.entreprise?.[0] ?? c.email?.[0] ?? '?')
}
