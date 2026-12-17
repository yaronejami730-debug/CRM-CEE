// Lecture de la carte grise / de l'attestation par l'IA (OpenAI), côté serveur. Logique pure testée par vitest, sans Deno ni réseau.
export const EXTRACT_SLOTS = ['cl_carte_grise', 'cl_memo_assurance'] as const

const STR = { type: ['string', 'null'] }
export const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['plaque', 'vin', 'marque', 'modele', 'annee', 'nom', 'prenom', 'adresse_carte_grise', 'assureur', 'n_contrat'],
  properties: { plaque: STR, vin: STR, marque: STR, modele: STR, annee: { type: ['integer', 'null'] }, nom: STR, prenom: STR, adresse_carte_grise: STR, assureur: STR, n_contrat: STR },
}

const PROMPT = `Tu lis un document français d'un véhicule : une carte grise (certificat d'immatriculation) ou une attestation / carte verte d'assurance auto.
Renvoie UNIQUEMENT les informations lisibles sur CE document, null pour tout ce qui est absent, illisible ou incertain. N'invente rien.
- plaque : immatriculation au format AA-123-AA. Carte grise : champ A (numéro d'immatriculation), JAMAIS un autre numéro. Attestation / carte verte : l'immatriculation du véhicule assuré, telle qu'écrite sur le document.
- vin : numéro d'identification du véhicule, 17 caractères (champ E)
- marque (D.1), modele : dénomination commerciale (D.3)
- annee : année de première mise en circulation (champ B), nombre à 4 chiffres
- nom, prenom : titulaire (carte grise : champ C.1) ou souscripteur (attestation) 
- adresse_carte_grise : adresse du titulaire écrite sur la carte grise (champ C.4.1), telle quelle ; ce n'est PAS l'adresse d'intervention, qui est demandée à part au client
- assureur : nom de la compagnie d'assurance (attestation uniquement)
- n_contrat : numéro de contrat ou de police (attestation uniquement)`

export function buildRequest(model: string, mime: 'image/jpeg' | 'application/pdf', b64: string) {
  const file = mime === 'application/pdf'
    ? { type: 'input_file', filename: 'document.pdf', file_data: `data:application/pdf;base64,${b64}` }
    : { type: 'input_image', image_url: `data:image/jpeg;base64,${b64}` }
  return { model, store: false, input: [{ role: 'user', content: [{ type: 'input_text', text: PROMPT }, file] }],
    text: { format: { type: 'json_schema', name: 'extraction', strict: true, schema: SCHEMA } } }
}

/** Texte JSON renvoyé par l'API Responses (output[].content[].text) → objet, ou null si illisible. */
export function parseResponse(body: unknown): Record<string, unknown> | null {
  try {
    const out = (body as { output?: { type?: string; content?: { type?: string; text?: string }[] }[] }).output ?? []
    for (const o of out) for (const c of o.content ?? []) if (c.type === 'output_text' && typeof c.text === 'string') {
      const j = JSON.parse(c.text)
      return j && typeof j === 'object' && !Array.isArray(j) ? (j as Record<string, unknown>) : null
    }
  } catch { /* réponse inattendue : on ne remplit rien */ }
  return null
}

export function bytesToBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
