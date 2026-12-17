// 09/12/2026 (demande du propriétaire) : les photos demandées suivent ce que la saisie a coché.
// « Voiture de face, plaque visible » n'a de sens que pour un pare-brise : pour une vitre gauche, une custode, une lunette
// ou un toit, la photo d'ensemble, le gros plan et les photos de pose du technicien changent de vue.
// Une seule source pour le portail, les mails (client, relance, technicien), la saisie, le CRM et l'app technicien.
// Pur, sans dépendance : importé par le front (src/…) et par les fonctions Edge.

import { vitragePrincipal } from './elements.ts'

export type Vue = 'avant' | 'arriere' | 'gauche' | 'droite' | 'toit'
export interface Zone {
  /** « le pare-brise », « la vitre avant gauche », « la custode arrière droite » */
  nom: string
  /** sans article : « pare-brise », « vitre avant gauche » */
  court: string
  feminin: boolean
  vue: Vue
  /** pour une vue de côté : l'avant ou l'arrière du véhicule (où se lit la plaque) */
  bout: 'avant' | 'arriere'
  /** vitre de côté (portière, custode, panneau) : souvent cassée en entier, pas d'impact */
  laterale: boolean
}

const PARE_BRISE: Zone = { nom: 'le pare-brise', court: 'pare-brise', feminin: false, vue: 'avant', bout: 'avant', laterale: false }
const z = (court: string, feminin: boolean, vue: Vue, bout: 'avant' | 'arriere', laterale = vue === 'gauche' || vue === 'droite'): Zone =>
  ({ nom: `${feminin ? 'la' : 'le'} ${court}`, court, feminin, vue, bout, laterale })

/** Ancienne colonne dossiers.vitrage (6 valeurs, plus quelques anciennes) */
function depuisVitrage(v: string | null | undefined): Zone | null {
  switch (v) {
    case 'pare_brise': return PARE_BRISE
    case 'lunette_arriere': return z('lunette arrière', true, 'arriere', 'arriere')
    case 'vitre_avant_gauche': return z('vitre avant gauche', true, 'gauche', 'avant')
    case 'vitre_avant_droite': return z('vitre avant droite', true, 'droite', 'avant')
    case 'vitre_arriere_gauche': return z('vitre arrière gauche', true, 'gauche', 'arriere')
    case 'vitre_arriere_droite': return z('vitre arrière droite', true, 'droite', 'arriere')
    case 'vitre_laterale': return z('vitre latérale', true, 'gauche', 'avant')
    case 'toit': return z('toit vitré', false, 'toit', 'avant', false)
    default: return null
  }
}

/** Un élément coché à la saisie (libellés Réseauglass, _shared/elements.ts) */
export function zoneElement(e: string): Zone | null {
  const cote: 'gauche' | 'droite' | null = /\[Gauche\]/i.test(e) ? 'gauche' : /\[Droite\]/i.test(e) ? 'droite' : null
  const base = e.replace(/\s*-\s*\[(Gauche|Droite)\]\s*$/i, '').trim()
  const b = base.toLowerCase()
  const c = cote ? ` ${cote}` : ''
  if (b === 'pare-brise') return PARE_BRISE
  if (b.startsWith('lunette arrière')) return z(b, true, 'arriere', 'arriere')
  if (/pavillon|toit|lamelle/.test(b)) return z(b === 'pavillon panoramique' ? 'toit panoramique' : 'toit vitré', false, 'toit', 'avant', false)
  if (/custode/.test(b)) return z(`custode arrière${c}`, true, cote ?? 'gauche', 'arriere')
  if (/triangulaire avant|triangulaire porte latérale avant/.test(b)) return z(`vitre triangulaire avant${c}`, true, cote ?? 'gauche', 'avant')
  if (/porte latérale avant/.test(b)) return z(`vitre avant${c}`, true, cote ?? 'gauche', 'avant')
  if (/porte latérale arrière/.test(b)) return z(`vitre arrière${c}`, true, cote ?? 'gauche', 'arriere')
  if (/chargement arrière/.test(b)) return z(`vitre de porte arrière${c}`, true, 'arriere', 'arriere', false)
  if (/panneau latéral/.test(b)) return z(`vitre latérale${c}`, true, cote ?? 'gauche', 'arriere')
  if (/rétroviseur intérieur/.test(b)) return z('rétroviseur intérieur', false, 'avant', 'avant', false)
  if (/rétroviseur/.test(b)) return z(`rétroviseur${c}`, false, cote ?? 'gauche', 'avant', false)
  if (/^(feu|ecran feu|écran feu)/.test(b) || /feu arrière/.test(b)) return z(`${b.replace(/\s*\(.*\)/, '')}${c}`, false, 'arriere', 'arriere', false)
  if (/phare|clignotant|feu diurne/.test(b)) return z(`${b.replace(/\s*\(.*\)/, '')}${c}`, false, 'avant', 'avant', false)
  return null
}

/** Zone des photos du dossier : d'abord les éléments cochés par la saisie (le vitrage en premier), sinon la colonne vitrage, sinon le pare-brise */
export function zoneDossier(d: { vitrage?: string | null; elements_endommages?: readonly string[] | null; elements?: readonly string[] | null }): Zone {
  const el = (d.elements_endommages ?? d.elements ?? []).filter((x) => typeof x === 'string')
  const zones = el.map(zoneElement).filter((x): x is Zone => !!x)
  // un vitrage (pare-brise, vitre, lunette, toit) passe avant un phare ou un rétroviseur coché en plus
  const vitre = zones.find((x) => /pare-brise|vitre|custode|lunette|toit/.test(x.court))
  // vitrage changé ensuite dans le CRM (« Vitre avant gauche » alors que la saisie avait coché « Pare-brise ») : le dernier choix gagne.
  // Une custode, un toit… n'ont pas d'équivalent dans la colonne (6 valeurs) : là, les éléments cochés font foi.
  const principal = vitragePrincipal(el)
  if (principal && d.vitrage && d.vitrage !== principal && depuisVitrage(d.vitrage)) return depuisVitrage(d.vitrage)!
  return vitre ?? zones[0] ?? depuisVitrage(d.vitrage) ?? PARE_BRISE
}

