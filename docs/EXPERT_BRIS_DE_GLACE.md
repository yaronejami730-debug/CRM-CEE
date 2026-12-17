# Comment pense un expert bris de glace — base de connaissance (11/12/2026)

But : savoir ce qu'un expert d'assurance accepte, rabote ou refuse sur un remplacement de vitrage, pour que notre moteur de chiffrage maison (src/marge/chiffrage.ts, pdfDevisEbauche.ts, pdfCoutRevient.ts, moteur-marge.ts) sorte des montants défendables.

Ce document sert aussi de source au GPT « expert » (voir docs/PROMPT_EXPERT_CHIFFRAGE.md).

**Règle de lecture.** Chaque chiffre a une source (URL). Sinon il porte la mention **[À CONFIRMER PAR LE PROPRIÉTAIRE]** ou **[À CONFIRMER PAR LE COMPTABLE / UN JURISTE]**. Aucun tarif n'est inventé. Un « [extrait] » signale une page qui a refusé l'accès : le chiffre vient seulement de l'extrait du moteur de recherche et doit être revérifié. Un « [non vérifié] » signale une page que la vérification n'a pas pu ouvrir.

> ### Décisions du départage (11/12/2026)
>
> Un premier agent a rédigé ce document, un second l'a vérifié source par source. Le départage a tranché les points contestés ; trois ont été revérifiés directement sur la page source (Tesla Model 3, L'Argus/Carglass, jechange).
>
> **Retiré ou corrigé (le vérificateur avait raison)**
> 1. **Temps Tesla « garnitures comptées à part » (§5.1) : RETIRÉ.** La page Tesla Model 3 dit que le code principal (1,32 h) « représente tout le travail à accomplir pour cette procédure, y compris les procédures connexes » et « N'appliquez pas plusieurs codes de correction à la fois ». Les codes à 0,12-0,42 h sont des procédures liées, déjà incluses. Conséquence : la règle §9.1 n° 1 « ajouter des lignes de temps caméra, rétroviseur, garnitures, grille d'auvent » devient « temps ajouté **seulement si le barème l'exclut explicitement** », sinon c'est un double compte, premier poste raboté.
> 2. **Model S : « vérification de la caméra comprise » précisé** en « vérification de l'angle de la caméra » (pas un calibrage).
> 3. **« Pour le vitrage, l'expert travaille surtout à distance » (§2) : marqué non sourcé.** La fiche FNA parle de l'expertise à distance en général, pas du vitrage.
> 4. **Durées de calibrage dynamique / statique (§5.2) : fusionnées.** L'Argus/Carglass donne « entre 30 et 55 minutes selon le type de véhicule » pour les calibrages, sans distinguer la méthode. La séparation « statique 1 à 2 h » ne vient que d'un blog peu fiable : gardée en fiabilité faible.
> 5. **« +24 % par sinistre » (§5.4) : reformulé.** +24 % = coût unitaire de remplacement des pare-brise **et des optiques de phare**, électriques et hybrides rechargeables ensemble ; +28 % = charge totale du bris de glace pour les assureurs (étude France Assureurs du 6/11/2025).
> 6. **Kohen Avocats (§3, lignes 2 et 8) : retiré comme source** des métadonnées et du certificat de calibrage (la page parle d'un pare-brise qui se décolle). Restent FNA, jechange (métadonnées) et EGEA (certificat).
> 7. **Titre §5.4 « au-delà, un chiffrage devient suspect » : retiré** (interprétation, pas une source).
> 8. **Cour de cassation 2017 (§1.4) : nuancé.** Le taux moyen local est une *faculté* de l'expert ; « répondre à nos arguments » est l'avis de l'auteur de l'article, pas la Cour. Le n° 16-13505 n'apparaît pas dans l'article de L'Argus [à revérifier sur Légifrance].
> 9. **Proposition de loi n° 1723 (§7) : précisée.** Le contrat **peut prévoir** le refus d'indemniser (ce n'est pas automatique) ; amende 15 000 € pour une société, 3 000 € pour une personne.
> 10. **Cession de créance (§1.2)** : la date de la loi (n° 2020-1508 du 3/12/2020) a reçu sa propre source.
>
> **Gardé (confirmé par le vérificateur, page lue)** : libre choix (L211-5-1), L121-1 et réponse du Sénat, exemple Tesla (2 300 → 1 200 €, T2 87 € HT), « jusqu'à 30 % », fiche FNA (dossier complet, 3 h, 3/4 avant-arrière), PL 1723, temps Tesla (Model Y 1,66-1,86 h, lunette 1,92 h ; Model S 1,86 h ; Model 3 lunette 1,32 h), AD 2 h 30, prix du blog calibrage (fiabilité faible), Moneyvox (715 €, exclusions), Matmut (5 jours ouvrés), plafond au tarif constructeur, Clio III 585 € / 1 300 €, seuil cadeau 73 € TTC (art. 206 IV-2-3° annexe II CGI).
>
> **Non vérifié, gardé avec la mention [non vérifié]** : Que Choisir (n25248, n94616), MeilleurTaux, Auto-Infos, nonpaints, lelynx, bymycar, Hella, VBSA, EGEA/FIEV, Allianz, j2rauto Digital Car, journalauto « la guerre aura lieu », question AN 13001, appvizer, PDF AN 3490.
>
> **Prompt GPT (docs/PROMPT_EXPERT_CHIFFRAGE.md)** : corrigé sur les 6 points du vérificateur (phrases adoucies, plus de seuil Sidexa 10 % dans le prompt, le CRM calcule le haut autorisé et les totaux, nature « forfait » ajoutée, calibrage chiffrable en entrée, VIN et kilométrage retirés, vrai JSON Schema strict sorti du texte).

