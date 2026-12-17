// Lecture d'un e-mail de Réseau Glace (26/11/2026). Logique pure, testée par vitest.
// Leurs e-mails ont un encadré « Dossier concerné » : N° de dossier, Client, Immatriculation, puis le texte (réponse, commentaire…).

export interface MailRG { rg_dossier: string | null; client: string | null; plaque: string | null; titre: string; texte: string; auteur: string | null; tache: string | null }

const PLAQUE = /\b([A-Z]{2})[\s-]?(\d{3})[\s-]?([A-Z]{2})\b/i
export const plaqueNette = (p: string | null | undefined) => (p ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
export const nomNet = (n: string | null | undefined) => (n ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z]+/g, ' ').trim()

/** Vient-il de Réseau Glace ? (expéditeur @reseauglass.fr) */
export const deReseauGlace = (from: string) => /@reseauglass\.fr\s*>?\s*$/i.test(from.trim()) || /@reseauglass\.fr\b/i.test(from)

/** Texte d'un e-mail HTML, si le texte brut manque */
export const sansHtml = (html: string) => html
  .replace(/<(style|title|head)[\s\S]*?<\/\1>/gi, '')
  .replace(/<div[^>]*display:\s*none[^>]*>[\s\S]*?<\/div>/gi, '')        // l'aperçu caché (en double)
  .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|td|h\d|li|table)>/gi, '\n')
  .replace(/<[^>]+>/g, ' ').replace(/&amp;nbsp;|&nbsp;|\u00a0/g, ' ').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{2,}/g, '\n\n')

export function lireMail(sujet: string, texteBrut: string): MailRG {
  const t = texteBrut.replace(/\r/g, '').replace(/[͏‌​]/g, '')
  const lignes = t.split('\n').map((l) => l.trim())
  const apres = (lib: RegExp) => { for (let i = 0; i < lignes.length; i++) { const m = lignes[i]!.match(lib); if (m) return (m[1] ?? '').trim() || (lignes[i + 1] ?? '').trim() || null } return null }
  const rg_dossier = apres(/^N° de dossier\s*(\d*)/i)?.match(/\d{4,}/)?.[0] ?? t.match(/folder\/show\/(\d{4,})/)?.[1] ?? null
  // « Client ADRIEN FELIZ BOTO » : étiquette avec majuscule, et la DERNIÈRE (le texte peut contenir « client afin de… », 26/11/2026)
  const client = (() => { for (let i = lignes.length - 1; i >= 0; i--) { const m = lignes[i]!.match(/^Client(?:\s+(.*))?$/); if (m) return (m[1] ?? '').trim() || (lignes[i + 1] ?? '').trim() || null } return null })()
  const pl = (apres(/^Immatriculation\s*(.*)$/i) ?? '').match(PLAQUE) ?? sujet.match(PLAQUE)
  const plaque = pl ? `${pl[1]!.toUpperCase()}-${pl[2]}-${pl[3]!.toUpperCase()}` : null
  const titre = sujet.replace(/^\s*(\[[^\]]*\]\s*)+/, '').replace(/\s*:\s*[^:]*$/, '').trim() || 'Message de Réseau Glace'
  // le corps : de « Bonjour, » jusqu'au bouton « Voir … », sans l'encadré du dossier ni les lignes vides répétées
  // le corps commence après « Bonjour, » ; sans « Bonjour » (vérif BDG, « C'est noté »…), après le grand titre de l'e-mail (1re ligne)
  const bonjour = lignes.findIndex((l) => /^bonjour\b/i.test(l))
  const debut = bonjour >= 0 ? bonjour : lignes.findIndex((l) => !!l)
  const fin = lignes.findIndex((l, i) => i > debut && /^(voir |ouvrir le dossier|\[image|reseauglass$)/i.test(l))
  const ETIQ = /^(Dossier concerné|N° de dossier|Client|Immatriculation)(\s|$)/   // majuscule : « client afin de… » reste dans le texte
  const garde: string[] = []
  // 10/12/2026 : la ligne « Bonjour, j'ai essayé… » fait partie du message (elle était perdue : messages « coupés » au début)
  const corps = lignes.slice(bonjour >= 0 ? bonjour : debut >= 0 ? debut + 1 : 0, fin > debut ? fin : undefined)
  const auteur = (() => { for (const l of lignes) { const m = l.match(/^Action réalisée par\s+(.{2,60})$/i); if (m) return m[1]!.trim() } return null })()
  for (let i = 0; i < corps.length; i++) {
    const l = corps[i]!
    if (ETIQ.test(l)) { if (/^(Client|Immatriculation|N° de dossier)$/.test(l)) i++; continue }
    if (rg_dossier && l === rg_dossier) continue
    if (/^Action réalisée par\b/i.test(l) || /^(Cordialement|Bien cordialement|Bonne journée)[.!,]*$/i.test(l)) continue
    if (!l && (!garde.length || !garde[garde.length - 1])) continue
    garde.push(l.replace(/<https?:[^>]+>/g, '').replace(/^\*+|\*+$/g, '').trim())
  }
  // 01/12/2026 (nouveau modèle Réseau Glace) : « Tâche : Verif'BDG » / « Statut : En suspens » sont AVANT « Bonjour » : on les garde en tête
  const etat = lignes.slice(0, debut >= 0 ? debut : 0).filter((l) => /^(Tâche|Statut)\s*:\s*[^:]+$/.test(l) && l.length < 60)
  // 10/12/2026 : l'e-mail en texte brut est coupé à ~75 caractères : on recolle les lignes d'un même paragraphe
  const paras: string[] = []
  for (const l of garde) {
    const prec = paras.length ? paras[paras.length - 1]! : ''
    if (l && prec && !/[.!?:]$/.test(prec) && !/^(Tâche|Statut|[-•*])/.test(l)) paras[paras.length - 1] = `${prec} ${l}`
    else paras.push(l)
  }
  const tache = etat.map((l) => l.match(/^Tâche\s*:\s*(.+)$/)?.[1]?.trim()).find(Boolean) ?? null
  const texte = [...new Set(etat), ...(etat.length ? [''] : []), ...paras].join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 1900)
  return { rg_dossier, client, plaque, titre, texte, auteur, tache }
}

