// Suivi du bureau (23/11/2026) : où en est le dossier AVANT l'intervention, dans les mots du propriétaire. Indépendant du statut du parcours
// (Nouveau → Planifié → Posé → Clos), que la pose fait avancer seule. Changé à la main depuis le lien /saisie ou le CRM (dossiers.etape_bureau).
// Miroir de la contrainte de supabase/82_etape_bureau.sql : toute modification se fait des deux côtés.
export const ETAPES_BUREAU = [
  // 17/12/2026 (Eco Habitat, SQL 172) : étapes du dossier CEE. Les clés internes des étapes automatiques sont gardées.
  { cle: 'nouveau', nom: 'Nouveau dossier', aide: 'Dossier créé' },
  { cle: 'attente_documents', nom: 'Attente documents', aide: 'Le client doit envoyer avis d’impôt, taxe foncière et carte d’identité' },
  { cle: 'attente_verif_rg', nom: 'Documents reçus', aide: 'Rappeler le client le lendemain : annoncer la bonne nouvelle et fixer la date de pose' },
  { cle: 'intervention_planifiee', nom: 'Pose planifiée', aide: 'Date de pose et poseur confirmés' },
  { cle: 'intervention_en_cours', nom: 'Pose en cours', aide: 'C’est le jour de la pose' },
  { cle: 'intervention_terminee', nom: 'Pose réalisée', aide: 'La pompe à chaleur est posée : préparer le dossier administratif' },
  { cle: 'dossier_cee', nom: 'Dossier envoyé au CEE', aide: 'Dossier administratif envoyé à l’obligé / délégataire CEE' },
  { cle: 'attente_paiement', nom: 'Attente paiement CEE', aide: 'En attente de la réception de l’argent' },
  { cle: 'cofrac', nom: 'Contrôle Cofrac', aide: 'Contrôle Cofrac à valider' },
  { cle: 'termine_paye', nom: 'Terminé', aide: 'Cofrac validé, dossier payé et clos' },
] as const
export type EtapeBureau = (typeof ETAPES_BUREAU)[number]['cle']
export const estEtapeBureau = (x: unknown): x is EtapeBureau => typeof x === 'string' && ETAPES_BUREAU.some((e) => e.cle === x)
export const nomEtape = (x: string | null | undefined): string => ETAPES_BUREAU.find((e) => e.cle === x)?.nom ?? ETAPES_BUREAU[0].nom

/** Couleur de chaque étape (24/11/2026) : la même partout (CRM, app des dossiers), pour lire l'état d'un dossier d'un coup d'œil.
 *  gris = rien reçu · orange = il manque des documents · rouge = à vous de vérifier · violet = chez Réseauglass ·
 *  bleu = accord de l'assurance · turquoise = signature · vert = intervention à organiser. Classes CSS : .etape.e-<clé> (src/theme.css). */
export const COULEUR_ETAPE: Record<EtapeBureau, string> = {
  nouveau: 'gris', attente_documents: 'orange', attente_verif_rg: 'rouge', intervention_planifiee: 'indigo', intervention_en_cours: 'jaune', intervention_terminee: 'vert foncé',
  dossier_cee: 'violet', attente_paiement: 'bleu', cofrac: 'turquoise', termine_paye: 'émeraude',
}
export const etapeValide = (x: string | null | undefined): EtapeBureau => (estEtapeBureau(x) ? x : 'nouveau')
/** Rang de l'étape (1 à 7), affiché devant son nom */
export const rangEtape = (x: string | null | undefined): number => ETAPES_BUREAU.findIndex((e) => e.cle === etapeValide(x)) + 1

export type QuoiChangement = 'etape' | 'statut' | 'creation' | 'rdv' | 'technicien' | 'declaration' | 'photo' | 'document' | 'message' | 'appel' | 'lien_envoye' | 'lien_ouvert' | 'whatsapp' | 'rappel' | 'pose' | 'cadeau' | 'cession' | 'verif_bdg'
  | 'creneaux' | 'photo_tech' | 'tech_envoye'   // app du technicien (SQL 92)
  | 'calibrage'   // app du calibreur (SQL 95)
export interface Evenement { quoi: QuoiChangement; avant: string | null; apres: string | null }
const DOC: Record<string, string> = { carte_grise_client: 'avis d’impôt', attestation_client: 'taxe foncière', carte_grise: 'avis d’impôt', attestation: 'taxe foncière' }
const CANAL: Record<string, string> = { 'email+sms': 'SMS + e-mail', email: 'e-mail', sms: 'SMS' }
const court = (t: string | null, n: number) => { const x = (t ?? '').replace(/\s+/g, ' ').trim(); return x.length > n ? `${x.slice(0, n - 1)}…` : x }

