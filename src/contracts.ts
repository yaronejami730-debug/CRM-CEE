// Contrats partagés du lot 0 : ce que la base (supabase/18 à 21) garantit et ce que les lots suivants (portail client, technicien, statuts,
// documents, export) peuvent appeler. Rien ici ne s'exécute : ce sont des types et des constantes, pour que chaque lot parle de la même chose.
import type { CalibrageStatut, StatutDossier, StatutTechnicien } from './dossiers/types'
import { courtGrosPlan, courtPlanLarge, type Zone } from '../supabase/functions/_shared/photos-vitrage'
export { VITRAGES, VITRAGE_DEFAUT, vitrageLabel, type Vitrage } from './dossiers/types'

// ---------------------------------------------------------------- Portail client : parcours guidé (étape 41)
/** Nom de l'entreprise affiché au client (portail, e-mails). À régler dans .env : VITE_MARQUE. */
export const MARQUE: string = import.meta.env.VITE_MARQUE ?? 'Eco Habitat'
/** Adresse affichée au client quand son lien n'est plus valable. À régler dans .env : VITE_CONTACT_EMAIL. */
export const PORTAL_CONTACT_EMAIL: string = import.meta.env.VITE_CONTACT_EMAIL ?? 'contact@exemple.fr'
/** Les 3 photos du vitrage, dans l'ordre du parcours. Les clés de stockage (cl_bris_1..3) ne changent pas : seul l'ordre d'affichage est fixé ici.
 *  Partagé par le portail (écrans), le CRM (libellés de ClientLinkPanel / PhotosTab) et la base (step_label dans portal_register_photo). */
// 28/11/2026 : les 3 photos demandées au client = les 3 photos du constat du technicien (s'il en manque, le technicien les prend) :
//   1 gros plan de l'impact · 2 le kilométrage (compteur ; clé interne « interieur ») · 3 la voiture de face, plaque visible, plan large
export const CLIENT_PHOTO_SLOTS = [
  { n: 1, slot: 'cl_bris_2', key: 'gros_plan', label: 'Gros plan de l’impact', short: 'gros plan de l’impact' },
  { n: 2, slot: 'cl_bris_3', key: 'interieur', label: 'Le kilométrage (compteur)', short: 'kilométrage' },
  { n: 3, slot: 'cl_bris_1', key: 'plan_large', label: 'La voiture de face, plaque visible', short: 'voiture de face, plaque visible' },
] as const
export type ClientPhotoKey = (typeof CLIENT_PHOTO_SLOTS)[number]['key']
/** Libellés des pièces du client côté équipe. CEE (SQL 170) : clés internes conservées, cl_carte_grise = avis d'impôt, cl_memo_assurance = taxe foncière. */
export const CLIENT_SLOT_LABEL: Record<string, string> = {
  cl_carte_grise: 'Avis d’impôt', cl_memo_assurance: 'Taxe foncière', cl_identite: 'Carte d’identité', cl_bris_2: 'Photo 1 · gros plan de l’impact', cl_bris_3: 'Photo 2 · kilométrage (compteur)', cl_bris_1: 'Photo 3 · voiture de face, plaque visible',
  cl_bris_4: 'Photo supplémentaire 1', cl_bris_5: 'Photo supplémentaire 2', cl_bris_6: 'Photo supplémentaire 3', cl_vin: 'VIN',
}
/** 09/12/2026 : mêmes libellés, adaptés à ce que la saisie a coché (custode, vitre gauche, lunette…) */
export const clientSlotLabels = (z: Zone): Record<string, string> => ({
  ...CLIENT_SLOT_LABEL, cl_bris_2: `Photo 1 · ${courtGrosPlan(z).replace(/^le /, '')}`, cl_bris_1: `Photo 3 · ${courtPlanLarge(z)}`,
})
export const CLIENT_SLOT_ORDER = ['cl_carte_grise', 'cl_memo_assurance', 'cl_identite', 'cl_bris_2', 'cl_bris_3', 'cl_bris_1', 'cl_bris_4', 'cl_bris_5', 'cl_bris_6', 'cl_vin'] as const
/** Contrôles qualité faits sur le téléphone, enregistrés avec la photo (photos.qualite) pour que l'équipe voie un ⚠. */
export interface PhotoQualite { nettete?: number; lumi?: number; crames?: number; alertes?: ('flou' | 'sombre' | 'reflets' | 'petite')[]; quand_meme?: boolean; source_px?: [number, number]; vitrage?: string }
export const QUALITE_ALERTE_LABEL: Record<NonNullable<PhotoQualite['alertes']>[number], string> = { flou: 'floue', sombre: 'sombre', reflets: 'reflets', petite: 'petite image' }

