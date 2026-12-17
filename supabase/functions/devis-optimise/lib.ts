// Optimisation du devis Réseau Glace (30/11/2026, module 2 du cahier des charges « règle des 500 € »). Logique pure, testée par vitest.
// Deux appels : « lire » (extraire les lignes du devis importé, sans rien changer) et « analyser » (l'IA, avec recherche web, PROPOSE
// des lignes manquantes ou des alignements légitimes ; elle ne modifie jamais le devis ; rien n'est ajouté sans case cochée par l'humain).

export const PROMPT_LIRE = `Tu lis un devis français de remplacement de vitrage automobile (souvent édité pour Réseau Glace / RéseauGlass).
Recopie CHAQUE ligne telle qu'écrite, sans rien inventer ni recalculer : désignation, référence (null si absente), quantité, prix unitaire HT, total HT.
Ajoute total_ht, total_tva, total_ttc du devis s'ils sont écrits (sinon null). Nombres décimaux avec un point.`

export const SCHEMA_LIRE = {
  type: 'object', additionalProperties: false, required: ['lignes', 'total_ht', 'total_tva', 'total_ttc'],
  properties: {
    lignes: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['designation', 'reference', 'quantite', 'prix_ht', 'total_ht'],
      properties: { designation: { type: 'string' }, reference: { type: ['string', 'null'] }, quantite: { type: ['number', 'null'] }, prix_ht: { type: ['number', 'null'] }, total_ht: { type: ['number', 'null'] } } } },
    total_ht: { type: ['number', 'null'] }, total_tva: { type: ['number', 'null'] }, total_ttc: { type: ['number', 'null'] },
  },
}

// Prompt système imposé par le propriétaire (cahier des charges, module 2 point 3), mot pour mot sur le fond.
export const PROMPT_SYSTEME = `Tu es un expert en chiffrage bris de glace automobile en France. Tu analyses un devis de remplacement de vitrage destiné à un assureur, facturé via un réseau de gestion de sinistres. Ton rôle est uniquement de PROPOSER des lignes manquantes ou des alignements légitimes. Tu ne modifies jamais le devis toi-même.

Méthode :
a) Lis le devis ligne par ligne et identifie le véhicule exact.
b) Compare avec ce qu'un chiffrage complet contient pour ce véhicule et ce vitrage : pièces réellement nécessaires à la pose, opérations de dépose/repose prévues au barème constructeur, calibrage si le véhicule a une caméra.
c) Tiens compte de l'assureur et du réseau indiqués : ne propose que ce que cet assureur prend habituellement en charge en bris de glace.
d) Si une information te manque (équipement du véhicule, temps barème, pratique de l'assureur), fais une recherche web. Cite ta source dans la réponse.

Règles strictes :
- Ne jamais proposer un prix de pièce supérieur au prix catalogue constructeur.
- Ne jamais proposer un temps de main-d'œuvre supérieur au temps barème.
- Ne jamais proposer une prestation qui ne serait pas réellement réalisée : pas de calibrage sans caméra, pas de pièce non posée, pas de double facturation d'une opération déjà incluse dans une autre ligne.
- Taux horaire identique sur toutes les lignes de main-d'œuvre, sans dépasser le taux maximum fourni.
- Lignes possibles si elles sont justifiées : alignement du taux horaire, forfait déplacement à domicile, petites fournitures, recyclage du vitrage, opérations barème oubliées (capteur de pluie, grille d'auvent, essuie-glaces, rétroviseur, garnitures), calibrage ADAS.
- RÈGLE LA PLUS IMPORTANTE : si tu n'es pas sûr qu'une ligne est justifiée et acceptée par l'assureur, tu ne la proposes pas. Mieux vaut une liste vide qu'une proposition douteuse. Ne devine jamais.

Réponds uniquement en JSON selon le schéma. Si rien de légitime ne peut être ajouté, renvoie une liste vide.`

export const SCHEMA_ANALYSE = {
  type: 'object', additionalProperties: false, required: ['propositions', 'remarques'],
  properties: {
    propositions: { type: 'array', items: { type: 'object', additionalProperties: false,
      required: ['type', 'designation', 'quantite', 'prix_ht', 'gain_ht', 'justification', 'condition_a_verifier', 'source', 'confiance'],
      properties: {
        type: { type: 'string', enum: ['ajout', 'alignement'] }, designation: { type: 'string' }, quantite: { type: 'number' }, prix_ht: { type: 'number' }, gain_ht: { type: 'number' },
        justification: { type: 'string' }, condition_a_verifier: { type: 'string' }, source: { type: 'string' }, confiance: { type: 'string', enum: ['élevée', 'moyenne'] } } } },
    remarques: { type: 'string' },
  },
}

export interface ReglagesDevis { tauxHoraireMax: number; forfaitDeplacement: number; petitesFournitures: number; recyclage: number; calibrageADAS: number }
export const REGLAGES_DEVIS_DEFAUT: ReglagesDevis = { tauxHoraireMax: 90, forfaitDeplacement: 45, petitesFournitures: 15, recyclage: 12, calibrageADAS: 250 }

