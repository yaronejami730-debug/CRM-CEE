// Assureurs proposés sur la landing page (« Votre assureur »). Même liste que le portail (src/portal/assureurs.ts, « Autre » inclus),
// plus « Je ne sais pas ». Un test vitest vérifie que les deux listes restent identiques : modifier les deux ensemble.
export const ASSUREURS_LANDING = [
  'AXA', 'MAIF', 'MACIF', 'MMA', 'Groupama', 'Allianz', 'GMF', 'Matmut', 'Crédit Agricole Assurances (Pacifica)', 'Generali', 'Direct Assurance',
  'Aviva', 'AMV', 'April', 'Thelem', 'Maaf', 'Covéa', 'Hiscox', 'Leocare', 'Lemonade', 'Ornikar', 'L\'olivier Assurance', 'Wakam', 'SMA', 'Autre',
  'Je ne sais pas',
] as const
export type AssureurLanding = (typeof ASSUREURS_LANDING)[number]

/** Valeurs qui ne désignent pas un assureur précis : formulation générique dans les e-mails, rien de copié dans le dossier. */
export const ASSUREURS_INCONNUS: readonly string[] = ['Autre', 'Je ne sais pas']

export const isAssureurLanding = (v: unknown): v is AssureurLanding => typeof v === 'string' && (ASSUREURS_LANDING as readonly string[]).includes(v)
/** Nom de l'assureur à citer dans un e-mail, ou null si inconnu / « Autre ». */
export const assureurConnu = (v: string | null | undefined): string | null => (v && isAssureurLanding(v) && !ASSUREURS_INCONNUS.includes(v) ? v : null)
