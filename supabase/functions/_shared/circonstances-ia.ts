// Avis « expert d'assurance » sur les circonstances du sinistre (01/12/2026, demande du propriétaire), pour la saisie.
// L'IA lit les circonstances comme un expert de l'assureur : bris accidentel, ou lecture possible en vandalisme / acte volontaire,
// ou texte trop vague. Elle SIGNALE seulement : elle ne propose jamais de changer ou d'inventer des faits (seulement des précisions à demander au client).
// Aucune donnée personnelle envoyée : le texte, la commune, les éléments endommagés. OpenAI (gpt-6.1-terra), à la demande seulement (bouton).

export type Lecture = 'bris_accidentel' | 'vandalisme_possible' | 'trop_vague'
export interface AvisCirconstances { lecture: Lecture; risque: 'faible' | 'moyen' | 'eleve'; explication: string; alerte: string; questions: string[] }

const SYSTEM = `Tu es un expert en sinistres automobiles (bris de glace) travaillant pour un assureur français.
On te donne les circonstances d'un sinistre telles que décrites par un client à un réparateur de vitrage.
Ta mission : dire comment un expert de l'assurance LIRAIT ce texte.
- "bris_accidentel" : événement accidentel classique couvert par la garantie bris de glace (projection de gravillon, caillou, choc routier, branche, grêle, variation de température, objet projeté par un autre véhicule…).
- "vandalisme_possible" : le texte peut être lu comme un acte volontaire d'un tiers (vandalisme, dégradation, effraction, tentative de vol, objet lancé volontairement, véhicule retrouvé avec la vitre cassée sans explication). Attention : le vandalisme relève souvent d'une autre garantie, peut demander un dépôt de plainte, et l'expert regardera de près.
- "trop_vague" : impossible de savoir ce qui s'est passé (ex. « bris », « fissure », « pare-brise cassé »).
Règles strictes :
- Tu SIGNALES seulement. Tu ne proposes JAMAIS de modifier, d'atténuer, de cacher ou d'inventer des faits, ni de reformuler pour changer la lecture de l'assureur.
- Les "questions" sont des précisions FACTUELLES à demander au client (où exactement, quand, comment, ce qu'il a vu), pour une déclaration exacte et complète.
- Réponds en français simple, phrases courtes, sans jargon. "alerte" est vide si la lecture est "bris_accidentel" et le risque faible.`

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['lecture', 'risque', 'explication', 'alerte', 'questions'],
  properties: {
    lecture: { type: 'string', enum: ['bris_accidentel', 'vandalisme_possible', 'trop_vague'] },
    risque: { type: 'string', enum: ['faible', 'moyen', 'eleve'] },
    explication: { type: 'string', description: 'Comment un expert de l’assurance lit ce texte, en 1 à 2 phrases.' },
    alerte: { type: 'string', description: 'Mise en garde pour le conseiller (vide si rien à signaler).' },
    questions: { type: 'array', maxItems: 3, items: { type: 'string' }, description: 'Précisions factuelles à demander au client.' },
  },
}

export function requeteAvis(model: string, o: { texte: string; lieu?: string | null; elements?: string[] | null }) {
  const user = [`Circonstances : « ${o.texte} »`, o.lieu ? `Lieu (commune) : ${o.lieu}` : '', o.elements?.length ? `Éléments endommagés : ${o.elements.join(', ')}` : ''].filter(Boolean).join('\n')
  return { model, store: false, reasoning: { effort: 'low' },
    input: [{ role: 'system', content: [{ type: 'input_text', text: SYSTEM }] }, { role: 'user', content: [{ type: 'input_text', text: user }] }],
    text: { format: { type: 'json_schema', name: 'avis_circonstances', strict: true, schema: SCHEMA } } }
}

const net = (x: unknown, n: number) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, n) : '')
export function lireAvis(body: unknown): AvisCirconstances | null {
  try {
    const out = (body as { output?: { content?: { type?: string; text?: string }[] }[] }).output ?? []
    for (const o of out) for (const c of o.content ?? []) if (c.type === 'output_text' && typeof c.text === 'string') {
      const j = JSON.parse(c.text) as Record<string, unknown>
      const lecture = j.lecture, risque = j.risque
      if (lecture !== 'bris_accidentel' && lecture !== 'vandalisme_possible' && lecture !== 'trop_vague') return null
      if (risque !== 'faible' && risque !== 'moyen' && risque !== 'eleve') return null
      const explication = net(j.explication, 400)
      if (!explication) return null
      return { lecture, risque, explication, alerte: net(j.alerte, 400), questions: (Array.isArray(j.questions) ? j.questions : []).map((x) => net(x, 200)).filter(Boolean).slice(0, 3) }
    }
  } catch { /* réponse inattendue */ }
  return null
}