// ---------------------------------------------------------------- RPC Postgres (supabase.rpc)
export interface Rpc {
  /** Avance automatique, jamais en arrière. Renvoie le statut final. Technicien : Avant pose → Pendant pose → Après pose → Posé (preuves photo vérifiées). */
  advance_status: { args: { p_dossier: string; p_target: StatutDossier; p_lat?: number | null; p_lng?: number | null; p_acc?: number | null }; returns: StatutDossier }
  /** Super administrateur uniquement. Motif de 3 à 500 caractères obligatoire. Journal : action `statut_force` + motif + statut_avant/apres. */
  force_status: { args: { p_dossier: string; p_statut: StatutDossier; p_motif: string; p_lat?: number | null; p_lng?: number | null; p_acc?: number | null }; returns: StatutDossier }
  /** Interne (super administrateur ou opérateur). L'empreinte est le SHA-256 hexadécimal du jeton ; le jeton en clair n'est jamais envoyé à la base. Révoque les liens précédents du dossier. */
  issue_client_token: { args: { p_dossier: string; p_hash: string; p_ttl_days?: number }; returns: string /* id du lien */ }
  revoke_client_token: { args: { p_id: string }; returns: void }
  /** À appeler avec le jeton de l'utilisateur interne après l'envoi. Journal : action `lien_envoye`. */
  mark_client_token_sent: { args: { p_id: string; p_channel: ClientTokenChannel }; returns: void }
}
export type ClientTokenChannel = 'email' | 'sms' | 'email+sms' | 'manuel'

// ---------------------------------------------------------------- Lignes de table (colonnes ajoutées au lot 0)
export const CHECKLIST_RESULTS = ['ok', 'ko', 'na'] as const
export type ChecklistResult = (typeof CHECKLIST_RESULTS)[number]
export const PHOTO_PHASES = ['avant', 'pendant', 'apres', 'client', 'documents', 'calibrage'] as const
export type PhotoPhase = (typeof PHOTO_PHASES)[number]
export const PHOTO_ORIGINES = ['technicien', 'client', 'admin', 'calibreur'] as const
export type PhotoOrigine = (typeof PHOTO_ORIGINES)[number]
export const DOC_SOURCES = ['reseauglass', 'glassconnect', 'autre'] as const
export type DocSource = (typeof DOC_SOURCES)[number]
export type { CalibrageStatut, StatutTechnicien }

export interface ClientTokenRow {
  id: string; dossier_id: string; token_hash: string; created_by: string | null; created_at: string; expires_at: string
  sent_at: string | null; sent_channel: ClientTokenChannel | null; revoked_at: string | null; revoked_by: string | null
  last_used_at: string | null; use_count: number
}

// ---------------------------------------------------------------- Convention des clés de photo (step_key)
//   av_* avant · pe_* pendant · ap_* après · cal_* calibreur · doc_* documents
//   cl_* = déposées par le client (lot « portail ») : cl_vin, cl_carte_grise, cl_memo_assurance, cl_bris_1…
//   `cl_memo_assurance` est caché au technicien (supabase/21 : photo_hidden_from_technician).
//   Les photos cl_* sont insérées par le portail avec la clé de service (origine = 'client', user_id = null) ou par l'interne.

// ---------------------------------------------------------------- Edge Functions à venir (lot « portail client »)
// Authentification : le jeton du lien (champ `token`), jamais un compte. La fonction calcule SHA-256(token), cherche
//   select dossier_id from client_tokens where token_hash = $1 and revoked_at is null and expires_at > now()
// avec la clé de service, ne renvoie QUE les champs du formulaire client, jamais RéseauGlass / GlassConnect, ni statut, ni montants.
export interface ClientPortalForm {
  nom?: string; prenom?: string; email?: string; telephone?: string; adresse?: string
  immatriculation?: string; vin?: string; assureur?: string; n_contrat?: string
  /** Étape 41 : date du sinistre (ISO). `contexte_sinistre` n'est plus accepté du client ; `vitrage` est renvoyé en lecture seule. */
  date_sinistre?: string
}
export type ClientPhotoSlot = 'cl_vin' | 'cl_carte_grise' | 'cl_memo_assurance' | 'cl_identite' | `cl_bris_${number}`
export interface EdgeFunctions {
  /** POST, avec le jeton de l'utilisateur interne. Crée le lien (issue_client_token), envoie l'e-mail (Brevo) et, si demandé, le SMS, puis mark_client_token_sent. */
  'send-client-link': { body: { dossier_id: string; sms?: boolean; ttl_days?: number }; returns: { token_id: string; expires_at: string } }
  /** Portail : GET = état du formulaire et complétude ; POST = enregistre des champs ; envoi de photos par URL signée de dépôt. */
  'client-portal': { body: { token: string; form?: ClientPortalForm; photo?: { slot: ClientPhotoSlot } }; returns: { completude: { recus: number; attendus: number }; form: ClientPortalForm } }
}

