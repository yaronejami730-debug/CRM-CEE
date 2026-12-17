// Le lien du portail part toujours par e-mail ET par SMS (send-client-link). Si le SMS manque, on dit pourquoi au bureau.
export const pourquoiPasSms = (d: { sms_failed?: boolean; sms_absent?: string | null } | null) => d?.sms_failed ? 'le SMS n’a pas pu partir, réessaie' : d?.sms_absent === 'numero' ? 'pas de SMS : le numéro n’est pas un portable valide, corrige-le dans Infos du dossier' : d?.sms_absent === 'config' ? 'pas de SMS : service SMS non configuré' : ''


// Dernier lien envoyé par dossier, gardé en mémoire le temps de la session (jamais enregistré : la base ne garde que son empreinte).
// Sert au champ « Lien du portail » + « Copier » de la fiche, pour le recoller dans un SMS ou un WhatsApp.
const DERNIERS = new Map<string, string>()
export const memoriserLien = (dossierId: string, d: { link?: string } | null | undefined) => { if (d?.link) DERNIERS.set(dossierId, d.link) }
export const dernierLien = (dossierId: string) => DERNIERS.get(dossierId) ?? null
