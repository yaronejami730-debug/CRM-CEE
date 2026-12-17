// Parcours guidé du portail client : logique pure, sans React, testée par vitest.
// L'étape de départ se DÉDUIT de l'état serveur (rien en localStorage) : deux appareils voient le même point.
import { type ClientPhotoKey } from '../contracts'
import type { PortalState, SlotState } from './api'
import { aidePlanLarge, titreGrosPlan, titrePlanLarge, zoneDossier, type Zone } from '../../supabase/functions/_shared/photos-vitrage'

// CRM Eco Habitat (17/12/2026, SQL 170) : 1 avis d'impôt → 2 taxe foncière → 3 carte d'identité → 4 adresse des travaux puis récapitulatif.
// Clés de stockage conservées : cl_carte_grise = avis d'impôt, cl_memo_assurance = taxe foncière ; nouvelle : cl_identite.
export type StepId = 'avis_impot' | 'taxe_fonciere' | 'identite' | 'radiateurs' | 'chauffage' | 'ballon' | 'adresse' | 'recap' | 'done'
/** Ordre des écrans. */
export const STEP_ORDER: readonly StepId[] = ['avis_impot', 'taxe_fonciere', 'identite', 'adresse', 'recap']
/** Numéro affiché « Étape n sur 4 » (l'adresse et le récapitulatif forment l'étape 4). */
export const STEP_NUMBER: Record<StepId, number> = { avis_impot: 1, taxe_fonciere: 2, identite: 3, radiateurs: 4, chauffage: 4, ballon: 4, adresse: 4, recap: 4, done: 4 }
export const STEP_TOTAL = 4
/** Plus de photos du véhicule dans le parcours CEE (gardé vide pour les écrans qui l'importent encore). */
export const PHOTO_STEPS: readonly { step: StepId; slot: string; key: ClientPhotoKey; n: number; optional: boolean }[] = []
export const isOptionalStep = (_s: StepId) => false
/** Pièce attendue à chaque étape. */
export const STEP_SLOT: Partial<Record<StepId, string>> = { avis_impot: 'cl_carte_grise', taxe_fonciere: 'cl_memo_assurance', identite: 'cl_identite', radiateurs: 'cl_bris_1', chauffage: 'cl_bris_2', ballon: 'cl_bris_3' }
/** 17/12/2026 : photos de l'équipement, seulement quand le bureau les demande (facultatives, hors des 3 pièces obligatoires). */
export const EQUIP_STEPS = ['radiateurs', 'chauffage', 'ballon'] as const
export const isEquipStep = (s: StepId): s is (typeof EQUIP_STEPS)[number] => (EQUIP_STEPS as readonly string[]).includes(s)
/** Pièces du client (toutes chiffrées, photo ou PDF). */
export const DOC_STEPS = ['avis_impot', 'taxe_fonciere', 'identite'] as const
export const DOC_INFO: Record<(typeof DOC_STEPS)[number] | (typeof EQUIP_STEPS)[number], { titre: string; court: string; aide: string; bouton: string; plusTard: string }> = {
  radiateurs: { titre: 'Une photo de vos radiateurs', court: 'la photo des radiateurs', aide: 'Un radiateur en entier, bien éclairé, dans une pièce à vivre.', bouton: 'Photographier un radiateur', plusTard: 'Plus tard' },
  chauffage: { titre: 'Une photo de votre chauffage actuel', court: 'la photo du chauffage', aide: 'Votre chaudière (ou appareil de chauffage) en entier, avec sa plaque si possible.', bouton: 'Photographier mon chauffage', plusTard: 'Plus tard' },
  ballon: { titre: 'Une photo de votre ballon d’eau chaude', court: 'la photo du ballon', aide: 'Le ballon d’eau chaude en entier, avec son étiquette si possible.', bouton: 'Photographier mon ballon', plusTard: 'Plus tard' },
  avis_impot: { titre: 'Votre avis d’impôt', court: 'l’avis d’impôt', aide: 'Le dernier avis d’impôt sur le revenu, toutes les pages (le revenu fiscal de référence doit être lisible). En photo ou en PDF.', bouton: 'Photographier mon avis d’impôt', plusTard: 'Envoyer mon avis d’impôt plus tard' },
  taxe_fonciere: { titre: 'Votre taxe foncière', court: 'la taxe foncière', aide: 'Le dernier avis de taxe foncière du logement des travaux, en entier. En photo ou en PDF.', bouton: 'Photographier ma taxe foncière', plusTard: 'Envoyer ma taxe foncière plus tard' },
  identite: { titre: 'Votre carte d’identité', court: 'la carte d’identité', aide: 'Recto et verso, à plat, bien éclairée, les 4 coins visibles. Passeport accepté. Ajoutez le verso en deuxième photo.', bouton: 'Photographier ma carte d’identité', plusTard: 'Envoyer ma carte d’identité plus tard' },
}
export const isDocStep = (s: StepId): s is (typeof DOC_STEPS)[number] | (typeof EQUIP_STEPS)[number] => (DOC_STEPS as readonly string[]).includes(s) || isEquipStep(s)
export const stepOfSlot = (slot: string): StepId | undefined => (Object.keys(STEP_SLOT) as StepId[]).find((k) => STEP_SLOT[k] === slot)
export const isPhotoStep = (_s: StepId) => false
export const EXTRA_SLOTS = ['cl_bris_4', 'cl_bris_5', 'cl_bris_6'] as const