export interface LigneDevis { designation: string; reference: string | null; quantite: number | null; prix_ht: number | null; total_ht: number | null }
export interface Contexte {
  lignes: LigneDevis[]; marque: string | null; modele: string | null; annee: string | null; vin: string | null
  camera: boolean | null; capteurs: string | null; vitrage: string | null; assureur: string | null; reseau: string; domicile: boolean; commune: string | null
  reglages: ReglagesDevis
}

type Mime = 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp'
const fichier = (mime: Mime, b64: string) => mime === 'application/pdf'
  ? { type: 'input_file', filename: 'devis.pdf', file_data: `data:application/pdf;base64,${b64}` }
  : { type: 'input_image', image_url: `data:${mime};base64,${b64}` }

export const requeteLire = (model: string, mime: Mime, b64: string) => ({ model, store: false, reasoning: { effort: 'low' },
  input: [{ role: 'user', content: [{ type: 'input_text', text: PROMPT_LIRE }, fichier(mime, b64)] }],
  text: { format: { type: 'json_schema', name: 'devis', strict: true, schema: SCHEMA_LIRE } } })

export const requeteAnalyse = (model: string, c: Contexte) => ({ model, store: false, reasoning: { effort: 'medium' },
  tools: [{ type: 'web_search' }],
  input: [{ role: 'system', content: PROMPT_SYSTEME }, { role: 'user', content: `Données du dossier (JSON) :\n${JSON.stringify(c)}` }],
  text: { format: { type: 'json_schema', name: 'analyse', strict: true, schema: SCHEMA_ANALYSE } } })

/** Garde-fous côté serveur, en plus du prompt : rien au-dessus des plafonds réglés, pas de calibrage sans caméra, montants cohérents */
export function filtrer(c: Contexte, props: { type: string; designation: string; quantite: number; prix_ht: number; gain_ht: number; confiance: string }[]) {
  return props.filter((p) => {
    if (!(p.gain_ht > 0) || !(p.prix_ht >= 0) || !(p.quantite > 0)) return false
    const d = p.designation.toLowerCase()
    if (/calibr|adas/.test(d) && c.camera !== true) return false
    if (/calibr|adas/.test(d) && p.prix_ht > c.reglages.calibrageADAS) return false
    if (/d[ée]placement/.test(d) && (!c.domicile || p.prix_ht > c.reglages.forfaitDeplacement)) return false
    if (/fourniture/.test(d) && p.prix_ht > c.reglages.petitesFournitures) return false
    if (/recycl/.test(d) && p.prix_ht > c.reglages.recyclage) return false
    if (/taux horaire|main[- ]d/.test(d) && p.type === 'alignement' && p.prix_ht > c.reglages.tauxHoraireMax) return false
    return true
  })
}

export function lireCorps(raw: string): { ok: true; action: 'lire'; dossier: string; mime: Mime; b64: string } | { ok: true; action: 'analyser'; dossier: string; lignes: LigneDevis[]; reglages: ReglagesDevis } | { ok: false } {
  try {
    const o = JSON.parse(raw) as Record<string, unknown>
    if (typeof o.dossier !== 'string' || !/^[0-9a-f-]{36}$/i.test(o.dossier)) return { ok: false }
    const dossier = o.dossier.toLowerCase()
    if (o.action === 'lire') {
      const mimes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
      if (typeof o.mime !== 'string' || !mimes.includes(o.mime)) return { ok: false }
      if (typeof o.b64 !== 'string' || !o.b64 || o.b64.length > 11_200_000 || !/^[A-Za-z0-9+/]+=*$/.test(o.b64)) return { ok: false }
      return { ok: true, action: 'lire', dossier, mime: o.mime as Mime, b64: o.b64 }
    }
    if (o.action === 'analyser') {
      if (!Array.isArray(o.lignes) || o.lignes.length > 80) return { ok: false }
      const lignes = (o.lignes as Record<string, unknown>[]).map((l) => ({
        designation: String(l.designation ?? '').slice(0, 200), reference: l.reference == null ? null : String(l.reference).slice(0, 60),
        quantite: Number.isFinite(Number(l.quantite)) ? Number(l.quantite) : null, prix_ht: Number.isFinite(Number(l.prix_ht)) ? Number(l.prix_ht) : null,
        total_ht: Number.isFinite(Number(l.total_ht)) ? Number(l.total_ht) : null })).filter((l) => l.designation)
      const g = (o.reglages ?? {}) as Partial<ReglagesDevis>
      const n = (v: unknown, d: number) => (typeof v === 'number' && v >= 0 && v < 10000 ? v : d)
      const reglages = { tauxHoraireMax: n(g.tauxHoraireMax, 90), forfaitDeplacement: n(g.forfaitDeplacement, 45), petitesFournitures: n(g.petitesFournitures, 15), recyclage: n(g.recyclage, 12), calibrageADAS: n(g.calibrageADAS, 250) }
      return { ok: true, action: 'analyser', dossier, lignes, reglages }
    }
    return { ok: false }
  } catch { return { ok: false } }
}
