// Lecture d'un extrait Kbis par l'IA (création d'un partenaire technicien) : logique pure, testée par vitest. Le Kbis n'est jamais conservé.
const STR = { type: ['string', 'null'] }
export const KBIS_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['raison_sociale', 'siren', 'siret', 'forme_juridique', 'adresse', 'code_postal', 'ville', 'dirigeant_prenom', 'dirigeant_nom', 'date_immatriculation', 'activite'],
  properties: { raison_sociale: STR, siren: STR, siret: STR, forme_juridique: STR, adresse: STR, code_postal: STR, ville: STR, dirigeant_prenom: STR, dirigeant_nom: STR, date_immatriculation: STR, activite: STR },
}
export const KBIS_PROMPT = `Tu lis un extrait Kbis français (ou un avis de situation INSEE / extrait d'immatriculation au RNE). Renvoie uniquement ce qui est écrit, sans rien inventer ; null si absent ou illisible.
- raison_sociale : dénomination ou nom commercial de l'entreprise (pour une entreprise individuelle : nom de l'entrepreneur ou nom commercial)
- siren : 9 chiffres sans espace ; siret : 14 chiffres sans espace (siège ou établissement principal) s'il figure
- forme_juridique (SAS, SARL, EI, EURL…), adresse (numéro et rue du siège), code_postal, ville
- dirigeant_prenom, dirigeant_nom : le premier dirigeant / gérant / président / entrepreneur cité
- date_immatriculation au format AAAA-MM-JJ ; activite : activité principale en quelques mots`

export function buildKbisRequest(model: string, mime: 'image/jpeg' | 'image/png' | 'application/pdf', b64: string) {
  const file = mime === 'application/pdf'
    ? { type: 'input_file', filename: 'kbis.pdf', file_data: `data:application/pdf;base64,${b64}` }
    : { type: 'input_image', image_url: `data:${mime};base64,${b64}` }
  return { model, store: false, input: [{ role: 'user', content: [{ type: 'input_text', text: KBIS_PROMPT }, file] }],
    text: { format: { type: 'json_schema', name: 'kbis', strict: true, schema: KBIS_SCHEMA } } }
}

export interface Kbis { raison_sociale: string | null; siren: string | null; siret: string | null; forme_juridique: string | null; adresse: string | null; code_postal: string | null; ville: string | null; dirigeant_prenom: string | null; dirigeant_nom: string | null; date_immatriculation: string | null; activite: string | null }
const txt = (v: unknown, max = 160): string | null => (typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ').slice(0, max) : null)
const chiffres = (v: unknown, n: number): string | null => { const d = typeof v === 'string' ? v.replace(/\D/g, '') : ''; return d.length === n ? d : null }
/** Nettoie la lecture de l'IA : SIREN 9 chiffres, SIRET 14 chiffres (et cohérent avec le SIREN), textes courts, nom du dirigeant en capitales de début */
export function nettoyerKbis(raw: Record<string, unknown> | null): Kbis | null {
  if (!raw) return null
  const siren = chiffres(raw.siren, 9)
  let siret = chiffres(raw.siret, 14)
  if (siret && siren && !siret.startsWith(siren)) siret = null
  const nomPropre = (v: unknown) => { const t = txt(v, 60); return t ? t.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (m) => m.toUpperCase()) : null }
  const k: Kbis = { raison_sociale: txt(raw.raison_sociale, 120), siren, siret, forme_juridique: txt(raw.forme_juridique, 40), adresse: txt(raw.adresse), code_postal: chiffres(raw.code_postal, 5),
    ville: txt(raw.ville, 80), dirigeant_prenom: nomPropre(raw.dirigeant_prenom), dirigeant_nom: nomPropre(raw.dirigeant_nom), date_immatriculation: /^\d{4}-\d{2}-\d{2}$/.test(String(raw.date_immatriculation ?? '')) ? String(raw.date_immatriculation) : null, activite: txt(raw.activite, 120) }
  return Object.values(k).some((v) => v) ? k : null
}

/** Corps de la requête du CRM : { mime, data (base64) }, 8 Mo au plus une fois décodé */
export function parseKbisRequest(text: string): { ok: true; mime: 'image/jpeg' | 'image/png' | 'application/pdf'; b64: string } | { ok: false; error: string } {
  try {
    const j = JSON.parse(text) as { mime?: unknown; data?: unknown }
    if (j.mime !== 'image/jpeg' && j.mime !== 'image/png' && j.mime !== 'application/pdf') return { ok: false, error: 'Format accepté : photo (JPEG, PNG) ou PDF.' }
    if (typeof j.data !== 'string' || !/^[A-Za-z0-9+/=]+$/.test(j.data)) return { ok: false, error: 'Fichier invalide.' }
    if (j.data.length > 11_000_000) return { ok: false, error: 'Fichier trop lourd (8 Mo au plus).' }
    return { ok: true, mime: j.mime, b64: j.data }
  } catch { return { ok: false, error: 'Requête invalide.' } }
}
