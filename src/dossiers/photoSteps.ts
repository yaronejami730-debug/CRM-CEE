import type { Dossier } from './types'

export type Phase = 'Avant' | 'Pendant' | 'Après' | 'Documents' | 'Calibrage'
export type Frame = 'wide' | 'plate' | 'vin' | 'closeup' | 'doc'
export interface PhotoStep {
  key: string; n?: number; phase: Phase; label: string; guide: string; frame: Frame
  required: boolean; onlyIf?: (d: Dossier) => boolean
  who?: 'calibreur' // prise uniquement par le calibreur
  legacy?: boolean // ancienne prise de vue : affichée seulement si une photo existe déjà
}
const camera = (d: Dossier) => d.equipements?.camera_adas === 'oui'

// SOURCE DE VÉRITÉ des photos obligatoires (3 au total : avant = dommage en gros plan, pendant = baie vide, après = avant du véhicule). 6 photos au maximum par intervention : 2 par phase, la seconde (face du véhicule, cordon de colle, tableau de bord) est facultative. Les autres prises de vue sont `legacy` : plus proposées, visibles seulement si une photo existe déjà. Le serveur la reprend dans `tech_has_photos` (supabase/57_checklist_3_photos.sql) : toute modification
// se fait ici ET dans cette fonction. Le test src/sql/checklistTech.test.ts compare les deux, phase par phase (avec et sans caméra ADAS).
// `legacy` : ancienne prise de vue, plus demandée ; elle reste affichée seulement si une photo existe déjà (rien n'est perdu).
const C = (k: string, n: number, phase: Phase, label: string, guide: string, frame: Frame, extra: Partial<PhotoStep> = {}): PhotoStep =>
  ({ key: k, n, phase, label, guide, frame, required: true, ...extra })

