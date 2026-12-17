// Analyse IA interne d'un dossier (25/11/2026, SQL 96). Logique pure, testée par vitest.
// On n'envoie à l'IA ni nom de dossier, ni téléphone, ni e-mail, ni adresse, ni plaque : l'état du dossier + le texte des derniers messages
// (26/11/2026, demande du propriétaire : « résume ce qui s'est dit »), numéros, e-mails et plaques masqués par masquer().
// Rien n'est jamais envoyé au client : le résultat s'affiche au bureau, dans le tableau de bord.

export const ETAPES: Record<string, string> = {
  nouveau: 'Nouveau', attente_documents: 'Attente documents', attente_verif: 'Documents reçus · à vérifier', attente_verif_rg: 'À envoyer à Réseau Glace', chez_rg: 'Chez Réseau Glace',
  acceptation: 'Acceptation assurance', signature: 'Faire signer les documents', intervention: 'Organiser l’intervention',
  complement: 'Compléments demandés', intervention_planifiee: 'Intervention planifiée', intervention_en_cours: 'Intervention en cours', intervention_terminee: 'Intervention terminée', attente_facturation: 'Attente facturation assurance', termine_paye: 'Terminé · payé',
}
const PIECE: Record<string, string> = {
  carte_grise: 'avis d’impôt', attestation: 'taxe foncière', photo_gros_plan: 'photo gros plan', photo_plan_large: 'photo plan large',
  photo_interieur: 'photo intérieur', date_sinistre: 'date du sinistre', declaration: 'déclaration à enregistrer',
}
export const piece = (c: string) => { const [k, e] = c.split(':'); return `${PIECE[k!] ?? k}${e === 'refaire' ? ' (à refaire)' : ''}` }

export interface Faits {
  statut: string; etape: string; jours: number; lien_envoye_jours: number | null; lien_utilise: boolean
  manquants: string[]; documents: string[]; date_intervention: boolean; technicien: string; calibrage: string
  relances: number; evenements: string[]; messages?: string[]; chronologie?: string[]
}
// Masque ce qui identifie une personne dans un message avant l'envoi à l'IA
export const masquer = (t: string) => t
  .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[e-mail]')
  .replace(/(?:\+33\s?|0)[1-9](?:[\s.-]?\d{2}){4}/g, '[téléphone]')
  .replace(/\b[A-Z]{2}[\s-]?\d{3}[\s-]?[A-Z]{2}\b/gi, '[plaque]')
  .replace(/\s+/g, ' ').trim().slice(0, 600)
export interface Analyse { resume: string; points: string[]; probleme: string; action: string; etape: string }

export function prompt(f: Faits): string {
  return [
    `Statut du parcours : ${f.statut}. Étape du bureau : ${ETAPES[f.etape] ?? f.etape}. Dossier créé il y a ${f.jours} jour(s).`,
    f.lien_envoye_jours == null ? 'Le lien de dépôt des pièces n’a PAS encore été envoyé au client.' : `Lien de dépôt envoyé il y a ${f.lien_envoye_jours} jour(s) ; ${f.lien_utilise ? 'le client l’a ouvert' : 'le client ne l’a jamais ouvert'}.`,
    f.chronologie?.length ? `Chronologie exacte du dossier :\n${f.chronologie.map((x) => `- ${x}`).join('\n')}` : '',
    `Il manque : ${f.manquants.length ? f.manquants.map(piece).join(', ') : 'rien'}.`,
    `Documents au dossier : ${f.documents.length ? f.documents.join(', ') : 'aucun'}.`,
    `Date d’intervention : ${f.date_intervention ? 'fixée' : 'pas encore'}. Technicien : ${f.technicien}. Calibrage : ${f.calibrage}.`,
    `Relances automatiques déjà envoyées au client : ${f.relances}.`,
    f.evenements.length ? `Derniers événements (du plus récent) : ${f.evenements.join(' ; ')}.` : '',
    f.messages?.length ? `MESSAGERIE DU DOSSIER — c'est elle qu'il faut résumer (du plus ancien au plus récent) :\n${f.messages.join('\n')}` : 'Messagerie du dossier : vide.',
  ].filter(Boolean).join('\n')
}

