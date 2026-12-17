// Réponses au questionnaire du sinistre (28/11/2026) : les mêmes mots dans l'app de saisie et dans le CRM.
const fr = (d: string | null | undefined) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '')
const jourParis = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(iso))

/** « Sinistre déjà déclaré à l'assurance ? » : Non → la saisie met la date du jour ; Oui → la date donnée par le client */
export function reponseDeclaration(dateDeclaration: string | null | undefined, creeLe: string | null | undefined): string | null {
  if (!dateDeclaration) return null
  // 15/12/2026 (propriétaire) : juste Oui / Non, sans date (« Non » = c'est nous qui déclarons, le jour où le bureau le fait)
  if (creeLe && dateDeclaration.slice(0, 10) === jourParis(creeLe)) return 'Non · déclaré par nous'
  return 'Oui'
}
export const dateSinistre = (d: string | null | undefined) => fr(d) || null
