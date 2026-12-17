// Parcours complet (vue interne), dans l'ordre. Miroir de la table `statuts` (supabase/20_statuts.sql) : toute modification se fait des deux côtés.
export const STATUTS_DOSSIER = ['Nouveau', 'Infos client reçues', 'Planifié', 'Avant pose', 'Pendant pose', 'Après pose', 'Posé', 'Clos'] as const
// Anciens statuts (garantie, accord assureur, facturation, paiement) : plus dans le parcours, conservés pour les dossiers existants
export const STATUTS_ANCIENS = ['Garantie vérifiée', 'Accord assureur', 'Facturé', 'Payé'] as const
// Hors parcours : « En cours » (ancien statut, remplacé par « Avant pose », jamais proposé) et « Annulé » (forcé par le super administrateur)
export const STATUT_OBSOLETE = 'En cours' as const
export const STATUT_ANNULE = 'Annulé' as const
export type StatutDossier = (typeof STATUTS_DOSSIER)[number] | (typeof STATUTS_ANCIENS)[number] | typeof STATUT_OBSOLETE | typeof STATUT_ANNULE
/** Tous les statuts acceptés par la base. */
export const STATUTS_VALIDES: readonly StatutDossier[] = [...STATUTS_DOSSIER, ...STATUTS_ANCIENS, STATUT_OBSOLETE, STATUT_ANNULE]
/** Ancien statut → son équivalent dans le parcours actuel. */
/** Rang dans le parcours (0 = Nouveau) ; « En cours » compte comme « Avant pose » ; -1 pour « Annulé ». */
export const statutIndex = (s: StatutDossier) => (STATUTS_DOSSIER as readonly StatutDossier[]).indexOf(normStatut(s))
const ANCIEN_VERS_PARCOURS: Partial<Record<StatutDossier, StatutDossier>> = { 'En cours': 'Avant pose', 'Garantie vérifiée': 'Infos client reçues', 'Accord assureur': 'Infos client reçues', 'Facturé': 'Posé', 'Payé': 'Posé' }
export const normStatut = (s: StatutDossier): StatutDossier => ANCIEN_VERS_PARCOURS[s] ?? s

// Vue simplifiée du technicien : miroir de statuts.technicien
export const STATUTS_TECHNICIEN = ['Ouvert', 'Avant pose', 'Pendant pose', 'Après pose', 'Posé', 'Clos'] as const
export type StatutTechnicien = (typeof STATUTS_TECHNICIEN)[number]
export const STATUT_VERS_TECHNICIEN: Record<StatutDossier, StatutTechnicien> = {
  Nouveau: 'Ouvert', 'Infos client reçues': 'Ouvert', 'Garantie vérifiée': 'Ouvert', 'Accord assureur': 'Ouvert', 'Planifié': 'Ouvert',
  'En cours': 'Avant pose', 'Avant pose': 'Avant pose', 'Pendant pose': 'Pendant pose', 'Après pose': 'Après pose',
  'Posé': 'Posé', 'Facturé': 'Posé', 'Payé': 'Posé', Clos: 'Clos', 'Annulé': 'Clos',
}
/** Statut du parcours qui correspond à une valeur technicien (le technicien ne reçoit pas le statut brut). */
export const TECHNICIEN_VERS_STATUT: Record<StatutTechnicien, StatutDossier> = {
  Ouvert: 'Nouveau', 'Avant pose': 'Avant pose', 'Pendant pose': 'Pendant pose', 'Après pose': 'Après pose', 'Posé': 'Posé', Clos: 'Clos',
}

