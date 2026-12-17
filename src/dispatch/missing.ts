import type { Dossier } from '../dossiers/types'

type Req = Pick<Dossier, 'plaque' | 'vin' | 'marque' | 'modele' | 'annee' | 'client_nom' | 'client_telephone' | 'client_adresse' | 'client_email' | 'assureur' | 'n_sinistre' | 'date_sinistre' | 'date_declaration' | 'franchise'> & { client_prenom?: string | null }

const blank = (v: unknown) => v == null || String(v).trim() === ''

/** Informations indispensables avant d'envoyer un dossier au technicien (libellés affichés à l'opérateur). Côté sinistre, seule la date du sinistre est obligatoire : assureur, n° de sinistre, date de déclaration et franchise viendront de Réseauglass (facultatifs pour l'instant). */
const REQUIRED: [label: string, ok: (d: Req) => boolean][] = [
  ['plaque', (d) => !blank(d.plaque)],
  ['marque', (d) => !blank(d.marque)],
  ['modèle', (d) => !blank(d.modele)],
  ['année', (d) => !blank(d.annee)],
  ['prénom du client', (d) => !blank(d.client_prenom)],
  ['nom du client', (d) => !blank(d.client_nom)],
  ['téléphone', (d) => !blank(d.client_telephone)],
  ['adresse d’intervention', (d) => !blank(d.client_adresse)],
  ['e-mail', (d) => !blank(d.client_email)],
  ['date du sinistre', (d) => !blank(d.date_sinistre)],
]

/** Libellés des informations qui manquent (liste vide = le dossier peut partir). */
export const missingForTech = (d: Req): string[] => REQUIRED.filter(([, ok]) => !ok(d)).map(([label]) => label)

/** « Il manque : VIN, téléphone et franchise » */
export const missingText = (m: string[]): string => `Il manque : ${m.length > 1 ? `${m.slice(0, -1).join(', ')} et ${m[m.length - 1]}` : m[0]}`
