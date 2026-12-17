import type { AuditEntry } from './types'

export const ACTION_LABEL: Record<string, string> = {
  creation: 'Création du dossier', statut: 'Changement de statut', modification: 'Modification des informations',
  photo: 'Photo prise', photo_supprimee: 'Photo supprimée (admin)', etape_validee: 'Étape validée', etape_annulee: 'Étape annulée',
  signature: 'Signature', document: 'Document ajouté', document_supprime: 'Document supprimé (admin)',
  export: 'Export du dossier', statut_force: 'Statut forcé', lien_envoye: 'Lien client envoyé', lien_revoque: 'Lien client révoqué', saisie_client: 'Informations saisies par le client', diagnostic_photo: 'Pré-diagnostic des photos du client', calibrage: 'Réponse du calibreur', profil: 'Compte modifié', export_supprime: 'Export supprimé (admin)', dossier_supprime: 'Dossier supprimé (purge)',
  // 10/12/2026 : devis Réseau Glace / facture fournisseur lus par l'IA, puis contrôlés par l'équipe (SQL 152)
  document_lecture: 'Document lu par l’IA ou contrôlé',
}

const FIELD: Record<string, string> = {
  plaque: 'plaque', vin: 'VIN', marque: 'marque', modele: 'modèle', annee: 'année', finition: 'finition', equipements: 'équipements',
  client_nom: 'client', client_telephone: 'téléphone', client_email: 'email', client_adresse: 'adresse', assureur: 'assureur',
  n_contrat: 'n° contrat', n_sinistre: 'n° sinistre', date_sinistre: 'date sinistre', date_declaration: 'date déclaration', lieu_sinistre: 'lieu du sinistre', franchise: 'franchise',
  date_intervention: 'date intervention', creneau: 'créneau', ref_pare_brise: 'réf. pare-brise', calibrage_requis: 'calibrage requis',
  calibreur_id: 'calibreur', technicien_id: 'technicien', montant_vitrage: 'montant pare-brise', montant_pose: 'montant pose',
  montant_calibrage: 'montant calibrage', montant_accessoires: 'montant accessoires', montant_pb_pose: 'montant pare-brise + pose',
  franchise_offerte: 'franchise offerte', total_assureur: 'total assureur',
  client_prenom: 'prénom du client', heure_intervention: 'heure d’intervention', contexte_sinistre: 'contexte du sinistre', calibrage_statut: 'statut du calibrage',
  vitrage: 'vitrage', circonstance_tags: 'mots-clés des circonstances',
}

// Les valeurs ne sont jamais écrites dans le journal (RGPD) : on affiche seulement ce qui a changé.
export function auditDetails(a: Pick<AuditEntry, 'action' | 'details'> & { motif?: string | null; statut_avant?: string | null }, o: { motif?: boolean } = {}): string {
  const d = a.details ?? {}
  const parts: string[] = []
  if (d.etape) parts.push(String(d.etape))
  if (d.resultat && d.etape) parts.push(String(d.resultat).toUpperCase())
  if (d.canal) parts.push(`par ${String(d.canal)}`)
  if (d.type) parts.push(String(d.type))
  if (d.fichier) parts.push(String(d.fichier))
  if (d.signataire) parts.push(`signataire : ${d.signataire}`)
  if (d.de && d.vers && !a.statut_avant) parts.push(`${d.de} → ${d.vers}`)
  if (Array.isArray(d.champs)) parts.push(`champs : ${(d.champs as string[]).map((c) => FIELD[c] ?? c).join(', ')}`)
  if (d.numero) parts.push(String(d.numero))
  if (d.resultat) parts.push(d.resultat === 'calibre' ? 'calibré' : 'non calibré')
  if (d.conforme_constructeur) parts.push('conforme aux préconisations du constructeur')
  if (d.sha256) parts.push(`SHA-256 ${String(d.sha256).slice(0, 12)}…`)
  if (a.motif && o.motif !== false) parts.push(`motif : ${a.motif}`)
  return parts.join(' — ')
}

/** « Chrome 126 · Android », « Safari 17 · iPhone »… à partir du user-agent enregistré par la base ; le texte brut sinon. */
export function browserLabel(ua: string): string {
  const os = /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : ''
  const m = /(Edg|OPR|Firefox|FxiOS|CriOS|Chrome|Version)\/(\d+)/.exec(ua)
  const name = !m ? '' : ({ Edg: 'Edge', OPR: 'Opera', FxiOS: 'Firefox', CriOS: 'Chrome', Version: /Safari/.test(ua) ? 'Safari' : 'Navigateur' } as Record<string, string>)[m[1]] ?? m[1]
  return name ? `${name} ${m![2]}${os ? ` · ${os}` : ''}` : ua.slice(0, 60)
}