const e = (zn: Zone) => (zn.feminin ? 'e' : '')
const coteDe = (zn: Zone) => `côté ${zn.vue === 'droite' ? 'droit' : zn.vue}`
const boutDe = (zn: Zone) => (zn.bout === 'avant' ? 'avant' : 'arrière')

// ---------------------------------------------------------------- photos du client (portail, mails, saisie, CRM)

/** Titre de la photo d'ensemble (cl_bris_1, ex-« la voiture de face, plaque visible ») */
export function titrePlanLarge(zn: Zone): string {
  switch (zn.vue) {
    case 'avant': return zn.court === 'pare-brise' ? 'La voiture de face, plaque visible' : `La voiture de face, plaque visible, ${zn.nom} en entier`
    case 'arriere': return `La voiture de l’arrière, plaque visible, ${zn.nom} en entier`
    case 'toit': return `La voiture en entier, plaque visible`
    default: return `Le ${coteDe(zn)} de la voiture, ${zn.nom} en entier`
  }
}
/** Même chose en minuscules, pour une liste ou une phrase */
export const courtPlanLarge = (zn: Zone) => titrePlanLarge(zn).replace(/^L/, 'l')

/** Titre du gros plan (cl_bris_2) */
export function titreGrosPlan(zn: Zone): string {
  if (zn.court === 'pare-brise') return 'Le gros plan de l’impact'
  return zn.laterale ? `Le gros plan de ${zn.nom} cassée` : `Le gros plan de l’impact sur ${zn.nom}`
}
export const courtGrosPlan = (zn: Zone) => titreGrosPlan(zn).replace(/^L/, 'l')

/** Consigne courte de la photo d'ensemble (aide sous le bouton, mail) */
export function aidePlanLarge(zn: Zone): string {
  switch (zn.vue) {
    case 'avant': return 'Toute la voiture de face, la plaque bien lisible'
    case 'arriere': return `Toute la voiture de l’arrière, la plaque bien lisible, ${zn.nom} en entier`
    case 'toit': return 'Toute la voiture, la plaque bien lisible, le toit visible si possible'
    default: return `Tout le ${coteDe(zn)} de la voiture, ${zn.nom} en entier (de trois quarts ${boutDe(zn)} pour voir la plaque)`
  }
}

/** Ligne du mail du lien : « Une photo du pare-brise en entier » */
export const ligneMailPhoto = (zn: Zone) => `Une photo ${zn.feminin ? 'de la' : 'du'} ${zn.court} en entier`

// ---------------------------------------------------------------- photos du technicien (app /tech, mails, CRM)

/** Vue imposée pour les photos de pose (preuve que c'est ce véhicule) */
export function vueTech(zn: Zone): string {
  switch (zn.vue) {
    case 'avant': return 'De face, plaque visible'
    case 'arriere': return 'De l’arrière, plaque visible'
    case 'toit': return 'Vue d’ensemble, plaque visible'
    default: return `C${coteDe(zn).slice(1)}, de trois quarts ${boutDe(zn)}, plaque visible`
  }
}
export function photosTech(zn: Zone): { constat_impact: string; constat_compteur: string; constat_plaque: string; avant: string; pendant: string; apres: string } {
  const v = vueTech(zn)
  return {
    constat_impact: zn.court === 'pare-brise' ? 'Gros plan sur l’impact ou la fissure, bien net' : `Gros plan sur ${zn.nom}${zn.laterale ? ' cassée' : ''} (impact, fissure ou bris), bien net`,
    constat_compteur: 'Le compteur allumé, kilométrage lisible',
    constat_plaque: zn.court === 'pare-brise' ? 'Le véhicule de face, plaque bien lisible' : `${v}, ${zn.nom} en entier`,
    avant: `${v}, ${zn.court} abîmé${e(zn)} encore en place`,
    pendant: `${v}, ${zn.court} déposé${e(zn)}`,
    apres: `${v}, ${zn.feminin ? 'nouvelle' : 'nouveau'} ${zn.court} posé${e(zn)}`,
  }
}
/** Noms courts des photos du technicien (listes, notifications, mails) */
export function nomsPhasesTech(zn: Zone): { constat_impact: string; constat_compteur: string; constat_plaque: string } {
  return {
    constat_impact: zn.court === 'pare-brise' ? 'Gros plan de l’impact' : titreGrosPlan(zn).replace(/^Le g/, 'G'),
    constat_compteur: 'Compteur (kilométrage)',
    constat_plaque: zn.vue === 'avant' ? 'Face avant, plaque visible' : zn.vue === 'arriere' ? 'Arrière, plaque visible' : zn.vue === 'toit' ? 'Vue d’ensemble, plaque visible' : `C${coteDe(zn).slice(1)}, plaque visible`,
  }
}
/** Phrase du mail « Intervention confirmée » */
export const phraseMailPose = (zn: Zone) =>
  `Sur place, prenez les <b>photos</b> dans l’app (${vueTech(zn).toLowerCase()}) : avant, pendant (${zn.court} déposé${e(zn)}), après.`