---

## 1. Le cadre légal en 5 phrases

1. **Le client choisit librement son réparateur**, agréé ou non (art. L211-5-1 du code des assurances, loi Hamon de 2014). https://questions.assemblee-nationale.fr/q16/16-5044QE.htm
2. **Cession de créance** : l'assureur ne peut pas interdire au client de nous céder son indemnité (art. L211-5-2, loi n° 2020-1508 du 3/12/2020). Le client n'avance donc rien. https://www.assemblee-nationale.fr/dyn/17/questions/QANR5L17QE12547 ; date de la loi : https://www.doctrine.fr/l/texts/codes/LEGITEXT000006073984/articles/LEGIARTI000042610414
3. **L'assureur ne paie que le nécessaire** (principe indemnitaire, art. L121-1). Nous fixons librement nos prix, mais l'assureur peut faire expertiser. (même URL ; et réponse du Sénat du 16/04/2026 : https://www.senat.fr/questions/base/2025/qSEQ251106822.html)
4. **C'est l'expert qui tranche le taux horaire.** Il n'est pas tenu d'accepter nos devis et factures (Cour de cassation, 2e chambre civile, 2/02/2017 ; n° 16-13505 absent de l'article cité, [à revérifier sur Légifrance]). Il **peut** retenir un taux moyen local (c'est une faculté, citée pour un garage non agréé). Qu'il doive « répondre à nos arguments » est l'avis de l'auteur de l'article, pas une règle posée par la Cour. https://www.largus.fr/pros/actualite-automobile/reparateur-vs-experts-en-automobile-8467387.html ; https://questions.assemblee-nationale.fr/dyn/16/questions/QANR5L16QE3490.pdf
5. **L'écart entre notre facture et le chiffrage de l'expert peut rester à la charge du client.** En pratique, avec la cession de créance, c'est nous qui le perdons. https://www.quechoisir.org/actualite-reparation-automobile-les-tarifs-fixes-par-l-expert-s-imposent-n25248/ [non vérifié : accès refusé]

## 2. Qui est l'expert et comment il travaille

- **Sa mission** (art. L326-4 du code de la route) : vérifier que le dommage est réel et qu'il vient bien du sinistre, puis chiffrer la remise en état « selon les règles de l'art ». Il choisit lui-même sa méthode. https://fna.fr/wp-content/uploads/2021/02/5.-Fiche-3_EAD-et-Annexes-fiche-3.pdf
- **Il peut travailler à distance** (expertise à distance, EAD, sur photos). Que ce soit le cas le plus fréquent pour le vitrage est **non sourcé** (la fiche FNA parle de l'EAD en général) **[À CONFIRMER PAR LE PROPRIÉTAIRE]**. L'EAD reste contradictoire : nous pouvons répondre. Selon l'accord BCA, l'expert répond en 3 heures au plus **après réception du dossier complet**. En cas de désaccord, il peut venir voir sur place. La FNA conseille alors de ne pas commencer les travaux. (même URL FNA)
- **Souvent, la contestation arrive APRÈS la pose** : l'expert, ou un « chiffreur », rabote la facture sur pièces. Dans un exemple publié, une facture Tesla de plus de 2 300 € a été ramenée à environ 1 200 €, avec un taux T2 de 87 € HT/h jugé trop élevé. https://journalauto.com/services/guerre-du-pare-brise-glass-express-contre-attaque/
- Selon des réparateurs, les factures sont réduites **« jusqu'à 30 % »**. https://j2rauto.com/reseaux/vitrage-reparateurs-et-assureurs-a-couteaux-tires
- **Ses outils** : Sidexa (groupe Solera), GT Motive, Audatex, ETAI, Lacour. Ils donnent le prix des pièces et les **temps de main-d'œuvre constructeur**. https://www.lafabriquedunet.fr/logiciel/sidexa
- **RéseauGlass intègre le chiffrage Sidexa** [extrait, non vérifié]. https://appvizer.fr/industrie/automobile/reseauglass
- Ses règles de prix et ses barèmes ne sont pas publics. **[À CONFIRMER PAR LE PROPRIÉTAIRE : ce que Réseau Glace accepte réellement]**

## 3. Ce que l'expert vérifie, dans l'ordre

| # | Il vérifie | Pièce qui le prouve | Source |
|---|---|---|---|
| 1 | Le véhicule est bien celui-là | Carte grise (avec numéro de formule), photo du VIN frappé à froid (ou de la plaque constructeur), kilométrage | FNA |
| 2 | Le dommage est réel et daté | Photos de l'impact AVANT intervention, véhicule reconnaissable, fichiers d'ORIGINE avec leurs métadonnées ; déclaration de sinistre | FNA ; métadonnées : https://www.jechange.fr/assurance/habitation/news/photos-degats-retouchees-ia-assureurs-detectent-metadonnees |
| 3 | Il fallait REMPLACER et non réparer | Photo avec une mesure de l'impact : taille, position dans le champ de vision, distance au bord, fissure | https://www.assemblee-nationale.fr/dyn/17/textes/l17b1723_proposition-loi.pdf |
| 4 | Les délais et l'accord ont été respectés | Déclaration faite sous 5 jours ouvrés ; accord préalable si le contrat l'exige (non mentionné par Matmut ni Moneyvox : **non sourcé**) | https://www.matmut.fr/assurance/auto/garantie/bris-glaces ; https://www.moneyvox.fr/assurance/actualites/109666/assurance-auto-les-exclusions-meconnues-de-la-garantie-bris-de-glace-qui-limitent-indemnisation |
| 5 | La référence du vitrage est la bonne | Eurocode, options (caméra, capteur pluie, chauffant, tête haute, acoustique), photo du marquage du verre | https://www.bymycar.fr/webzine/comment-reconnaitre-un-pare-brise-dorigine/ [non vérifié] |
| 6 | Le temps × taux est raisonnable | Temps du barème constructeur × taux local | Cass. 2017 (§1) |
| 7 | Les pièces ne dépassent pas le tarif constructeur | Prix public du constructeur, facture d'achat | https://www.moneyvox.fr/assurance/actualites/100791/assurance-auto-au-garage-comment-reconnaitre-un-cadeau-une-grosse-arnaque |
| 8 | Le calibrage a vraiment été fait | Caméra présente, **rapport ou certificat de calibrage**, ligne séparée sur la facture | https://www.fiev.fr/media/2023/11/ADAS-Bonnes_pratiques_EGEA-VF.pdf [non vérifié] |
| 9 | Le remplacement a bien eu lieu | Photos après pose, marquage visible ; cession signée ; franchise déduite | Logique antifraude ALFA (https://j2rauto.com/reseaux/vitrage-reparateurs-et-assureurs-a-couteaux-tires) ; photos après pose exigées : **non sourcé explicitement** |

Pour les photos, l'accord FNA demande aussi des vues **3/4 avant et 3/4 arrière**. L'expert peut demander d'autres photos.

**Ce qui ne compte pas, ou compte contre nous :**
- les cadeaux (voir §7) ;
- la « valeur » que nous annonçons, car la facture ne lie pas l'expert ;
- un prix d'achat × coefficient : l'expert raisonne en prix catalogue et en temps × taux (déduction, **non sourcé**).

## 4. Motifs de contestation les plus fréquents

1. **Taux horaire trop élevé.** C'est le motif n° 1 (Cass. 2017 ; exemple Tesla). Les repères publics vont d'environ 50 €/h chez certains agréés à plus de 100 €/h en concession, et un T2 à 87 € HT a été jugé élevé. https://journalauto.com/services/guerre-du-pare-brise-glass-express-contre-attaque/
2. **Remplacement au lieu d'une réparation d'impact.** Les réparations font 15 à 30 % des prestations chez un agréé, contre 0,5 % chez un non-agréé. https://www.assemblee-nationale.fr/dyn/17/textes/l17b1723_proposition-loi.pdf
   - Le seuil « moins de 15 mm hors champ de vision » vient d'un comparateur, pas d'un texte officiel. https://www.lelynx.fr/assurance-auto/garantie/bris-de-glace/franchise-bris-de-glace/ [non vérifié]
3. **Pièce plus chère que le tarif constructeur.** https://www.moneyvox.fr/assurance/actualites/100791/assurance-auto-au-garage-comment-reconnaitre-un-cadeau-une-grosse-arnaque ; https://www.quechoisir.org/enquete-automobile-un-carrossier-brise-la-glace-n43172/ [extrait]
4. **Temps de main-d'œuvre gonflé.** France Assureurs le dénonce comme moyen de financer les cadeaux. https://journalauto.com/services/la-guerre-du-pare-brise-aura-bien-lieu/ [non vérifié]
5. **Cadeau ou franchise remboursée** (voir §7).
6. **Vitrage exclu de certains contrats** : toit panoramique chez Macif, rétroviseurs chez Axa, contrat « pare-brise seul » chez Matmut… https://www.moneyvox.fr/assurance/actualites/109666/assurance-auto-les-exclusions-meconnues-de-la-garantie-bris-de-glace-qui-limitent-indemnisation
7. **Travaux sans accord préalable, ou déclaration tardive.** https://www.groupama.fr/assurance-auto/conseils/que-faire-en-cas-de-bris-de-glace/ [non vérifié]
8. **Calibrage facturé mais non prouvé.** Un tiers des pare-brise avec caméra sortiraient non calibrés, et certains calibrages seraient facturés sans être faits. https://j2rauto.com/reseaux/digital-car-le-specialiste-du-calibrage-a-domicile [non vérifié]

## 5. Comment compter un remplacement

### 5.1 Main-d'œuvre dépose / repose : EN TEMPS (heures × taux horaire)

- **Temps constructeur.** Seuls les temps Tesla sont publics. Ils sont donnés en heures « FRT » (unité à confirmer) :
  - Model Y, pare-brise : 1,66 à 1,86 h (1,74 h pour la version HW4) ; lunette arrière : 1,92 h. https://service.tesla.com/docs/ModelY/ServiceManual/en-us/GUID-3A03CF8B-A088-4543-89B2-B5A30607DD3A.html
  - Model S, pare-brise : 1,86 h, avec seulement une **vérification de l'angle** de la caméra (code 17221000), pas un calibrage. https://service.tesla.com/docs/ModelS/ServiceManual/Palladium/en-us/GUID-AED16E0F-33B4-4FA4-A90E-16F8BB2D494D.html
  - Model 3, lunette arrière : 1,32 h.
  - **Règle Tesla (pages Model 3, S et Y)** : le temps du code principal « représente tout le travail à accomplir pour cette procédure, y compris les procédures connexes », et « N'appliquez pas plusieurs codes de correction à la fois ». Les petites procédures listées à côté (garnitures, 0,12 à 0,42 h) ont leur propre code mais **ne s'additionnent pas** au code principal, sauf instruction explicite : les ajouter serait un double compte. https://service.tesla.com/docs/Model3/ServiceManual/fr-ca/GUID-6B0FCC46-1114-4B80-97A1-6AD072C322F3.html
- **Pratique annoncée en France** : environ 2 h 30 pour un pare-brise (https://www.ad.fr/guides/guide-conseil/vitrage-pare-brise/combien-de-temps-pour-changer-un-pare-brise) ; 2 à 3 h, jusqu'à 3 h avec une caméra à déposer [extrait] (https://www.bymycar.fr/webzine/combien-de-temps-faut-il-compter-pour-changer-un-pare-brise/).
- **Ce qu'on en retient** :
  - le **bas** est le temps du barème constructeur du véhicule précis, lu dans Sidexa, GT Motive ou la documentation constructeur ;
  - le **haut** est la pratique de 2 à 3 h, seulement si les photos montrent ce qui l'a rendue nécessaire et que le barème ne le couvre pas déjà : rouille, pièces cassées, opération que le barème exclut explicitement. Caméra et garnitures sont normalement comprises dans le temps barème (règle Tesla ci-dessus).
- **Taux horaire Île-de-France** : aucune source publique en euros. **[À CONFIRMER PAR LE PROPRIÉTAIRE]**
  - Repère : la main-d'œuvre carrosserie a augmenté de 3,6 % sur 12 mois (indice SRA 150,3) [extrait, non vérifié]. https://www.auto-infos.fr/article/reparation-carrosserie-les-couts-continuent-de-grimper-malgre-un-repit-sur-les-pieces.294206
- **Taux T1 / T2 / T3** : chaque garage fixe les siens librement. T1 sert aux opérations courantes, T3 aux opérations complexes. https://www.goodmecano.com/blog/articles/comment-est-facture-le-temps-de-main-d-oeuvre

### 5.2 Calibrage ADAS : EN TEMPS, avec un rapport

- Il est obligatoire si une caméra est fixée au pare-brise, selon le protocole du constructeur. https://www.allianz.fr/assurance-particulier/vehicules/assurance-auto/conseils-pratiques/changement-pare-brise.html [non vérifié] ; https://www.fiducial.fr/Automobile-Motocycle-et-Machinisme-Agricole/Logiciel-et-DMS-pour-garage-mecanique/Glossaire/Definition-qu-est-ce-que-la-calibration-ADAS
- **Durée** : « entre 30 et 55 minutes selon le type de véhicule », toutes méthodes confondues (Carglass via L'Argus, 2017). https://www.largus.fr/pros/actualite-automobile/carglass-a-recalibre-10-000-cameras-en-2016-8489398.html
  - Seul un blog distingue statique 1 à 2 h et dynamique 30 à 55 min : **fiabilité faible**. https://blog.piecesetpneus.com/?p=171706
  - En pratique le calibrage se facture à un prix à peu près fixe ; le temps sert de justification. Prix ou temps accepté : **[À CONFIRMER PAR LE PROPRIÉTAIRE]**
- **Prix publics** :
  - caméra seule : 99 à 130 € HT ;
  - radar : 159 à 220 € HT ;
  - caméra + radar : 239 à 300 € HT.
  - Source : https://blog.piecesetpneus.com/?p=171706. **Fiabilité faible** : blog d'un vendeur, peut-être rédigé automatiquement.
- **Bonnes pratiques EGEA** : diagnostic avant l'intervention ; calibrer seulement après le temps de remise en circulation de la colle ; certificat imprimé, une copie au client et une aux archives. https://www.fiev.fr/media/2023/11/ADAS-Bonnes_pratiques_EGEA-VF.pdf [non vérifié]
- **Notre coût** : 105 € (selon le propriétaire). **Prix accepté par Réseau Glace et les experts : [À CONFIRMER PAR LE PROPRIÉTAIRE]**

### 5.3 Tout le reste : À L'UNITÉ, facture d'achat à l'appui

- **Vitrage**
  - Prix d'achat fournisseur HT (VSF, Distri Pare-Brise) × coefficient. Aucune source publique ne donne les remises fournisseurs ni un coefficient de revente : le coefficient de 2,6 à 2,9 est **[À CONFIRMER PAR LE PROPRIÉTAIRE]**.
  - **Garde-fou** : le prix de vente ne doit jamais dépasser le **prix public HT du constructeur** pour la même référence. Les experts et les assureurs se réfèrent à ce prix (§4.3).
- **Colle / kit de collage**
  - Une cartouche Sikaflex-256 de 300 ml coûte environ 15,37 € HT [extrait, non vérifié] (https://www.nonpaints.com/fr/colle-pour-pare-brise-sikaflex-256-en-cartouche-de-300ml). Notre coût de 15 € est donc cohérent.
  - Le prix de vente de 40 € HT et la quantité de colle par pose sont **[À CONFIRMER PAR LE PROPRIÉTAIRE]**.
- **Capteur pluie/lumière**
  - Pastille adhésive : environ 11,86 € ; capteur neuf : 150 à 350 € [extraits].
  - Hella déconseille de réutiliser le capteur avec une colle neuve. Selon VBSA, VW et Mercedes imposent un capteur neuf [non vérifié]. https://www.hella.com/tibi/ti/fr/electronics/ti_fr_electronics_regen_lichtsensor_austausch_reparatur.pdf ; https://vbsa.fr/en/rain-light-sensor-repair/667-rain-and-light-sensor-repair-kit-pcp.html
- **Joints, clips, enjoliveurs** : aucun prix public fiable. À facturer au prix d'achat × un coefficient « accessoires » **distinct** de celui du vitrage **[À CONFIRMER PAR LE PROPRIÉTAIRE]**, facture fournisseur jointe.

### 5.4 Repères de marché (ordres de grandeur, pas des plafonds)

- **Coût moyen d'un sinistre bris de glace**
  - 715 € en 2024 (France Assureurs, via https://www.moneyvox.fr/assurance/actualites/109666/assurance-auto-les-exclusions-meconnues-de-la-garantie-bris-de-glace-qui-limitent-indemnisation).
  - 744 € en 2025 (via MeilleurTaux [non vérifié], publication d'origine non vérifiée : https://www.meilleurtaux.com/comparateur-assurance/assurance-auto/actualites/2026-septembre/assurance-auto-2025-primes-en-hausse-et-couts-en-hausse.html).
- **Coût moyen d'un remplacement selon le circuit** : réseau spécialiste 710 €, garage indépendant 787 €, concession 914 € [extrait, non vérifié : accès refusé]. https://www.quechoisir.org/enquete-bris-de-glace-les-automobilistes-sont-perdants-n94616
- **Écarts relevés par les députés**
  - Clio III : 585 € chez France Pare-Brise contre plus de 1 300 € chez des non-agréés. https://www.assemblee-nationale.fr/dyn/16/questions/QANR5L16QE13384.pdf
  - C4 : de 1 000 à 1 650 € [non vérifié]. https://www.assemblee-nationale.fr/dyn/16/questions/QANR5L16QE13001.pdf
- **Véhicules électriques et hybrides rechargeables** (pris ensemble, étude France Assureurs du 6/11/2025) : pare-brise et optiques de phare **+24 %** à remplacer ; charge totale du bris de glace pour les assureurs **+28 %**. https://www.jechange.fr/assurance/auto/news/pare-brise-voiture-electrique-24-pourcent-plus-cher

## 6. La TVA, simplement

- Nous **achetons HT**. Sur nos achats, nous payons de la TVA (TVA déductible) que l'État nous rend, ou que nous retirons de ce que nous lui devons.
- Nous **vendons HT + 20 % de TVA** (TVA collectée).
- Nous reversons à l'État **la TVA collectée moins la TVA déductible**. La TVA n'est donc ni une recette ni une marge : la marge se calcule **toujours en HT**.
- **Un fournisseur qui ne facture pas de TVA** (micro-entrepreneur, par exemple) ne nous donne rien à déduire. Son coût réel est son prix total. Le moteur gère déjà ce cas pour le poseur (`technicienAvecTVA`), **pas encore pour le calibreur ni les autres sous-traitants**. Statut TVA de Speed Adas et des autres calibreurs : **[À CONFIRMER PAR LE PROPRIÉTAIRE]**.
- **Client professionnel qui récupère la TVA** : l'assureur indemniserait alors en HT. Ce point n'est **pas sourcé de façon fiable** **[À CONFIRMER PAR LE COMPTABLE]**.
- **Franchise non encaissée** : la TVA est-elle due sur une somme que nous n'encaissons pas ? **[À CONFIRMER PAR LE COMPTABLE]**. Le seuil de 73 € TTC par bénéficiaire et par an (art. 206 IV-2-3° de l'annexe II du CGI, depuis 2021 : https://www.legifiscal.fr/actualites-fiscales/2798-recuperation-tva-cadeaux-faible-seuil-revalorise-73-2021.html) est confirmé ; reste à savoir s'il s'applique à un cadeau fait sur une réparation payée par l'assureur **[À CONFIRMER PAR LE COMPTABLE]**.

## 7. Alerte : cadeaux et franchise remboursée

- La **proposition de loi n° 1723** (enregistrée le 11/07/2025) prévoit trois mesures :
  - le contrat **pourrait prévoir** que l'assureur refuse d'indemniser (option du contrat, pas un refus automatique) si le réparateur offre des « produits, biens, services, remboursement de franchise, chèques ou cartes cadeaux » ;
  - le cadeau devrait être **mentionné sur le devis et la facture** ;
  - une amende pourrait aller jusqu'à **15 000 €** pour une société (3 000 € pour une personne).
  - « ne s'applique pas à une réduction éventuelle du prix directement liée à la réparation ». https://www.assemblee-nationale.fr/dyn/17/textes/l17b1723_proposition-loi.pdf
- Le texte **n'était pas adopté au 11/12/2026**, selon nos recherches. Le Gouvernement s'est cependant dit ouvert à une loi de ce type (https://www.senat.fr/questions/base/2025/qSEQ251106822.html), et il surveille les « produits offerts sans lien avec la réparation » (https://questions.assemblee-nationale.fr/dyn/17/questions/QANR5L17QE12547.pdf).
- **Conséquence** : le cadeau suggéré par le moteur et la franchise remboursée sont un risque juridique croissant. Une piste : les présenter comme une remise sur le prix. **[À VALIDER PAR UN JURISTE]**

## 8. Bas / haut : la logique à appliquer

- **BAS** = ce que l'expert retient sans discuter :
  - pièce au plus au tarif constructeur ;
  - temps du barème constructeur × taux moyen local ;
  - calibrage justifié par un rapport ;
  - petites pièces sur facture.
- **HAUT** = défendable seulement si **le dossier prouve chaque écart** : VIN et carte grise ; photos d'origine de l'impact ; preuve qu'une réparation était impossible ; Eurocode et options ; rapport de calibrage ; photos après pose ; facture d'achat.
- **Chaque pièce manquante fait glisser le prix vers le bas.** C'est une déduction tirée de l'arrêt de 2017 (l'expert n'est pas lié par la facture) et de la fiche FNA (réponse rapide sur dossier complet) ; elle n'est écrite telle quelle dans aucune source. Le moteur le formulera par cette règle : « plus le dossier est documenté, plus il se défend ».
- On **raisonne au plus bas** (ce qui est sûr) et on **affiche le plus haut** que le dossier permet de défendre.

---

## 9. Règles proposées pour notre moteur

Ce sont des changements de code à faire plus tard. **Rien n'a été modifié.** Les codes entre crochets renvoient aux écarts du rapport de détection du 11/12/2026.

### 9.1 Priorité haute

1. **Sortir la main-d'œuvre du coefficient** [A1, A4, D4]
   - Ajouter une ligne « Dépose / repose : X h × taux HT ».
   - Le temps vient d'abord du **barème constructeur du véhicule**, saisi à la main ou lu dans Sidexa. Ne retenir de Sidexa que le *temps*, jamais le prix. À défaut, prendre un temps par défaut par type de vitrage, réglé par le propriétaire.
   - Bas = temps barème ; haut = temps pratique justifié.
   - Lignes de temps caméra, capteur, rétroviseur, garnitures, grille d'auvent [C2] : **seulement si le barème du véhicule les exclut explicitement**. Sinon elles sont déjà dans le temps barème (règle Tesla, §5.1) et feraient un double compte.
   - Tant que le taux horaire n'est pas renseigné, **ne pas produire le PDF devis** et afficher « Réglage manquant : taux horaire », plutôt que de basculer en mode forfait.
2. **Calibrage en temps, lié au rapport** [A3, D3]
   - Ligne « Calibrage caméra (statique / dynamique) » : prix fixe réglable **ou** X h × taux, selon la réponse du propriétaire ; diagnostic avant et après.
   - Ne mettre la ligne au haut que si un `rapport_calibrage` est présent au dossier. Sinon : alerte et montant au bas.
   - La présence d'une caméra doit venir du véhicule ou du vitrage, et non du seul fait que Réseau Glace a facturé un calibrage (MargeDossier.tsx:75).
   - Supprimer le forfait fixe de 250 € HT (bas = haut).
3. **Plafond au tarif constructeur** [B1]
   - Ajouter un champ « prix public constructeur HT » par Eurocode.
   - Le prix de vente devient le plus petit des deux : achat × coefficient, ou prix public. Signaler le plafonnement.
4. **Ne plus montrer achat × coefficient en dehors du document interne** [B2]
   - Le devis destiné à l'extérieur ne contient que les libellés, les quantités, les temps, le taux et le prix unitaire.
   - Le PDF coût de revient garde le détail, avec la mention « interne ».
5. **Le haut dépend de la documentation** [D1]
   - Calculer un **score dossier** à partir de `piecesDossier` (pdfCoutRevient.ts:72-88).
   - Haut proposé = bas + (haut − bas) × part des pièces probantes présentes (règle interne, à valider par le propriétaire ; pas de source extérieure).
   - C'est le CRM qui calcule ce haut et les totaux, puis les passe au GPT (`haut_autorise_ht`) : le GPT ne fait pas les calculs.
   - Afficher la liste des pièces qui manquent pour atteindre le haut.
6. **Corriger les libellés faux** [A2, B3]
   - Le sous-titre « La main-d'œuvre et le calibrage se comptent en temps » est faux tant que le mode forfait existe.
   - Renommer « Plancher expert HT, accepté sans discussion » en « Bas estimé ». Rien ne prouve qu'un expert accepte achat × 2,6.
7. **Cadeau et franchise** [F1]
   - Ajouter un avertissement dans le CRM : risque lié à la proposition de loi n° 1723.
   - Prévoir l'option « remise sur le prix » à la place d'un bien ou d'un virement, après avis d'un juriste.

### 9.2 Priorité moyenne

8. Ajouter un **coefficient accessoires distinct**. Aujourd'hui, les clips et joints paient le coefficient « fourni et posé », qui inclut une main-d'œuvre qu'ils n'ont pas [B4].
9. Garder les **accessoires de la facture** même quand le prix du vitrage est saisi à la main (MargeDossier.tsx:197) [B5].
10. Si le prix du vitrage est estimé **par marque** ou par modèle, marquer le PDF « ESTIMATION — à remplacer par la facture » ou le bloquer [B6].
11. Ajouter une **ligne capteur pluie/lumière** (pastille ou capteur neuf) quand le vitrage en porte un [C1].
12. **Compléter la liste des pièces du dossier** [D2] :
    - VIN frappé à froid ou plaque constructeur ;
    - kilométrage ;
    - vues 3/4 avant et 3/4 arrière ;
    - déclaration de sinistre ou accord préalable ;
    - photo mesurée de l'impact (preuve qu'une réparation était impossible) ;
    - photo du marquage du vitrage posé ;
    - originaux avec leurs métadonnées.
    - Aujourd'hui, « photos avant » vaut vrai dès qu'il existe UNE photo du client.
13. **TVA** [E1, E2]
    - Ajouter un indicateur « avec TVA » pour le calibreur et chaque sous-traitant.
    - Ajouter une question « client qui récupère la TVA ? » et la déduction de la franchise sur le devis.
14. Ventiler la **recette Réseau Glace par ligne** (vitrage, main-d'œuvre, calibrage, colle). C'est la seule façon de régler un jour le taux et le coefficient sur ce qui est réellement accepté [G1].

### 9.3 Priorité basse

15. Utiliser le coût réel de la colle lu sur la facture, au lieu de 15 € par défaut [B7].
16. Ajouter les lignes déplacement / domicile et élimination du vitrage usagé, si le propriétaire confirme qu'elles sont acceptées [C3].
17. Prévoir une alternative « réparation d'impact » chiffrée, et une case « réparation impossible car… » [C4].
18. Mettre en accord le commentaire et le code du cadeau (6 % ou 10 %, plancher 150 €), et réunir les 3 modules cadeau, qui ont des minimums différents (50 / 15 / 150) [F2, F3].
19. Remplacer le taux de TVA de 20 % écrit en dur par `REGLAGES_DEFAUT.tauxTVA` [E4] ; renvoyer `null` au lieu de 0 quand le cadeau ne s'applique pas [G2].

### 9.4 Questions au propriétaire

Regroupées à la fin du document (§11).

## 10. Ce qui reste introuvable publiquement

- Taux horaires de référence des experts en Île-de-France.
- Temps barèmes par modèle (accessibles seulement par abonnement Sidexa, GT Motive ou Audatex).
- Prix de calibrage accepté par les experts.
- Liste des photos exigées par RéseauGlass.
- Définition publique de l'« Eurocode ».
- Règle HT ou TTC selon le statut TVA du client.
- Avancement parlementaire de la proposition de loi n° 1723.

## 11. Questions pour le propriétaire (liste finale)

Valeurs que lui seul peut donner. Tant qu'elles manquent, le moteur et le GPT laissent `null` et le disent.

1. **Taux horaire HT** à afficher : T1 seul, ou T1 / T2 / T3 ? Quel taux Réseau Glace et les experts ont-ils déjà accepté sans rabot ? (repère public seulement : un T2 à 87 € HT jugé élevé sur une Tesla)
2. **Temps de dépose / repose par défaut** quand le barème du véhicule n'est pas connu : pare-brise, lunette, latérale, custode, toit ? Et le temps « haut » justifiable ?
3. **Temps ajoutés** (caméra, capteur, rétroviseur, garnitures, grille d'auvent) : avez-vous un exemple de barème qui les **exclut** ? Sinon on ne les ajoute pas (double compte).
4. **Calibrage** : le facturez-vous en prix fixe ou en temps ? Quel prix ou quel temps Réseau Glace accepte-t-il (le code a 250 € HT, coût 105 €) ? Le rapport est-il toujours fourni par le calibreur ?
5. **Sidexa** : vous ne voulez pas vous baser dessus. Faut-il garder l'alerte « haut > Sidexa + 10 % » du code, simplement comme information, ou la supprimer ?
6. **Score dossier** : acceptez-vous la règle « haut = bas + écart × part des pièces probantes présentes » ? Quelles pièces comptent, et lesquelles pèsent plus ?
7. **Coefficient vitrage** : gardez-vous 2,6 à 2,9 ? Avez-vous accès au prix public constructeur par Eurocode (VSF, Distri) ?
8. **Coefficient accessoires** : joints, clips, enjoliveurs, capteur ?
9. **Colle** : 40 € HT vendue, est-ce toujours accepté ? Combien de cartouches par pose ?
10. **Statut TVA** de Speed Adas, RIDE GLASS et des autres sous-traitants ?
11. **Cadeau** : 6 % ou 10 % (le code a 10 %, plancher 150 €) ? Accepteriez-vous de le transformer en remise sur le prix (piste à valider par un juriste) ?
12. **Déplacement / domicile** et **élimination du vitrage** : les facturez-vous, et sont-ils acceptés ?
13. **Photos exigées** par Réseau Glace / RéseauGlass : avez-vous leur liste ? Les experts vitrage travaillent-ils surtout à distance dans vos dossiers ?
14. **Accord préalable** : quels assureurs de vos clients l'exigent réellement ?

Questions pour le comptable ou un juriste : TVA sur la franchise non encaissée ; indemnisation HT d'un client qui récupère la TVA ; seuil cadeau de 73 € TTC appliqué à une réparation payée par l'assureur ; cadeau présenté en remise sur le prix.
