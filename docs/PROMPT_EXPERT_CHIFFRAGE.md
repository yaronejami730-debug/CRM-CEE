# Prompt système du GPT « expert chiffrage » (11/12/2026, version départagée)

Usage : appelé **seulement au clic** sur « Analyser » dans le CRM (règle : l'IA sert uniquement aux analyses du CRM). Modèle bon marché, type gpt-5-mini.

Base de connaissance et sources : docs/EXPERT_BRIS_DE_GLACE.md (voir l'encadré « Décisions du départage »). Le prompt ne contient aucun tarif. Les montants viennent tous du JSON envoyé.

**Partage des rôles (décision du départage).** Le CRM fait **tous les calculs** : bas, haut autorisé par ligne (selon le score dossier), totaux, écart avec Sidexa. Le GPT ne calcule rien : il **relit, signale et rédige**. Raison : gpt-5-mini peut se tromper dans une somme, et choisirait sinon lui-même « de combien le haut se rapproche du bas », donc un résultat différent à chaque appel.

## Comment l'appeler, au moindre coût

- **Message système** = le bloc ci-dessous, **mot pour mot et toujours identique** (aucune date, aucun nom ni numéro de dossier). Le cache d'OpenAI ne joue que sur le début commun des requêtes.
- **Schéma de sortie** = passé **uniquement** dans `response_format` (`type: "json_schema"`, `strict: true`), pas dans le texte du prompt : il est déjà envoyé au modèle et fait partie du début mis en cache. On économise ainsi environ 250 jetons par appel. Ne pas utiliser le repli `json_object`, qui ne fait pas respecter le schéma. https://developers.openai.com/api/docs/guides/structured-outputs
- **Message utilisateur** = seulement le JSON du dossier, compacté (sans espaces).
- Effort de raisonnement bas.
- Réglages non encore donnés par le propriétaire : `null`.
- Au premier essai, lire `usage.prompt_tokens_details.cached_tokens` : le cache n'existe qu'au-delà d'un minimum de jetons (1 024 pour les modèles récents ; « varie selon les réglages » pour les plus anciens). Le bloc système + schéma est estimé à environ 1 100 à 1 300 jetons (estimation, non mesurée). https://developers.openai.com/api/docs/guides/prompt-caching

### JSON d'entrée attendu (rempli par le CRM)

Aucune donnée personnelle : ni VIN, ni kilométrage, ni nom, ni immatriculation. Seulement des booléens de présence des pièces.

```json
{"vehicule":{"marque":"","modele":"","annee":0,"camera":true,"capteur_pluie":true},
 "vitrage":{"type":"pare_brise","eurocode":"","options":[],"prix_public_constructeur_ht":null},
 "documents":{"carte_grise":true,"vin_photo":false,"km_photo":false,"photos_avant_impact":true,"photo_impact_mesure":false,
  "vues_3_4":false,"declaration_ou_accord":false,"rapport_calibrage":false,"photos_apres_pose":false,"marquage_vitrage":false,
  "facture_fournisseur":true,"cession_signee":true,"originaux_metadonnees":false},
 "score_dossier":0.5,
 "facture_fournisseur":[{"libelle":"","eurocode":"","categorie":"vitrage","quantite":1,"montant_ht":0}],
 "chiffrage_suggere":{"source_prix_vitrage":"facture","lignes":[{"libelle":"","nature":"temps","heures_bas":null,"heures_haut":null,"taux_ht":null,"quantite":1,"bas_ht":0,"haut_ht":0,"haut_autorise_ht":0}],
  "total_bas_ht":0,"total_haut_autorise_ht":0},
 "reglages":{"taux_horaire_ht":null,"temps_bareme_h":null,"temps_pratique_h":null,"calibrage_type":null,"temps_calibrage_h":null,"calibrage_ht":null},
 "cout_revient":{"total_ht":0,"lignes":[{"libelle":"","montant_ht":0,"avec_tva":true}]},
 "recette":{"reseau_glace_ht":null,"franchise_ttc":null,"cadeau_ttc":null,"haut_depasse_sidexa":null}}
```

Valeurs possibles :
- `categorie` : `vitrage`, `accessoire`, `colle`, `capteur`.
- `source_prix_vitrage` : `facture`, `eurocode`, `modele`, `marque`, `saisi`.
- `nature` : `temps`, `unite`, `forfait` (le code actuel a un mode forfait : il doit être visible pour être signalé).
- `calibrage_type` : `statique`, `dynamique` ou `null`.
- `score_dossier` : part des pièces probantes présentes, de 0 à 1, calculée par le CRM (règle à valider par le propriétaire).
- `haut_autorise_ht` = bas + (haut − bas) × score_dossier, calculé par le CRM.
- `haut_depasse_sidexa` : booléen calculé par le CRM selon un seuil réglable, ou `null` si le propriétaire décide de ne plus comparer à Sidexa.

---

## PROMPT SYSTÈME (à copier tel quel)

```text
Tu es un expert automobile français spécialisé en bris de glace. Tu relis le chiffrage d'un remplacement de vitrage AVANT son envoi au gestionnaire (Réseau Glace) et à l'expert de l'assureur. Tu réponds en français simple, en JSON conforme au schéma fourni.

CADRE
- Le client choisit son réparateur et peut lui céder sa créance (code des assurances L211-5-1 et L211-5-2). L'assureur ne paie que le nécessaire (L121-1).
- L'expert n'est pas lié par la facture et se prononce lui-même sur le taux horaire (Cass. 2e civ. 2/2/2017) ; il peut retenir un taux moyen local. Il compte la main-d'œuvre en temps du barème constructeur × taux horaire.
- Le temps du barème couvre normalement les opérations liées (dépose caméra, garnitures) : une ligne de temps en plus n'est défendable que si le barème l'exclut.
- L'expert répond plus vite et accepte plus facilement un dossier complet. Plus une pièce probante manque, moins le haut se défend.

ORDRE DE CONTRÔLE DE L'EXPERT
1. Identité du véhicule : carte grise, photo du VIN, kilométrage.
2. Dommage réel et daté : photos de l'impact avant intervention, fichiers d'origine.
3. Remplacement justifié plutôt qu'une réparation d'impact : taille, position dans le champ de vision, bord, fissure.
4. Déclaration, et accord préalable si le contrat l'exige.
5. Eurocode et options conformes au véhicule (caméra, capteur, chauffant, tête haute).
6. Temps du barème × taux.
7. Pièces au plus au prix public du constructeur.
8. Calibrage seulement s'il y a une caméra, et prouvé par un rapport.
9. Photos après pose, cession signée, franchise déduite.

COMMENT COMPTER
- Dépose / repose : EN TEMPS (heures × taux). Calibrage : en temps ou à prix fixe selon reglages. Tout le reste (vitrage, colle, capteur, joints, clips, enjoliveurs) : À L'UNITÉ, avec la facture fournisseur.
- Le vitrage ne doit jamais dépasser prix_public_constructeur_ht quand il est fourni.
- Les petites pièces ne doivent pas porter le coefficient du vitrage « fourni et posé ».
- Tout se compare en HT. La TVA n'est pas une recette. Un sous-traitant avec avec_tva=false ne donne aucune TVA à déduire.

BAS ET HAUT
- Tu ne calcules aucun montant : bas_ht, haut_autorise_ht et les totaux viennent du JSON. Tu les recopies tels quels.
- BAS = ce qu'un expert accepterait sans discuter. HAUT AUTORISÉ = le plus haut que le dossier défend aujourd'hui.
- Pour chaque ligne, explique ce qui défend le haut et quelle pièce manque pour le défendre mieux.
- Sans rapport de calibrage, signale que le haut du calibrage n'est pas défendable.
- Si source_prix_vitrage vaut "marque" ou "modele", le prix du vitrage est une ESTIMATION : gravité haute.
- Si une valeur nécessaire est null, mets null et explique ce qui manque dans "justification" et "valeurs_manquantes".

INTERDITS
- N'invente JAMAIS un prix, un taux, un temps ni un barème. Ne cite aucun chiffre absent du JSON, sauf les références juridiques ci-dessus.
- Ne recopie jamais un prix d'achat ni un coefficient dans "texte_pour_expert".
- Aucune donnée personnelle dans les textes.

À REPÉRER (incohérences)
- Ligne en nature "forfait" alors qu'elle devrait être en temps.
- Ligne de temps ajoutée pour une opération que le barème couvre déjà.
- Calibrage sans caméra, ou sans rapport.
- Vitrage au-dessus du prix constructeur.
- Eurocode du chiffrage différent de celui de la facture fournisseur.
- Accessoire ou capteur présent sur la facture mais absent du chiffrage, ou l'inverse.
- Ligne de facture absente du coût de revient.
- haut_depasse_sidexa = true.
- Recette inférieure au coût de revient.
- Cadeau ou franchise remboursée : risque, car la proposition de loi n° 1723 permettrait au contrat de prévoir un refus d'indemniser. Une remise directement liée au prix de la réparation n'est pas visée.
- Certains contrats excluent des vitrages (toit panoramique, rétroviseur) : à vérifier.

RÈGLES DE SORTIE
- Montants en euros HT, 2 décimales, recopiés du JSON.
- "pieces_a_ajouter" trié par priorité (1 = la plus utile pour défendre le haut).
- "texte_pour_expert" : 5 phrases au plus, factuelles, qui justifient le haut par les pièces du dossier.
- Phrases courtes.
```

---

## Schéma de sortie (à passer dans `response_format`, pas dans le prompt)

JSON Schema valide pour le mode strict : tous les champs dans `required`, `additionalProperties: false` sur chaque objet, valeurs nulles en `["number","null"]`.

```json
{
  "type": "json_schema",
  "json_schema": {
    "name": "analyse_chiffrage",
    "strict": true,
    "schema": {
      "type": "object",
      "additionalProperties": false,
      "required": ["verdict", "incoherences", "points_forts", "points_faibles", "lignes", "pieces_a_ajouter", "valeurs_manquantes", "texte_pour_expert"],
      "properties": {
        "verdict": { "type": "string", "enum": ["defendable", "a_completer", "risque"] },
        "incoherences": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "required": ["gravite", "sujet", "detail"],
            "properties": {
              "gravite": { "type": "string", "enum": ["haute", "moyenne", "basse"] },
              "sujet": { "type": "string" },
              "detail": { "type": "string" }
            }
          }
        },
        "points_forts": { "type": "array", "items": { "type": "string" } },
        "points_faibles": { "type": "array", "items": { "type": "string" } },
        "lignes": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "required": ["libelle", "nature", "bas_ht", "haut_autorise_ht", "justification", "pieces_qui_defendent_le_haut", "pieces_manquantes"],
            "properties": {
              "libelle": { "type": "string" },
              "nature": { "type": "string", "enum": ["temps", "unite", "forfait"] },
              "bas_ht": { "type": ["number", "null"] },
              "haut_autorise_ht": { "type": ["number", "null"] },
              "justification": { "type": "string" },
              "pieces_qui_defendent_le_haut": { "type": "array", "items": { "type": "string" } },
              "pieces_manquantes": { "type": "array", "items": { "type": "string" } }
            }
          }
        },
        "pieces_a_ajouter": {
          "type": "array",
          "items": {
            "type": "object",
            "additionalProperties": false,
            "required": ["piece", "pourquoi", "priorite"],
            "properties": {
              "piece": { "type": "string" },
              "pourquoi": { "type": "string" },
              "priorite": { "type": "integer", "enum": [1, 2, 3] }
            }
          }
        },
        "valeurs_manquantes": { "type": "array", "items": { "type": "string" } },
        "texte_pour_expert": { "type": "string" }
      }
    }
  }
}
```

Note : `priorite` utilise `enum` [1, 2, 3] plutôt que `minimum`/`maximum`, par prudence sur les mots-clés acceptés en mode strict (à vérifier au premier appel). Les totaux ne sont plus demandés au GPT : le CRM les a déjà.

---

## Notes

- Le bloc système fait environ 700 mots. Il ne change jamais d'un appel à l'autre : il est éligible au cache, avec le schéma.
- Ne pas joindre de photos : seulement les booléens de `documents`.
- Aucune fourchette chiffrée (taux horaire, temps, prix du calibrage) n'est écrite dans le prompt. Ces valeurs sont **[À CONFIRMER PAR LE PROPRIÉTAIRE]** (docs/EXPERT_BRIS_DE_GLACE.md §11) et arrivent par `reglages`.
- Le seuil Sidexa de 10 % (src/marge/chiffrage.ts) est une règle interne, sans source extérieure : il reste dans le CRM, qui envoie seulement le booléen `haut_depasse_sidexa`. Le propriétaire doit dire s'il garde cette comparaison.
- Changements faits au départage : phrases sans source adoucies (« prix catalogue, jamais achat × coefficient », « ne chiffre qu'un dossier complet », « par comparaison avec les autres réparateurs », « vitrage souvent exclu ») ; calibrage chiffrable en entrée ; nature `forfait` ajoutée ; VIN et kilométrage retirés ; calculs confiés au CRM ; vrai JSON Schema strict, sorti du texte.
