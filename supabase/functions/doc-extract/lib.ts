// Lecture manuelle d'un avis d’impôt / d'une attestation depuis le CRM : logique pure (testée par vitest), sans Deno ni réseau.
export type DocKindLu = 'carte_grise' | 'attestation'
/** Types de pièces du client (dossier_documents.kind) lisibles par l'IA */
export const KIND_DB: Record<DocKindLu, string> = { carte_grise: 'carte_grise_client', attestation: 'attestation_client' }
/** Champs que l'IA doit trouver sur chaque pièce */
export const CHAMPS_ATTENDUS: Record<DocKindLu, string[]> = {
  carte_grise: ['plaque', 'vin', 'marque', 'modele', 'annee', 'nom', 'prenom', 'adresse_carte_grise'],
  attestation: ['assureur', 'n_contrat', 'nom', 'prenom'],
}
export const CHAMP_LABEL: Record<string, string> = {
  plaque: 'Immatriculation', vin: 'VIN', marque: 'Marque', modele: 'Modèle', annee: 'Année', nom: 'Nom', prenom: 'Prénom', adresse: 'Adresse', adresse_carte_grise: 'Adresse de l’avis d’impôt', assureur: 'Assureur', n_contrat: 'N° de contrat',
}
export const parseRequest = (text: string): { ok: true; dossier: string; kind: DocKindLu } | { ok: false } => {
  try {
    const j = JSON.parse(text.length > 500 ? '' : text) as { dossier_id?: unknown; kind?: unknown }
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    if (typeof j.dossier_id === 'string' && uuid.test(j.dossier_id) && (j.kind === 'carte_grise' || j.kind === 'attestation')) return { ok: true, dossier: j.dossier_id, kind: j.kind }
  } catch { /* requête invalide */ }
  return { ok: false }
}

export type RaisonEchec = 'credit' | 'debit' | 'cle' | 'modele' | 'illisible' | 'autre'
export const MESSAGE_ECHEC: Record<RaisonEchec, string> = {
  credit: 'Le compte OpenAI n’a plus de crédit (ou son plafond est atteint). Vérifie Billing et Limits sur platform.openai.com.',
  debit: 'OpenAI limite le nombre de demandes. Réessaie dans une minute.',
  cle: 'La clé OpenAI est refusée. Vérifie le secret OPENAI_API_KEY.',
  modele: 'Le modèle demandé n’est pas accessible avec cette clé.',
  illisible: 'Le document n’a pas pu être lu (photo trop floue ou format non reconnu).',
  autre: 'La lecture a échoué. Réessaie, ou saisis les champs à la main.',
}
/** 12/12/2026 : lit le corps d'erreur d'OpenAI et journalise son code et son message (tronqué, jamais le document envoyé),
 *  pour savoir pourquoi un modèle est refusé (« model_not_found », projet sans accès au modèle…). */
export async function lireErreurOpenAI(o: Response, model: string): Promise<unknown> {
  const body = await o.json().catch(() => null) as { error?: { code?: unknown; type?: unknown; message?: unknown } } | null
  console.log(JSON.stringify({ erreur: 'openai-detail', status: o.status, model, code: String(body?.error?.code ?? body?.error?.type ?? ''), message: String(body?.error?.message ?? '').slice(0, 240) }))
  return body
}
/** Réponse d'erreur de l'API OpenAI (statut HTTP + corps JSON) → raison lisible. Les messages d'OpenAI ne sont jamais renvoyés tels quels. */
export function raisonEchec(status: number, body: unknown): RaisonEchec {
  const e = ((body as { error?: { code?: unknown; type?: unknown } } | null)?.error ?? {}) as { code?: unknown; type?: unknown }
  const code = String(e.code ?? e.type ?? '')
  if (code === 'insufficient_quota' || code === 'billing_hard_limit_reached') return 'credit'
  if (code === 'rate_limit_exceeded' || (status === 429 && code !== 'insufficient_quota')) return 'debit'
  if (status === 401 || code === 'invalid_api_key') return 'cle'
  if (status === 404 || code === 'model_not_found') return 'modele'
  if (status === 400) return 'illisible'
  return 'autre'
}

const plein = (v: unknown) => v !== null && v !== undefined && String(v).trim() !== ''
/** Bilan d'une lecture : ce que l'IA a lu, ce qui a été écrit dans le dossier, ce qui était déjà saisi (non écrasé), ce qui n'a pas été lu */
export function bilan(kind: DocKindLu, data: Record<string, unknown> | null, remplis: string[]): { lus: string[]; remplis: string[]; deja_saisis: string[]; non_lus: string[] } {
  const attendus = CHAMPS_ATTENDUS[kind]
  const lus = attendus.filter((c) => plein(data?.[c]))
  return { lus, remplis: attendus.filter((c) => remplis.includes(c)), deja_saisis: lus.filter((c) => !remplis.includes(c)), non_lus: attendus.filter((c) => !lus.includes(c)) }
}
