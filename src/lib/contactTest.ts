/** Contact de test du propriétaire : le seul qui peut être saisi plusieurs fois (jamais compté en doublon).
 *  Numéro 07 83 25 91 57, ou e-mail « yaronejami… » (yaronejami26, yaronejami730, …). Tout autre numéro ou e-mail déjà connu est bloqué.
 *  Même règle côté base : index partiel leads_phone_uq (supabase/68_contact_test.sql). */
export const TEST_PHONE_NORM = '33783259157'
export function isTestContact(telephone: string, email?: string | null): boolean {
  const d = telephone.replace(/\D/g, '')
  const norm = d.startsWith('00') ? d.slice(2) : d.length === 10 && d.startsWith('0') ? '33' + d.slice(1) : d
  return norm === TEST_PHONE_NORM || /^yaron[e]?[._-]?jami/i.test((email ?? '').trim())
}

/** Un même client (même téléphone ou même e-mail) peut avoir plusieurs voitures : nombre de dossiers en cours autorisés. Miroir : supabase/functions/saisie-dossier/lib.ts */
export const MAX_DOSSIERS_CLIENT = 4