export const SYSTEM = `Tu aides le bureau d'Eco Habitat (remplacement de pare-brise pris en charge par l'assurance).
Règles du métier : le client doit fournir l’avis d’impôt et la taxe foncière (indispensables). Les photos ne sont pas bloquantes : le technicien les prend sur place.
Étapes du dossier, dans l'ordre : Nouveau (dossier créé) → Attente documents (lien envoyé, le client doit envoyer ses pièces) → Documents reçus · à vérifier (avis d’impôt et attestation reçues : le bureau vérifie, rappelle le client) → Instruction Réseau Glace → Acceptation assurance → Faire signer les documents → Organiser l'intervention → Intervention en cours (le jour J) → Intervention terminée → Attente facturation assurance (le lendemain).
Lis l'état du dossier et réponds en français très simple, phrases courtes, pour quelqu'un de pressé :
- resume : le RÉSUMÉ DE LA MESSAGERIE du dossier. Cette messagerie est INTERNE : le bureau (CRM) et la personne de la saisie (Noam) s'y écrivent, et un robot y ajoute les commentaires des agents Réseau Glace (vérification BDG…). Le client n'y écrit jamais. Résume en 2 à 4 phrases ce qu'a dit Réseau Glace et ce que le bureau et la saisie se sont dit : décisions, informations, ce qu'on attend. Ne décris PAS l'écran ni l'état technique du dossier ; s'il n'y a aucun message, réponds « Aucun message pour l'instant. » ;
- points : 3 à 8 puces, une par échange important, dans l'ordre chronologique, chacune commence par la date et qui parle (ex. « 24 nov. · Réseau Glace (vérif. BDG) : cliente contactée, déclaration déjà faite », « 25 nov. · Saisie (Noam) : la cliente rappelle demain »). Reprends le sens exact des messages, n'invente rien ;
- probleme : le problème s'il y en a un (sinon « Aucun ») ;
- action : la prochaine chose à faire par le bureau, concrète (ex. « Appeler le client pour l’avis d’impôt ») ;
- etape : la clé de l'étape qui correspond le mieux à la situation, parmi : nouveau, attente_documents, attente_verif, attente_verif_rg, chez_rg, complement, acceptation, signature, intervention, intervention_planifiee, intervention_en_cours, intervention_terminee, attente_facturation, termine_paye.
On ne contacte jamais le client à ta place.`

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['resume', 'points', 'probleme', 'action', 'etape'],
  properties: {
    resume: { type: 'string' }, points: { type: 'array', items: { type: 'string' } }, probleme: { type: 'string' }, action: { type: 'string' },
    etape: { type: 'string', enum: Object.keys(ETAPES) },
  },
}
export function requete(model: string, f: Faits) {
  return { model, store: false, reasoning: { effort: 'low' },
    input: [{ role: 'system', content: [{ type: 'input_text', text: SYSTEM }] }, { role: 'user', content: [{ type: 'input_text', text: prompt(f) }] }],
    text: { format: { type: 'json_schema', name: 'analyse', strict: true, schema: SCHEMA } } }
}
const net = (x: unknown, n: number) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, n) : '')
export function lire(body: unknown): Analyse | null {
  try {
    const out = (body as { output?: { content?: { type?: string; text?: string }[] }[] }).output ?? []
    for (const o of out) for (const c of o.content ?? []) if (c.type === 'output_text' && typeof c.text === 'string') {
      const j = JSON.parse(c.text) as Record<string, unknown>
      const a = { resume: net(j.resume, 400), points: (Array.isArray(j.points) ? j.points : []).map((x) => net(x, 160)).filter(Boolean).slice(0, 8), probleme: net(j.probleme, 300), action: net(j.action, 300), etape: net(j.etape, 30) }
      return a.resume && a.action && ETAPES[a.etape] ? a : null
    }
  } catch { /* réponse inattendue */ }
  return null
}