export const EQUIPEMENTS = [
  ['camera_adas', 'Caméra ADAS'], ['capteur_pluie', 'Capteur pluie / lumière'], ['chauffant', 'Chauffant'],
  ['hud', 'Affichage tête haute'], ['joint', 'Besoin d’un joint'],
] as const
/** Vitrage endommagé (dossiers.vitrage, supabase/41) : renseigné par l'opérateur, jamais par le client ; le portail adapte ses consignes photo. */
export const VITRAGES = [
  { value: 'pare_brise', label: 'Pare-brise' },
  { value: 'vitre_avant_gauche', label: 'Vitre avant gauche' },
  { value: 'vitre_avant_droite', label: 'Vitre avant droite' },
  { value: 'vitre_arriere_gauche', label: 'Vitre arrière gauche' },
  { value: 'vitre_arriere_droite', label: 'Vitre arrière droite' },
  { value: 'lunette_arriere', label: 'Lunette arrière' },
] as const
export type Vitrage = (typeof VITRAGES)[number]['value']
export const VITRAGE_DEFAUT: Vitrage = 'pare_brise'
export const vitrageLabel = (v: string | null | undefined): string => VITRAGES.find((x) => x.value === v)?.label ?? VITRAGES[0].label
export type EquipVal = 'oui' | 'non' | 'verifier'
export const EQUIP_LABEL: Record<EquipVal, string> = { oui: 'Oui', non: 'Non', verifier: 'À vérifier' }

export interface Dossier {
  /** 15/12/2026 (SQL 158) : avis d’impôt et attestation ne portent pas la même plaque (jamais bloquant) */ alerte_plaque?: string | null; alerte_plaque_at?: string | null
  /** 16/12/2026 (SQL 162) : vérification bris de glace */ verif_bdg?: 'ok' | 'assure_attente' | 'attente' | 'refuse' | null; verif_bdg_at?: string | null
  /** 15/12/2026 (SQL 158) : cession de créance signée (réponse commune CRM / saisie) */ cession_signee?: boolean | null; cession_signee_at?: string | null; cession_signee_par?: string | null
  /** 15/12/2026 (SQL 158) : cadeau réglé (chèque / virement) ou envoyé (objet) */ cadeau_remis_at?: string | null; cadeau_remis_par?: string | null
  id: string; numero: string; statut: StatutDossier; statut_change_at: string
  /** Renseigné pour le technicien (vue dossiers_tech) ; `statut` y est alors déduit de cette valeur, jamais le statut brut. */
  statut_technicien?: StatutTechnicien
  technicien_id: string | null; created_at: string; updated_at: string
  plaque: string | null; /* peut être vide tant que le dossier n'est pas « Planifié » */ vin: string | null; marque: string | null; modele: string | null; annee: number | null; finition: string | null
  equipements: Record<string, EquipVal>
  /** adresse lue sur l’avis d’impôt (information) ; ce n'est PAS l'adresse d'intervention (client_adresse) */ adresse_carte_grise?: string | null
  client_nom: string | null; client_prenom?: string | null; client_telephone: string | null; client_email: string | null; client_adresse: string | null
  assureur: string | null; n_contrat: string | null; n_sinistre: string | null
  /** Suivi du bureau avant l'intervention (SQL 82, supabase/functions/_shared/etapes.ts) ; absent tant que la base n'est pas à jour */ etape_bureau?: string | null
  date_sinistre: string | null; date_declaration: string | null; franchise: number | null
  /** Lieu du sinistre, ville ou code postal (SQL 88) */ lieu_sinistre?: string | null; lieu_sinistre_insee?: string | null
  date_intervention: string | null; creneau: string | null; ref_pare_brise: string | null
  /** 09/12/2026 (SQL 143) : rendez-vous de principe noté par la saisie (interne) */ rdv_principe_at?: string | null; rdv_principe_par?: string | null
  heure_intervention?: string | null; heure_fin_intervention?: string | null; contexte_sinistre?: string | null;
  /** Rendez-vous (lot 47) : adresse localisée, parking choisi, prix du partenaire figé, météo, SMS du lieu */
  rdv_adresse?: string | null; rdv_lat?: number | null; rdv_lon?: number | null; rdv_code_insee?: string | null; rdv_commune?: string | null
  rdv_parking_id?: string | null; rdv_parking_nom?: string | null
  prix_partenaire?: number | null; prix_detail?: unknown; prix_fige_at?: string | null; prix_partner_id?: string | null
  meteo_verdict?: 'favorable' | 'pluie' | 'trop_tot' | null; meteo_checked_at?: string | null
  sms_lieu_texte?: string | null; sms_lieu_prepare_at?: string | null; sms_lieu_envoye_at?: string | null
  calibrage_statut?: CalibrageStatut | null
  /** Vitrage endommagé (défaut pare_brise) ; mots-clés de circonstance choisis par l'opérateur (supabase/41) */
  vitrage?: Vitrage | null; circonstance_tags?: string[] | null
  /** éléments endommagés cochés (libellés Réseauglass, SQL 78) */ elements_endommages?: string[] | null
  /** Technicien apporteur d'affaires qui a amené ce client (lien /apporteur, supabase/64) */ apporteur_contact_id?: string | null
  calibrage_requis: boolean; calibreur_id: string | null
  /** « Un calibrage est-il nécessaire ? » répondu à l'envoi au technicien (SQL 129) */ calibrage_reponse?: 'oui' | 'non' | null
  /** « Le client a-t-il envoyé toutes les photos ? » (SQL 130) */ photos_client?: 'oui' | 'non' | null
  /** photos du constat redemandées au technicien, une par une (SQL 132) ; null = automatique */ tech_photos_demandees?: string[] | null
  calibration_status: 'calibre' | 'non_calibre' | null; calibration_note: string | null; calibration_at: string | null; calibration_conforme?: boolean | null
  sent_to_tech_at: string | null; tech_seen_at: string | null; tech_done_at: string | null; tech_contact_id?: string | null; tech_envoye_at?: string | null
  tech_demande?: string | null
  tech_messagerie_at?: string | null; nrp?: number; nrp_at?: string | null; nrp_source?: string | null; sent_to_calibreur_at: string | null
  montant_pb_pose: number | null; montant_vitrage: number | null; montant_pose: number | null; montant_accessoires: number | null; montant_calibrage: number | null; franchise_offerte: boolean; total_assureur: number | null
}