export const PHOTO_STEPS: PhotoStep[] = [
  // AVANT : véhicule (4 faces), pare-brise endommagé, tableau de bord contact mis
  C('av_face', 1, 'Avant', 'Véhicule de face (avant)', 'Place-toi devant : tout le véhicule dans le cadre, plaque bien visible', 'wide', { required: false }),
  C('av_cote_g', 0, 'Avant', 'Côté gauche', 'Véhicule entier, côté gauche', 'wide', { required: false , legacy: true }),
  C('av_cote_d', 0, 'Avant', 'Côté droit', 'Véhicule entier, côté droit', 'wide', { required: false , legacy: true }),
  C('av_dommage_large', 0, 'Avant', 'Pare-brise endommagé (plan large)', 'Dommage en plan large : montrer sa position dans le champ de vision', 'wide', { required: false , legacy: true }),
  C('av_dommage_zoom', 2, 'Avant', 'Dommage (gros plan)', 'Gros plan du dommage avec une pièce de monnaie pour l’échelle', 'closeup'),
  C('av_tableau', 3, 'Avant', 'Tableau de bord, contact mis', 'Tableau de bord contact mis : voyants allumés bien lisibles', 'closeup', { required: false , legacy: true }),
  C('av_camera', 4, 'Avant', 'Caméra et capteurs', 'Caméra et capteurs vus de l’intérieur', 'closeup', { required: false, onlyIf: camera , legacy: true }),
  C('av_arriere', 0, 'Avant', 'Véhicule de l’arrière (facultatif)', 'Véhicule entier de l’arrière, plaque visible : seulement si utile', 'wide', { required: false , legacy: true }),
  C('av_vin', 0, 'Avant', 'VIN pare-brise (facultatif)', 'VIN en bas du pare-brise, bien lisible, sans reflet', 'vin', { required: false , legacy: true }),
  C('av_carrosserie', 0, 'Avant', 'Carrosserie autour (ancien)', 'Carrosserie autour du pare-brise : défauts existants', 'wide', { required: false, legacy: true }),
  // PENDANT : pare-brise déposé (preuve pour l'assurance)
  C('pe_baie', 5, 'Pendant', 'Baie vide (vue d’ensemble)', 'Vue d’ensemble de la baie vide, pare-brise déposé', 'wide'),
  C('pe_coin_hg', 0, 'Pendant', 'Feuillure : coin haut gauche', 'Coin haut gauche de la feuillure', 'closeup', { required: false , legacy: true }),
  C('pe_coin_hd', 0, 'Pendant', 'Feuillure : coin haut droit', 'Coin haut droit de la feuillure', 'closeup', { required: false , legacy: true }),
  C('pe_coin_bg', 0, 'Pendant', 'Feuillure : coin bas gauche', 'Coin bas gauche de la feuillure', 'closeup', { required: false , legacy: true }),
  C('pe_coin_bd', 0, 'Pendant', 'Feuillure : coin bas droit', 'Coin bas droit de la feuillure', 'closeup', { required: false , legacy: true }),
  C('pe_bord_haut', 0, 'Pendant', 'Feuillure : bord haut', 'Bord haut de la feuillure sur toute sa longueur', 'wide', { required: false , legacy: true }),
  C('pe_bord_bas', 0, 'Pendant', 'Feuillure : bord bas', 'Bord bas de la feuillure sur toute sa longueur', 'wide', { required: false , legacy: true }),
  C('pe_ancien', 0, 'Pendant', 'Ancien pare-brise déposé', 'Ancien pare-brise déposé, impact bien visible', 'wide', { required: false , legacy: true }),
  C('pe_feuillure', 0, 'Pendant', 'État de la feuillure', 'Feuillure à nu : rouille, ancienne colle retirée', 'wide', { required: false , legacy: true }),
  C('pe_cordon', 6, 'Pendant', 'Primaire et cordon de colle', 'Primaire appliqué et cordon de colle sur toute la périphérie, avant la repose', 'wide', { required: false }),
  C('pe_etiquette', 0, 'Pendant', 'Référence du nouveau pare-brise', 'Étiquette ou marquage du nouveau pare-brise, lisible', 'closeup', { required: false , legacy: true }),
  // APRÈS : contrôle après repose
  C('ap_coin_hg', 0, 'Après', 'Coin haut gauche', 'Coin haut gauche : colle bien répartie, aucun débordement', 'closeup', { required: false , legacy: true }),
  C('ap_coin_hd', 0, 'Après', 'Coin haut droit', 'Coin haut droit : colle bien répartie, aucun débordement', 'closeup', { required: false , legacy: true }),
  C('ap_coin_bg', 0, 'Après', 'Coin bas gauche', 'Coin bas gauche : colle bien répartie, aucun débordement', 'closeup', { required: false , legacy: true }),
  C('ap_coin_bd', 0, 'Après', 'Coin bas droit', 'Coin bas droit : colle bien répartie, aucun débordement', 'closeup', { required: false , legacy: true }),
  C('ap_bord_haut', 0, 'Après', 'Bord haut', 'Bord haut : scellement uniforme', 'wide', { required: false , legacy: true }),
  C('ap_bord_bas', 0, 'Après', 'Bord bas', 'Bord bas : scellement uniforme', 'wide', { required: false , legacy: true }),
  C('ap_camera_fenetre', 7, 'Après', 'Caméra : fenêtre du vitrage', 'Fenêtre du vitrage alignée avec l’objectif, aucune obstruction (colle, film, saleté)', 'closeup', { required: false, onlyIf: camera , legacy: true }),
  C('ap_finale', 8, 'Après', 'Avant du véhicule, pare-brise posé', 'Même vue qu’au début : tout le véhicule de face, plaque visible', 'wide'),
  C('ap_tableau', 9, 'Après', 'Tableau de bord, contact mis', 'Comme au début : voyants allumés bien lisibles', 'closeup', { required: false }),
  C('ap_ultrason', 0, 'Après', 'Écran de mesure ultrason (facultatif)', 'Écran de l’appareil de mesure ; sans photo, une attestation suffit', 'doc', { required: false , legacy: true }),
  C('ap_pose', 0, 'Après', 'Pare-brise posé (facultatif)', 'Nouveau pare-brise posé, plaque visible', 'wide', { required: false , legacy: true }),
  C('ap_vin', 0, 'Après', 'VIN à travers le pare-brise (facultatif)', 'VIN visible à travers le nouveau pare-brise', 'vin', { required: false , legacy: true }),
  C('ap_moulures', 0, 'Après', 'Moulures et joints (ancien)', 'Moulures et joints remontés', 'wide', { required: false, legacy: true }),
  C('ap_calibrage', 0, 'Après', 'Rapport de calibrage', 'Rapport ou écran de calibrage (fait après le technicien : le rapport du calibreur le remplace)', 'doc', { required: false, onlyIf: camera , legacy: true }),
  { key: 'doc_carte_grise', phase: 'Documents', label: 'Avis d’impôt', guide: 'Avis d’impôt à plat, tous les champs lisibles', frame: 'doc', required: false },
  { key: 'doc_attestation', phase: 'Documents', label: 'Taxe foncière', guide: 'Taxe foncière à plat, lisible', frame: 'doc', required: false },
]
// Photos du calibreur : avant / pendant / après, et le rapport qui prouve le calibrage conforme aux préconisations du constructeur
export const CAL_STEPS: PhotoStep[] = [
  { key: 'cal_avant', phase: 'Calibrage', label: 'Véhicule avant calibrage', guide: 'Véhicule en place, plaque visible, avant de commencer', frame: 'wide', required: false, who: 'calibreur' },
  { key: 'cal_pendant', phase: 'Calibrage', label: 'Calibrage en cours', guide: 'Cibles et outil de calibrage installés devant le véhicule', frame: 'wide', required: false, who: 'calibreur' },
  { key: 'cal_apres', phase: 'Calibrage', label: 'Véhicule après calibrage', guide: 'Véhicule après intervention, plaque visible', frame: 'wide', required: false, who: 'calibreur' },
  { key: 'cal_rapport', phase: 'Calibrage', label: 'Rapport de calibrage', guide: 'Écran ou rapport indiquant le calibrage réussi, conforme au constructeur, lisible', frame: 'doc', required: true, who: 'calibreur' },
]
PHOTO_STEPS.push(...CAL_STEPS)
export const PHASES: Phase[] = ['Avant', 'Pendant', 'Après', 'Calibrage', 'Documents']
export const stepsFor = (d: Dossier, existing?: Iterable<string>) => {
  const have = new Set(existing ?? [])
  return PHOTO_STEPS.filter((s) => (!s.onlyIf || s.onlyIf(d)) && (!s.legacy || have.has(s.key)))
}
/** Clés des photos obligatoires d'une phase (miroir de `tech_has_photos`). « apres » comprend aussi celles de « pendant », comme côté serveur. */
export function requiredKeys(d: Pick<Dossier, 'equipements'>, phase: 'avant' | 'pendant' | 'apres'): string[] {
  const labels: Record<string, Phase[]> = { avant: ['Avant'], pendant: ['Pendant'], apres: ['Pendant', 'Après'] }
  return PHOTO_STEPS.filter((s) => s.required && !s.who && labels[phase].includes(s.phase) && (!s.onlyIf || s.onlyIf(d as Dossier))).map((s) => s.key)
}
/** Phase serveur (photos.phase) d'une prise de vue. */
export const SERVER_PHASE: Record<Phase, string> = { Avant: 'avant', Pendant: 'pendant', 'Après': 'apres', Documents: 'documents', Calibrage: 'calibrage' }

/** Import depuis la galerie : jamais pour une photo obligatoire, sauf réglage « toutes » du modèle de checklist (options.galerie). */
export type GalerieMode = 'aucune' | 'facultatives' | 'toutes'
export const galerieAutorisee = (mode: GalerieMode | undefined, required: boolean) => {
  const m = mode ?? 'facultatives'
  return m === 'toutes' || (m === 'facultatives' && !required)
}
