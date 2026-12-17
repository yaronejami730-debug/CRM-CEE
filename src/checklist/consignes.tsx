// Consignes du technicien : pour chaque étape, ce qu'on attend de lui et pourquoi. Valables quel que soit le modèle de checklist enregistré
// (un texte `help` / `why` posé sur l'étape par le modèle passerait avant ; sinon on prend ceux-ci).
export interface Consigne { todo: string; why: string }

const AVANT = 'Constat de l’état du véhicule avant intervention : il vous protège si une panne ou un défaut est signalé après coup.'
export const CONSIGNES: Record<string, Consigne> = {
  av_photos: { todo: 'Prends les trois photos demandées : l’avant du véhicule, le dommage en gros plan et le tableau de bord contact mis.', why: 'Elles prouvent l’état du véhicule et le dommage avant la dépose. L’assureur les exige pour payer.' },
  av_adas: { todo: 'Regarde s’il y a une caméra derrière le rétroviseur et si des voyants d’aide à la conduite sont allumés au tableau de bord.', why: 'Une caméra ADAS impose un calibrage après la pose : cette réponse décide si un calibreur est nécessaire.' },
  av_pluie: { todo: 'Mets les essuie-glaces en mode automatique, passe la main devant le capteur et vérifie qu’ils réagissent.', why: AVANT },
  av_essuie: { todo: 'Teste toutes les vitesses, l’intermittent et l’automatique. Regarde aussi l’état des balais.', why: AVANT },
  av_lave: { todo: 'Actionne le lave-glace : le jet doit sortir de chaque gicleur et viser le pare-brise.', why: AVANT },
  av_chauffant: { todo: 'Active le dégivrage du pare-brise et vérifie qu’il chauffe. Réponds « Absent » si le véhicule n’en a pas.', why: AVANT },
  av_hud: { todo: 'Allume l’affichage tête haute et vérifie qu’il s’affiche. « Absent » si le véhicule n’en a pas.', why: AVANT },
  av_retro: { todo: 'Contrôle la fixation du rétroviseur, l’électrochrome et la caméra intégrée s’il y en a une.', why: AVANT },
  av_capteurs: { todo: 'Repère les éléments collés ou intégrés au pare-brise : capteur de buée, antenne, zone télépéage, vignette Crit’Air, badges. Note ce qu’il faudra repositionner.', why: 'Évite d’en perdre un à la dépose et de devoir justifier un équipement manquant.' },
  av_habitacle: { todo: 'Regarde l’état du plafonnier, des pare-soleil, des garnitures de montants A et des airbags rideaux, sans les démonter.', why: AVANT },
  av_joints: { todo: 'Regarde les joints, enjoliveurs, baguettes et la grille d’auvent : déjà abîmés, cassés ou manquants ?', why: 'Un défaut déjà présent ne doit pas être mis sur le compte de la pose.' },
  av_carrosserie_ctl: { todo: 'Fais le tour de la zone autour du pare-brise : rayures, impacts, rouille visible de la feuillure.', why: 'Une rouille cachée sous le joint doit être signalée avant de coller.' },
  av_tableau_ctl: { todo: 'Contact mis, regarde le tableau de bord : note les voyants déjà allumés.', why: 'Prouve que les voyants étaient là avant ton intervention.' },
  pe_photos: { todo: 'Pare-brise déposé, prends la baie vide ; avant de reposer, le primaire et le cordon de colle.', why: 'Preuve de l’état de la feuillure et de la qualité de la préparation, exigée par l’assureur.' },
  pe_etat_feuillure: { todo: 'Regarde la feuillure à nu : rouille, ancienne colle bien retirée, surface propre.', why: 'Une feuillure rouillée ou mal préparée est la première cause d’une colle qui lâche.' },
  pe_primaire: { todo: 'Vérifie que le primaire est appliqué partout où il faut avant de poser le cordon de colle.', why: 'Sans primaire, la colle n’accroche pas : sécurité du pare-brise en cas de choc.' },
  ap_photos: { todo: 'Reprends le même chemin qu’au début : l’avant du véhicule, puis le tableau de bord contact mis (et la fenêtre de la caméra s’il y en a une).', why: 'Preuve que la pose est propre et conforme. Elles clôturent le dossier pour l’assureur.' },
  ap_colle: { todo: 'Regarde tout le pourtour du pare-brise : la colle doit être régulière, sans débordement. Réponds Oui si tout est bon, Non sinon (photo du défaut obligatoire).', why: 'Garantit l’étanchéité et la tenue du pare-brise.' },
  ap_camera_ctl: { todo: 'Vérifie que la fenêtre du pare-brise est alignée avec l’objectif de la caméra, sans colle, film ni saleté devant.', why: 'Une obstruction fausse la détection de la caméra de sécurité.' },
  ap_ultrason: { todo: 'Fais la mesure ultrason du cordon de colle. Réponds Oui si le contrôle est bon (le pare-brise est bien placé et bien collé), Non sinon.', why: 'Contrôle l’absence de bulle ou de trou dans la colle ; sert de preuve de qualité.' },
  ap_etancheite: { todo: 'Fais le test d’étanchéité (eau sur le pourtour) et vérifie qu’il n’y a aucune fuite à l’intérieur.', why: 'Évite le retour du client pour une infiltration.' },
  ap_retest_essuie: { todo: 'Reteste les essuie-glaces comme à l’arrivée.', why: 'Montre que le fonctionnement est identique ou meilleur qu’avant.' },
  ap_retest_lave: { todo: 'Reteste le lave-glace : jets bien dirigés sur le nouveau pare-brise.', why: 'Montre que le fonctionnement est identique à l’arrivée.' },
  ap_retest_capteurs: { todo: 'Reteste les capteurs de pluie, de luminosité et d’humidité.', why: 'Un capteur mal recollé ne réagit plus : on le vérifie avant de partir.' },
  ap_retest_degivrage: { todo: 'Reteste le dégivrage / pare-brise chauffant.', why: 'Une résistance coupée à la pose doit être détectée avant de rendre le véhicule.' },
  ap_retest_hud: { todo: 'Reteste l’affichage tête haute : image nette, bien placée.', why: 'Un pare-brise mal adapté déforme ou double l’image.' },
  ap_calibrage_adas: { todo: 'Indique si un calibrage de la caméra est nécessaire et s’il a été fait, sous-traité ou reste à planifier.', why: 'Sans calibrage, les aides à la conduite peuvent mal fonctionner. « À planifier » ne t’empêche pas de terminer ton intervention.' },
  ap_immobilisation: { todo: 'Dis au client combien de temps le véhicule doit rester immobilisé avant de rouler (temps de séchage de la colle), puis appuie sur « Fait ».', why: 'Obligation de sécurité : rouler trop tôt peut décoller le pare-brise.' },
  ap_nettoyage: { todo: 'Nettoie le pare-brise, le tableau de bord et l’habitacle, retire tes protections, puis appuie sur « Fait ».', why: 'Le véhicule est rendu propre : c’est l’image de l’entreprise.' },
}