/** Niveau d'accès : admin = super administrateur ; operateur = gestion des dossiers sans forçage de statut ni gestion des comptes. */
export type Role = 'admin' | 'technicien' | 'calibreur' | 'telepro' | 'operateur'
export const CALIBRAGE_STATUTS = ['non_requis', 'realise', 'sous_traite', 'a_planifier'] as const
export type CalibrageStatut = (typeof CALIBRAGE_STATUTS)[number]
export interface Profile { id: string; role: Role; role_key?: string | null; nom: string | null; contact_id?: string | null; active?: boolean }

export interface AuditEntry {
  id: number; user_id: string | null; action: string; details: Record<string, unknown> | null
  lat: number | null; lng: number | null; created_at: string
  motif?: string | null; statut_avant?: string | null; statut_apres?: string | null; user_agent?: string | null
}

// Dates affichées : jamais « Invalid Date » (valeur vide ou illisible → « — »)
const dateOk = (d: string | null | undefined) => { const x = d ? new Date(d) : null; return x && !isNaN(x.getTime()) ? x : null }
export const dateFR = (d: string | null | undefined) => dateOk(d)?.toLocaleDateString('fr-FR') ?? '—'
export const dateTimeFR = (d: string | null | undefined) => dateOk(d)?.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) ?? '—'
export const progress = (s: StatutDossier) => Math.round(((statutIndex(s) + 1) / STATUTS_DOSSIER.length) * 100)

// Gros boîtier derrière le rétroviseur (question facultative posée par l'équipe) : indice de caméra / capteur de pluie, ne règle rien
export const boitierTexte = (d?: Pick<Dossier, 'equipements'>) => { const v = (d?.equipements as Record<string, string> | undefined)?.boitier_retro; return v === 'oui' ? 'oui (caméra ou capteur de pluie probable)' : v === 'non' ? 'non' : v === 'ne_sait_pas' ? 'ne sait pas' : '' }