const bySlot = (st: PortalState) => Object.fromEntries(st.completude.slots.map((s) => [s.slot, s])) as Record<string, SlotState | undefined>
/** Pièce reçue et pas « à refaire ». */
export const slotOk = (s: SlotState | undefined) => !!s && s.photos > 0 && s.statut !== 'a_refaire'
export const slotRedo = (s: SlotState | undefined) => !!s && s.statut === 'a_refaire'

/** Une étape est complète quand ce qu'elle demande est enregistré côté serveur (et rien « à refaire »). */
export function stepDone(step: StepId, st: PortalState): boolean {
  const by = bySlot(st)
  switch (step) {
    case 'avis_impot': case 'taxe_fonciere': case 'identite': case 'radiateurs': case 'chauffage': case 'ballon': return slotOk(by[STEP_SLOT[step]!])
    case 'adresse': return !!st.renseigne?.adresse
    case 'recap': return DOC_STEPS.every((s) => stepDone(s, st))
    case 'done': return !!st.declared_at
  }
}

/** Étape de départ : déclaration enregistrée → confirmation ; pièce « à refaire » → son écran ; sinon la première incomplète ; tout complet → récapitulatif. */
export function startStep(st: PortalState): { step: StepId; redo?: string } {
  if (st.declared_at) return { step: 'done', redo: firstRedo(st) }
  const redo = firstRedo(st)
  if (redo) return { step: stepOfSlot(redo)!, redo }
  for (const s of STEP_ORDER) if (s !== 'recap' && !stepDone(s, st)) return { step: s }
  return { step: 'recap' }
}
/** La première pièce « à refaire » dans l'ordre du parcours, sinon undefined. */
export function firstRedo(st: PortalState): string | undefined {
  const by = bySlot(st)
  for (const s of [...STEP_ORDER, ...EQUIP_STEPS]) { const slot = STEP_SLOT[s]; if (slot && slotRedo(by[slot])) return slot }
  return undefined
}
/** Ce qui manque encore, dans l'ordre du parcours (l'adresse est recommandée mais ne bloque pas). */
export function missing(st: PortalState): string[] {
  const by = bySlot(st), out: string[] = []
  for (const s of DOC_STEPS) if (!slotOk(by[STEP_SLOT[s]!])) out.push(DOC_INFO[s].court)
  return out
}
/** Étape suivante après « Continuer » / « plus tard » : on saute ce qui est déjà fait. */
export function prochaineEtape(depuis: StepId, st: PortalState, _vues: ReadonlySet<StepId>): StepId {
  // photo d'équipement demandée : la suivante encore « à refaire », sinon le récapitulatif
  if (isEquipStep(depuis)) { const r = firstRedo(st); const s = r ? stepOfSlot(r) : undefined; return s && s !== depuis && isEquipStep(s) ? s : 'recap' }
  for (let n = nextStep(depuis); n; n = nextStep(n)) {
    if (n === 'recap') return 'recap'
    if (!stepDone(n, st)) return n
  }
  return 'recap'
}
/** Première pièce obligatoire encore absente, sinon null. */
export function premiereManquante(st: PortalState): StepId | null {
  for (const s of DOC_STEPS) if (!stepDone(s, st)) return s
  return null
}
export const prevStep = (s: StepId): StepId | undefined => STEP_ORDER[STEP_ORDER.indexOf(s) - 1]
export const nextStep = (s: StepId): StepId | undefined => STEP_ORDER[STEP_ORDER.indexOf(s) + 1]

// ---------------------------------------------------------------- Date du sinistre (même règle que le serveur : Europe/Paris, ≤ 2 ans, pas le futur)
export const todayParis = (now = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
export const addDaysIso = (iso: string, days: number): string => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}
export function validateDate(s: string, today = todayParis()): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return 'Entrez une date valide.'
  const [y, m, d] = s.split('-').map(Number) as [number, number, number]
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return 'Entrez une date valide.'
  if (s > today) return 'La date ne peut pas être dans le futur.'
  const [ty, tm, td] = today.split('-').map(Number) as [number, number, number]
  if (dt < new Date(Date.UTC(ty - 2, tm - 1, td))) return 'Vérifiez la date.'
  return null
}
export const fmtDateIso = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y!, m! - 1, d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) }