// Comment le voir sur le véhicule : à quoi ça ressemble, où regarder, comment tester. En cas de doute sur la présence d'un équipement, « Absent » est la bonne réponse.
export const COMMENT: Record<string, string> = {
  av_adas: 'La caméra est un petit boîtier noir collé en haut du pare-brise, derrière le rétroviseur (un ou deux « yeux » ronds). Au tableau de bord, cherche les voyants d’aide à la conduite (voiture entre deux lignes, radar). La plupart des véhicules récents en ont une.',
  av_pluie: 'Le capteur est une petite zone transparente (gel) collée au pare-brise derrière le rétroviseur. Test : mets le levier d’essuie-glaces sur AUTO, passe la main devant ou verse un peu d’eau : ils doivent démarrer. Pas de position AUTO sur le levier : probablement pas de capteur, réponds « Absent ».',
  av_essuie: 'Levier à droite du volant : tire-le ou tourne-le pour passer toutes les positions (intermittent, lent, rapide, AUTO si présent). Regarde si le caoutchouc des balais est fendu.',
  av_lave: 'Tire le levier vers toi : le jet sort des gicleurs sur le capot ou sur les bras d’essuie-glaces. Vérifie qu’il atteint bien le pare-brise.',
  av_chauffant: 'Pare-brise chauffant : des fils très fins (comme des cheveux) visibles à contre-jour dans le verre, ou une zone chauffante à la base du pare-brise, là où reposent les essuie-glaces. Cherche le bouton de dégivrage avant : un pare-brise avec 3 flèches ondulées (différent du dégivrage de lunette arrière). Allumé, le bas du pare-brise devient tiède. Souvent en option sur Ford (Quickclear), Volvo, Land Rover, Mercedes, BMW, Audi : jamais sûr, vérifie sur le véhicule. Ni fils ni bouton : « Absent ».',
  av_hud: 'Affichage tête haute : une petite vitre transparente qui sort du dessus du tableau de bord, ou une image (vitesse, navigation) projetée sur le pare-brise devant le conducteur. Cherche aussi un réglage « HUD » dans le menu du véhicule. Rien de tout cela : « Absent ».',
  av_retro: 'Fixation : prends le rétroviseur en main, il ne doit ni bouger ni jouer. Électrochrome : le miroir s’assombrit seul la nuit ; pas de petit levier jour/nuit sous le miroir et souvent un voyant ou un capteur. Caméra intégrée : un petit objectif ou boîtier côté route derrière le miroir, ou un câble qui en sort.',
  av_capteurs: 'Regarde le haut du pare-brise, derrière le rétroviseur. Capteur d’humidité / buée : petit carré collé. Antenne : fins traits ou fils dans le verre, près du bord. Zone télépéage : rectangle sans zone noire (fenêtre claire) ou petit boîtier. Vignette Crit’Air et badges : autocollants à décoller à la main, note leur position. Rien de tout cela : « Absent ».',
  av_habitacle: 'Regarde seulement, sans rien démonter : plafonnier qui ne pend pas, pare-soleil entiers, garnitures des montants A (de chaque côté du pare-brise) bien clipsées. Les airbags rideaux sont derrière ces garnitures : signale si une garniture est déjà abîmée ou décollée.',
  av_joints: 'Passe le doigt le long du joint et des baguettes autour du pare-brise : cassés, décollés, manquants ? La grille d’auvent est la grille en plastique sous le pare-brise (côté capot).',
  av_carrosserie_ctl: 'Regarde les montants A, le bord du toit et le bas du pare-brise : rayures, bosses, points de rouille. Prends en photo tout défaut que tu signales.',
  av_tableau_ctl: 'Mets le contact sans démarrer : tous les voyants s’allument un instant. Note ceux qui restent allumés (huile, airbag, moteur…) et prends le tableau de bord en photo.',
  pe_etat_feuillure: 'La feuillure est le bord métallique où le pare-brise était collé. Cherche de la rouille (taches orange/brun), de la peinture écaillée ou de l’ancienne colle qui reste.',
  pe_primaire: 'Le primaire est le produit noir/mat passé sur la feuillure et le verre avant la colle : il doit couvrir toute la zone de collage, sans trou.',
  ap_etancheite: 'Passe de l’eau (tuyau doux) sur tout le pourtour du pare-brise, puis regarde à l’intérieur, le long du joint et sous le tableau de bord : aucune goutte ne doit apparaître.',
  ap_calibrage_adas: 'Véhicule avec caméra derrière le rétroviseur : un calibrage est en général exigé après un changement de pare-brise. Si tu ne le fais pas toi-même, choisis « sous-traité » ou « à planifier ».',
}
const FICHE: Record<string, [string, string]> = {
  av_adas: ['camera_adas', 'une caméra'], av_pluie: ['capteur_pluie', 'un capteur de pluie / luminosité'], ap_retest_capteurs: ['capteur_pluie', 'un capteur de pluie / luminosité'],
  av_chauffant: ['chauffant', 'un pare-brise chauffant'], ap_retest_degivrage: ['chauffant', 'un pare-brise chauffant'], av_hud: ['hud', 'un affichage tête haute'], ap_retest_hud: ['hud', 'un affichage tête haute'],
}

export function Help({ stepKey, step, equip }: { stepKey: string; step?: { help?: string; why?: string }; equip?: Record<string, string> | null }) {
  const c = CONSIGNES[stepKey], how = COMMENT[stepKey]
  const todo = step?.help ?? c?.todo, why = step?.why ?? c?.why
  const f = FICHE[stepKey], v = f ? equip?.[f[0]] : undefined
  // Ce que le bureau a noté sur la fiche du dossier (plaque, options du véhicule) : une aide, pas une certitude
  const fiche = !f ? null : v === 'oui' ? `La fiche du dossier indique que le véhicule a ${f[1]}.` : v === 'non' ? `La fiche du dossier indique que le véhicule n’a pas ${f[1]}.` : null
  if (!todo && !why) return null
  return (
    <div className="step-help">
      {todo && <p><b>À faire :</b> {todo}</p>}
      {fiche && <p className="fiche"><b>Fiche du dossier :</b> {fiche.replace(/^La fiche du dossier indique que /, '')}</p>}
      {how && <p><b>Comment le voir :</b> {how}</p>}
      {why && <p className="why"><b>Pourquoi :</b> {why}</p>}
    </div>)
}
