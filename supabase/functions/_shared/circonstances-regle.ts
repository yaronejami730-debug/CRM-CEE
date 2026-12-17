// Circonstances et lieu du sinistre : règles de validation (02/12/2026, demande du propriétaire).
// « Il ne peut pas valider le dossier si les circonstances ne sont pas un minimum cohérentes » : une vraie phrase qui dit CE QUI S'EST PASSÉ
// (cause ou dégât : caillou, choc, vandalisme, grêle, fissure…). Le lieu = une ville ou un code postal (pas « autoroute »).
// Logique pure, partagée par l'app de saisie (front), la fonction saisie-dossier et la relance « circonstances manquantes ». Testée par vitest.

// 07/12/2026 (demande du propriétaire) : plus de phrase complète exigée, 2-3 mots suffisent (« caillou autoroute », « pare-brise fissuré »)
// 09/12/2026 (demande du propriétaire) : obligatoire, mais un seul mot suffit (« caillou », « fissure »)
export const CIRCONSTANCES_MIN = 3
export const CIRCONSTANCES_MOTS = 1

/** Ce qui s'est passé : une cause ou un dégât (au moins un de ces mots) */
export const EVENEMENT = /(caillou|gravill|gravier|pierre|projet|projection|impact|choc|cogn|heurt|percut|accident|collision|accroch|fissur|f[eê]l|cass|(?<!pare[- ])\bbris(?:é|ée|és|ées)(?![a-z])|[ée]clat|[ée]toile|ray[ée]|vandal|d[ée]grad|effraction|\bvol\b|vol[ée]|gr[eê]l|temp[eê]te|branche|arbre|tomb|chute|ballon|frapp|lanc[ée]|jet[ée]|craqu|explos|fendu|fente|trou|gel[ée]?\b|givre|chaleur|coup\b|coup de|marche arri[eè]re|rentr[ée] dans|manœuvre|manoeuvre|agress|bless|d[ée]coll|infiltr|perc[ée]|endommag|ab[iî]m|d[ée]t[ée]rior|sinistre)/i
const MOTS_VIDES = /^(test|essai|ras|rien|nc|na|n\/a|inconnu|xx+|aaa+|azerty|qsdf|voir( client)?|idem|\.+|-+|ok)$/i

export type Verdict = { ok: true } | { ok: false; raison: string }

export function verifierCirconstances(brut: string | null | undefined): Verdict {
  const t = (brut ?? '').replace(/\s+/g, ' ').trim()
  if (!t) return { ok: false, raison: 'Les circonstances sont obligatoires.' }
  if (MOTS_VIDES.test(t)) return { ok: false, raison: 'Écrivez de vraies circonstances (pas « test » ni « RAS »).' }
  const mots = t.toLowerCase().match(/[a-zà-öø-ÿœæ]{2,}/gi) ?? []
  if (t.length < CIRCONSTANCES_MIN || mots.length < CIRCONSTANCES_MOTS) return { ok: false, raison: 'Trop court : un mot suffit (ex. « caillou », « fissure »).' }
  if (/(\p{L})\1{3,}/iu.test(t)) return { ok: false, raison: 'Ce ne sont pas de vrais mots : écrivez ce qui s’est passé (un mot suffit).' }
  const sansVoyelle = mots.filter((m) => m.length >= 4 && !/[aeiouyàâäéèêëîïôöùûüœæ]/i.test(m)).length
  if (sansVoyelle / mots.length > 0.5) return { ok: false, raison: 'Ce ne sont pas de vrais mots : écrivez ce qui s’est passé (un mot suffit).' }
  return { ok: true }
}
export const circonstancesOk = (t: string | null | undefined) => verifierCirconstances(t).ok

/** Lieu du sinistre : une ville ou un code postal (choisi dans la liste, ou contenant un code postal à 5 chiffres) */
export function lieuOk(lieu: string | null | undefined, insee: string | null | undefined): boolean {
  const l = (lieu ?? '').trim()
  if (!l) return false
  return !!(insee && /^\d[\dAB]\d{3}$/.test(insee)) || /\b(?:[0-8]\d|9[0-8]|2[AB])\d{3}\b/i.test(l)
}
export const LIEU_AIDE = '(l’endroit où c’est arrivé : la ville ou le code postal, ex. « Meaux (77100) ». Pas « autoroute » ni « parking ».)'
export const LIEU_ERREUR = 'Le lieu du sinistre doit être une ville ou un code postal : choisissez la ville dans la liste.'