/** Une ligne de notification pour un événement du dossier (SQL 90-91) */
export function texteChangement(c: Evenement): string {
  switch (c.quoi) {
    case 'etape': return `Étape : ${nomEtape(c.avant)} → ${nomEtape(c.apres)}`
    case 'statut': return `Statut : ${c.avant ?? '—'} → ${c.apres ?? '—'}`
    case 'creation': return `Nouveau dossier créé${c.apres ? ` (${c.apres})` : ''}.`
    case 'rdv': return c.apres === 'annulé' ? 'Rendez-vous retiré.' : `Rendez-vous : ${c.apres ?? ''}.`
    case 'technicien': return c.apres === 'aucun' ? 'Technicien retiré du dossier.' : `Technicien : ${c.apres ?? ''}.`
    case 'declaration': return 'Le client a terminé sa déclaration.'
    case 'photo': return `Photo reçue${c.avant === 'client' ? ' du client' : ''} : ${court(c.apres, 60) || 'photo'}.`
    case 'document': { const x = DOC[c.apres ?? ''] ?? (c.apres || 'document'); return `${x.charAt(0).toUpperCase()}${x.slice(1)} reçue.` }   // 26/11/2026 : dire QUELLE pièce (« Avis d’impôt reçue. »)
    case 'message': return `Message de ${c.avant ?? 'l’équipe'} : « ${court(c.apres, 140)} »`
    case 'appel': return court((c.apres ?? '').split('\n')[0] ?? '', 160)
    case 'lien_envoye': return `Lien envoyé au client${c.apres ? ` (${CANAL[c.apres] ?? c.apres})` : ''}.`
    case 'lien_ouvert': return 'Le client a ouvert son lien.'
    case 'whatsapp': return 'Le client a choisi d’envoyer ses pièces par WhatsApp.'
    case 'creneaux': return `${c.avant ?? 'Le technicien'} propose : ${court(c.apres, 200)}. À valider avec le client.`
    case 'photo_tech': return `Photo ${c.avant ? `de ${c.avant}` : 'du technicien'} : ${court(c.apres, 60)}.`
    case 'tech_envoye': return `Envoyé au technicien ${c.apres ?? ''}.`
    case 'calibrage': return `Calibrage : ${c.apres ?? ''}.`
    case 'rappel': return `Rappel programmé le ${c.apres ?? ''}${c.avant ? ` (par ${c.avant})` : ''}.`
    case 'pose': return `${c.apres ?? 'Pose'}.`   // 01/12/2026 (SQL 133-134) : pose suspendue / reprise / terminée
    case 'cadeau': return `${c.apres ?? 'Cadeau choisi'}.`
    // 15/12/2026 (SQL 158) : cession de créance signée ou non (si non : le client est recontacté pour la signer, sans bloquer le fixer le rendez-vous)
    case 'cession': return c.apres ?? 'Cession de créance.'
    case 'verif_bdg': return c.apres ?? 'Vérif BDG.'   // 16/12/2026 (SQL 162)
  }
}

/** Les événements d'un même dossier en une notification : les photos d'une même série sont regroupées sur une ligne */
export function resumeEvenements(cs: Evenement[]): { type: 'message' | 'appel' | 'declaration' | 'piece' | 'etape' | 'technicien'; texte: string } {
  const photos = cs.filter((c) => c.quoi === 'photo'), autres = cs.filter((c) => c.quoi !== 'photo')
  const lignes = autres.map(texteChangement)
  if (photos.length === 1) lignes.push(texteChangement(photos[0]!))
  else if (photos.length > 1) lignes.push(`${photos.length} photos ${photos.every((p) => p.avant === 'client') ? 'envoyées par le client' : 'ajoutées'} : ${[...new Set(photos.map((p) => court(p.apres, 30)))].join(', ')}.`)
  const a = (q: QuoiChangement) => cs.some((c) => c.quoi === q)
  const type = a('message') ? 'message' : a('creneaux') || a('photo_tech') || a('calibrage') || a('pose') ? 'technicien' : a('appel') ? 'appel' : a('declaration') ? 'declaration' : a('photo') || a('document') ? 'piece' : 'etape'
  return { type, texte: lignes.join('\n').slice(0, 290) }
}
