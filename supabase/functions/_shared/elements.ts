// Éléments endommagés, mêmes libellés que Réseauglass (relevés le 23/11/2026 sur leur outil de saisie). Partagé par le formulaire public
// (src/saisie), le CRM et la fonction saisie-dossier (validation). Plusieurs éléments peuvent être cochés, comme chez Réseauglass.
const GD = (nom: string) => [`${nom} - [Gauche]`, `${nom} - [Droite]`]

export const GROUPES_ELEMENTS: { titre: string; elements: string[] }[] = [
  { titre: 'Pare-brise et lunette', elements: ['Pare-brise', 'Lunette arrière', 'Lunette arrière inférieure', 'Lunette arrière supérieure', 'Pavillon panoramique'] },
  { titre: 'Vitres des portes', elements: [
    ...GD('Vitre porte latérale avant'), ...GD('Vitre porte latérale arrière'),
    ...GD('Vitre triangulaire avant'), ...GD('Vitre triangulaire porte latérale avant'), ...GD('Vitre arrière porte latérale arrière'),
    ...GD('Vitre custode arrière'), ...GD('Vitre arrière custode arrière'),
  ] },
  { titre: 'Utilitaires et panneaux latéraux', elements: [
    ...GD('Vitres portes chargement arrière (Utilitaire)'), ...GD('Ensemble vitre panneau latéral'), ...GD('Vitre avant panneau latéral'),
    ...GD('Vitre coulissante avant panneau latéral'), ...GD('Vitre centrale panneau latéral'), ...GD('Vitre coulissante centrale panneau latéral'),
    ...GD('Vitre arrière panneau latéral'), ...GD('Vitre coulissante arrière panneau latéral'), ...GD('Vitre avant de panneau latéral arrière'),
    ...GD('Vitre arrière de panneau latéral arrière'), ...GD('Vitre rallonge de panneau latéral arrière'), ...GD('Vitre supérieure panneau latéral'),
  ] },
  { titre: 'Toit', elements: [
    ...GD('Pavillon avant'), ...GD('Pavillon arrière'), 'Toit ouvrant avant vitré (complet)', 'Vitre toit ouvrant central', 'Toit ouvrant arrière vitré (complet)',
    'Vitre toit ouvrant arrière', 'Toit ouvrant complet à lamelles', 'Lamelle 1 de toit ouvrant', 'Lamelle 2 de toit ouvrant', 'Lamelle 3 de toit ouvrant',
    'Lamelle 4 de toit ouvrant', 'Lamelle 5 de toit ouvrant',
  ] },
  { titre: 'Phares et feux', elements: [
    ...GD('Phare avant (complet)'), ...GD('Phare avant (extérieur)'), ...GD('Feu diurne (extérieur)'), ...GD('Vitre phare avant'),
    ...GD('Phare antibrouillard avant (complet)'), ...GD('Phare antibrouillard avant'), ...GD('Clignotant avant (complet)'),
    ...GD('Feu arrière (complet)'), ...GD('Feu arrière antibrouillard'), ...GD('Feu arrière (extérieur)'), ...GD('Feu arrière complet (intérieur)'),
    ...GD('Ecran feu arrière (extérieur)'), ...GD('Ecran feu arrière (intérieur)'),
  ] },
  { titre: 'Rétroviseurs', elements: [
    ...GD('Rétroviseur extérieur (complet)'), 'Rétroviseur intérieur', ...GD('Vitre rétroviseur extérieur avant'), ...GD('Vitre inférieure rétroviseur (VU)'),
  ] },
]
export const ELEMENTS: readonly string[] = GROUPES_ELEMENTS.flatMap((g) => g.elements)
/** Les plus fréquents, proposés en premier */
export const ELEMENTS_COURANTS = ['Pare-brise', 'Lunette arrière', 'Vitre porte latérale avant - [Gauche]', 'Vitre porte latérale avant - [Droite]', 'Vitre porte latérale arrière - [Gauche]', 'Vitre porte latérale arrière - [Droite]']

/** Vitrage principal du dossier (colonne dossiers.vitrage, sert au parcours et au calibrage) déduit des éléments cochés, sinon null */
const VERS_VITRAGE: Record<string, string> = {
  'Pare-brise': 'pare_brise', 'Lunette arrière': 'lunette_arriere',
  'Vitre porte latérale avant - [Gauche]': 'vitre_avant_gauche', 'Vitre porte latérale avant - [Droite]': 'vitre_avant_droite',
  'Vitre porte latérale arrière - [Gauche]': 'vitre_arriere_gauche', 'Vitre porte latérale arrière - [Droite]': 'vitre_arriere_droite',
}
export function vitragePrincipal(elements: readonly string[]): string | null {
  for (const e of Object.keys(VERS_VITRAGE)) if (elements.includes(e)) return VERS_VITRAGE[e]!
  return null
}