// ---------------------------------------------------------------- Consignes photo selon le vitrage (le pare-brise est le cas soigné)
export const PHOTO_TITLE: Record<ClientPhotoKey, string> = { gros_plan: 'Le gros plan de l’impact', interieur: 'Le kilométrage', plan_large: 'La voiture de face, plaque visible' }
type Guide = { text: string; tips: string[] }
type Family = 'pare_brise' | 'portiere' | 'lunette'
const familyOf = (v: string | null | undefined): Family => (v === 'lunette_arriere' ? 'lunette' : v && v !== 'pare_brise' ? 'portiere' : 'pare_brise')
/** Nom du vitrage dans les phrases (« le pare-brise », « la vitre », « la lunette arrière »). */
export const vitrageWord = (v: string | null | undefined): string => (familyOf(v) === 'pare_brise' ? 'le pare-brise' : familyOf(v) === 'lunette' ? 'la lunette arrière' : 'la vitre')
const GUIDES: Record<Family, Record<ClientPhotoKey, Guide>> = {
  pare_brise: {
    gros_plan: { text: 'L’impact, de près et net.', tips: ['Approchez à 10-15 cm', 'Touchez l’écran sur l’impact', 'Une pièce ou votre doigt à côté, pour l’échelle'] },
    plan_large: { text: 'Reculez devant la voiture : toute la voiture de face, la plaque bien lisible, le pare-brise en entier.', tips: ['3 à 4 mètres devant la voiture', 'La plaque d’immatriculation bien lisible', 'Toute la voiture dans l’image, sans rien couper'] },
    interieur: { text: 'Contact mis : le compteur allumé, le kilométrage bien lisible.', tips: ['Mettez le contact (sans démarrer si vous voulez)', 'Le kilométrage net et lisible, sans reflet', 'Lampe du téléphone si c’est sombre'] },
  },
  portiere: {
    gros_plan: { text: 'L’impact ou l’ouverture, de près.', tips: ['15-20 cm de la vitre', 'Vitre brisée : le bord restant et les débris', 'Ne touchez pas les morceaux'] },
    plan_large: { text: 'Reculez : prenez toute la portière et sa vitre en entier, sans rien couper.', tips: ['2 à 3 mètres, face à la portière', 'Téléphone à la verticale', 'La plaque si possible (de trois quarts)'] },
    interieur: { text: 'Contact mis : le compteur allumé, le kilométrage bien lisible.', tips: ['Mettez le contact (sans démarrer si vous voulez)', 'Le kilométrage net et lisible, sans reflet', 'Lampe du téléphone si c’est sombre'] },
  },
  lunette: {
    gros_plan: { text: 'L’impact ou l’ouverture, de près.', tips: ['15-20 cm de la lunette', 'Une pièce ou votre doigt à côté, pour l’échelle', 'Ne touchez pas les morceaux'] },
    plan_large: { text: 'Reculez derrière la voiture : prenez toute la lunette en entier, sans rien couper.', tips: ['2 à 3 mètres derrière le véhicule', 'Téléphone à la verticale', 'Hayon fermé, plaque visible'] },
    interieur: { text: 'Contact mis : le compteur allumé, le kilométrage bien lisible.', tips: ['Mettez le contact (sans démarrer si vous voulez)', 'Le kilométrage net et lisible, sans reflet', 'Lampe du téléphone si c’est sombre'] },
  },
}
export const photoGuide = (key: ClientPhotoKey, vitrage: string | null | undefined): Guide => GUIDES[familyOf(vitrage)][key]
// 09/12/2026 : la zone vient des éléments cochés par la saisie (custode, vitre gauche, toit…), voir supabase/functions/_shared/photos-vitrage.ts
export type VitrageInfo = { vitrage?: string | null; elements?: readonly string[] | null }
export const zonePortail = (f: VitrageInfo): Zone => zoneDossier(f)
/** Clé de vitrage la plus proche, pour les illustrations et les consignes existantes */
export function vitrageProche(z: Zone): string {
  if (z.court === 'pare-brise') return 'pare_brise'
  if (z.vue === 'arriere') return 'lunette_arriere'
  if (z.vue === 'gauche' || z.vue === 'droite') return `vitre_${z.bout}_${z.vue}`
  return 'pare_brise'
}
/** Titre de la photo, adapté à la zone (« Le côté gauche de la voiture, la custode arrière gauche en entier ») */
export const photoTitle = (key: ClientPhotoKey, z: Zone): string => (key === 'plan_large' ? titrePlanLarge(z) : key === 'gros_plan' ? titreGrosPlan(z) : PHOTO_TITLE.interieur)
/** Consignes adaptées : la photo d'ensemble décrit la bonne vue */
export function photoGuideZone(key: ClientPhotoKey, z: Zone): Guide {
  const g = photoGuide(key, vitrageProche(z))
  return key === 'plan_large' && z.court !== 'pare-brise' ? { ...g, text: `${aidePlanLarge(z)}.` } : g
}
/** Famille d'illustration (SVG) pour une photo et un vitrage. */
export const photoFamily = familyOf