/** 01/12/2026 : le texte reçu est-il complet ? Le webhook Hostinger tronque les gros e-mails (nouveau modèle Réseau Glace) :
 *  sans l'encadré « N° de dossier », il faut relire l'e-mail entier dans la boîte */
export const texteComplet = (t: string) => /N° de dossier/i.test(t)

/** Le message posté dans la messagerie du dossier */
export const messageDossier = (m: MailRG) => `${m.titre}${m.texte ? `\n${m.texte}` : ''}`.slice(0, 2000)
/** 10/12/2026 : l'auteur affiché dans la messagerie, comme les échanges repris du site : « 🏢 ALI F. · Reseauglass (Verif'BDG) » */
export const auteurDossier = (m: MailRG) => (m.auteur ? `🏢 ${m.auteur} · Reseauglass${m.tache ? ` (${m.tache})` : ''}` : '🤖 Réseau Glace').slice(0, 80)

// ===== Ce que Réseau Glace demande (26/11/2026), sans IA : règles sur le texte du message =====
// Chaque message de Réseau Glace qui demande quelque chose → notification « À traiter » au bureau (app de saisie) avec l'action à faire,
// et, quand c'est sûr, l'étape du dossier avance toute seule (jamais en arrière).
export interface ActionRG { cle: 'signature' | 'accord' | 'refus' | 'suspens' | 'document' | 'injoignable' | 'retour'; texte: string; etape?: 'signature' | 'acceptation' | 'complement' }
const REGLES: { cle: ActionRG['cle']; re: RegExp; texte: string; etape?: ActionRG['etape'] }[] = [
  { cle: 'signature', re: /cession de cr[ée]ance|faire signer|(?:à|a) signer|signature (?:du|de la|des) client|signer (?:la|le|les) /i, texte: '✍️ Réseau Glace : faire signer la cession de créance au client (voir sur Réseau Glace).', etape: 'signature' },
  { cle: 'refus', re: /refus|non garanti|pas garanti|hors garantie|pas de garantie|n'?est pas couvert|dossier (?:annul|clôtur|clotur)/i, texte: '⛔ Réseau Glace : refus ou dossier clôturé. Vérifier sur Réseau Glace et prévenir le client.' },
  { cle: 'accord', re: /accord (?:de l'|d'|de la )?assur|prise en charge (?:est )?(?:accept|valid|confirm|accord)|garantie (?:acquise|confirm)|(?:dossier|sinistre) (?:est )?(?:valid|accept)|statut ?: ?(?:valid|accept)/i, texte: '✅ Réseau Glace : accord de l’assurance. Appeler le client pour fixer l’intervention.', etape: 'acceptation' },
  { cle: 'suspens', re: /suspens/i, texte: '⏸️ Réseau Glace a mis le dossier en suspens : leur faire un retour sur Réseau Glace.' },
  { cle: 'document', re: /devis|transmettre|faire parvenir|envoyer (?:le|la|les|un|une)|pi[eè]ce|justificatif|photo|document|compl[ée]ment/i, texte: '📎 Réseau Glace demande un document (devis, pièce, photo…) : à leur envoyer.', etape: 'complement' },
  { cle: 'injoignable', re: /injoignable|n'?arrive pas [àa] (?:le |la )?joindre|pas pu (?:le |la )?joindre|ne souhaite plus|messagerie/i, texte: '📞 Réseau Glace n’arrive pas à joindre le client : l’appeler et leur faire un retour.' },
  { cle: 'retour', re: /faire un retour|votre retour|avez-vous pu|merci de nous (?:faire|tenir|répondre)|sans r[ée]ponse|nous recontacter|merci de revenir/i, texte: '💬 Réseau Glace attend votre réponse sur le dossier.' },
]
export function actionRG(texte: string): ActionRG | null {
  const t = texte.replace(/\s+/g, ' ')
  for (const r of REGLES) if (r.re.test(t)) return { cle: r.cle, texte: r.texte, ...(r.etape ? { etape: r.etape } : {}) }
  return null
}
/** L'étape n'avance que vers l'avant, et seulement depuis les étapes « avant intervention » */
const ORDRE = ['nouveau', 'attente_documents', 'attente_verif_rg', 'chez_rg', 'complement', 'acceptation', 'signature']
export function etapeApres(actuelle: string | null, voulue: ActionRG['etape']): string | null {
  if (!voulue) return null
  const a = ORDRE.indexOf(actuelle ?? 'nouveau')
  if (a < 0) return null   // déjà à l'intervention ou après : on ne touche à rien
  if (voulue === 'complement') return actuelle === 'attente_verif_rg' || actuelle === 'chez_rg' ? 'complement' : null
  return ORDRE.indexOf(voulue) > a ? voulue : null
}
