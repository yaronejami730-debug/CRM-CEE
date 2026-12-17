/**
 * Moteur de marge par dossier — Express Pare Brise
 * ------------------------------------------------
 * Règle unique : TOUT est calculé en HT. Chaque montant est saisi avec son
 * mode ("HT" ou "TTC") et le moteur convertit.
 *
 * Deux exceptions, où la TVA reste à ta charge et devient un vrai coût :
 *  - cadeau de plus de 73 € TTC par client et par an : TVA non récupérable ;
 *  - prestataire sans TVA (micro-entrepreneur) : son prix est déjà ton coût.
 *
 * 10/12/2026 (demande du propriétaire) : le coût d'acquisition (Google / Meta / leads) n'entre JAMAIS dans la
 * marge du dossier. Le champ « lead » est gardé pour les anciennes saisies mais ignoré ; l'acquisition reste
 * dans la rentabilité globale (tableau de bord). La colle facturée par le technicien est une ligne distincte.
 */

export type Mode = "HT" | "TTC";

export interface Montant {
  valeur: number;
  mode: Mode;
}

export interface Reglages {
  tauxTVA: number; // 0.20
  objectifMarge: number; // marge HT visée par dossier
  nombreAssocies: number;
  seuilCadeauTVA: number; // seuil TTC de récupération de TVA sur un cadeau
  plafondCadeau: number; // coût maximum d'un cadeau
  seuilPrioritaire: number; // marge >= : créneau prioritaire
  seuilRemplissage: number; // marge >= : créneau de remplissage, sinon à éviter
}

export const REGLAGES_DEFAUT: Reglages = {
  tauxTVA: 0.2,
  objectifMarge: 500,
  nombreAssocies: 2,
  seuilCadeauTVA: 73,
  plafondCadeau: 150,
  seuilPrioritaire: 450,
  seuilRemplissage: 300,
};

export interface Dossier {
  // --- Ce que tu factures (assurance + client) ---
  verreFacture: Montant; // ligne pare-brise de la facture
  mainOeuvreFacture: Montant; // main-d'oeuvre, kit colle, joints, etc.
  calibrage: boolean;
  calibrageFacture: Montant; // ignoré si calibrage = false
  autresLignesFacture: Montant;

  // --- Ce que ça te coûte ---
  verreAchat: Montant; // prix d'achat fournisseur
  technicien: Montant; // défaut 80
  technicienAvecTVA: boolean; // false si le poseur est en micro sans TVA
  colleTechnicien: Montant; // colle facturée en plus par le technicien (même régime de TVA que lui)
  calibrageCout: Montant; // défaut 105, ignoré si calibrage = false
  reseau: Montant; // gestion du dossier (RéseauGlass), défaut 30
  /** @deprecated 10/12/2026 : ignoré, l'acquisition n'entre jamais dans la marge du dossier */
  lead: Montant;
  autresCouts: Montant; // carburant, consommables...

  // --- Gestes commerciaux (vides par défaut, c'est toi qui saisis) ---
  cadeau: Montant; // prix d'achat du cadeau
  cadeauSansTVA: boolean; // true pour un chèque cadeau : pas de TVA, le montant payé est le coût
  franchise: number; // franchise offerte, toujours en TTC (montant du contrat)
  franchiseEnRemise: boolean; // true = remise sur facture ; false = simplement non encaissée
}

export const DOSSIER_DEFAUT: Dossier = {
  verreFacture: { valeur: 0, mode: "HT" },
  mainOeuvreFacture: { valeur: 0, mode: "HT" },
  calibrage: false,
  calibrageFacture: { valeur: 250, mode: "HT" },
  autresLignesFacture: { valeur: 0, mode: "HT" },

  verreAchat: { valeur: 0, mode: "HT" },
  technicien: { valeur: 80, mode: "HT" },
  technicienAvecTVA: true,
  colleTechnicien: { valeur: 0, mode: "HT" },
  calibrageCout: { valeur: 105, mode: "HT" },
  reseau: { valeur: 30, mode: "HT" },
  lead: { valeur: 0, mode: "HT" },
  autresCouts: { valeur: 0, mode: "HT" },

  cadeau: { valeur: 0, mode: "TTC" },
  cadeauSansTVA: false,
  franchise: 0,
  franchiseEnRemise: true,
};

export type Statut = "PRIORITAIRE" | "REMPLISSAGE" | "A_EVITER";

export interface Resultat {
  factureHT: number;
  factureTTC: number;
  lignesCouts: { libelle: string; coutHT: number }[];
  coutTotalHT: number;
  margeHT: number;
  tauxMarge: number; // marge / facture HT
  margeParAssocie: number;
  objectifAtteint: boolean;
  ecartObjectif: number; // positif = au-dessus de l'objectif
  margeAvantGestes: number; // marge sans cadeau ni franchise
  budgetGestesMax: number; // ce que tu peux offrir (cadeau + franchise) en restant à l'objectif
  cadeauTVARecuperable: boolean;
  statut: Statut;
  tva: { collectee: number; deductible: number; aReverser: number };
  alertes: string[];
}

const arrondi = (n: number) => Math.round(n * 100) / 100;

const enHT = (m: Montant, taux: number) =>
  m.mode === "HT" ? m.valeur : m.valeur / (1 + taux);

const enTTC = (m: Montant, taux: number) =>
  m.mode === "TTC" ? m.valeur : m.valeur * (1 + taux);

export function calculerDossier(
  saisie: Partial<Dossier>,
  reglagesSaisis: Partial<Reglages> = {},
): Resultat {
  const d: Dossier = { ...DOSSIER_DEFAUT, ...saisie };
  const r: Reglages = { ...REGLAGES_DEFAUT, ...reglagesSaisis };
  const t = r.tauxTVA;
  const alertes: string[] = [];

  // ---------- Facturation ----------
  const calibrageFactureHT = d.calibrage ? enHT(d.calibrageFacture, t) : 0;
  let factureHT =
    enHT(d.verreFacture, t) +
    enHT(d.mainOeuvreFacture, t) +
    calibrageFactureHT +
    enHT(d.autresLignesFacture, t);

  // ---------- Franchise offerte ----------
  // En remise sur facture : le chiffre d'affaires baisse du HT de la franchise.
  // Simplement non encaissée : tu perds le TTC entier (la TVA reste due).
  let coutFranchise = 0;
  if (d.franchise > 0) {
    if (d.franchiseEnRemise) {
      factureHT -= d.franchise / (1 + t);
    } else {
      coutFranchise = d.franchise;
    }
  }
  const tvaCollectee = factureHT * t;

  // ---------- Coûts ----------
  const verreAchatHT = enHT(d.verreAchat, t);
  const technicienHT = d.technicienAvecTVA
    ? enHT(d.technicien, t)
    : d.technicien.valeur; // pas de TVA à récupérer : le prix payé est le coût
  const calibrageCoutHT = d.calibrage ? enHT(d.calibrageCout, t) : 0;
  const colleHT = d.technicienAvecTVA
    ? enHT(d.colleTechnicien, t)
    : d.colleTechnicien.valeur;
  const reseauHT = enHT(d.reseau, t);
  const autresHT = enHT(d.autresCouts, t);

  // Cadeau : au-dessus du seuil, la TVA n'est pas récupérable -> coût = TTC
  const cadeauTTC = d.cadeauSansTVA ? d.cadeau.valeur : enTTC(d.cadeau, t);
  const cadeauTVARecuperable =
    !d.cadeauSansTVA && cadeauTTC > 0 && cadeauTTC <= r.seuilCadeauTVA;
  const coutCadeau =
    cadeauTTC === 0 ? 0 : cadeauTVARecuperable ? cadeauTTC / (1 + t) : cadeauTTC;

  const lignesCouts = [
    { libelle: "Pare-brise (achat)", coutHT: verreAchatHT },
    { libelle: "Technicien", coutHT: technicienHT },
    { libelle: "Colle (technicien)", coutHT: colleHT },
    { libelle: "Calibrage (sous-traitant)", coutHT: calibrageCoutHT },
    { libelle: "Gestion réseau", coutHT: reseauHT },
    { libelle: "Autres coûts", coutHT: autresHT },
    { libelle: "Cadeau", coutHT: coutCadeau },
    { libelle: "Franchise non encaissée", coutHT: coutFranchise },
  ].map((l) => ({ ...l, coutHT: arrondi(l.coutHT) }));

  const coutTotalHT =
    verreAchatHT +
    technicienHT +
    colleHT +
    calibrageCoutHT +
    reseauHT +
    autresHT +
    coutCadeau +
    coutFranchise;

  const margeHT = factureHT - coutTotalHT;

  // Marge si tu n'offrais rien : sert à savoir ce que tu peux te permettre d'offrir
  const pertesFranchise = d.franchiseEnRemise
    ? d.franchise / (1 + t)
    : coutFranchise;
  const margeAvantGestes = margeHT + coutCadeau + pertesFranchise;
  const budgetGestesMax = Math.max(0, margeAvantGestes - r.objectifMarge);

  // ---------- TVA ----------
  const tvaDeductible =
    (verreAchatHT +
      (d.technicienAvecTVA ? technicienHT + colleHT : 0) +
      calibrageCoutHT +
      reseauHT +
      autresHT) *
      t +
    (cadeauTVARecuperable ? cadeauTTC - coutCadeau : 0);

  // ---------- Statut ----------
  const statut: Statut =
    margeHT >= r.seuilPrioritaire
      ? "PRIORITAIRE"
      : margeHT >= r.seuilRemplissage
        ? "REMPLISSAGE"
        : "A_EVITER";

  // ---------- Alertes ----------
  if (factureHT <= 0) alertes.push("Facture à 0 : renseigne les lignes facturées.");
  if (verreAchatHT <= 0) alertes.push("Prix d'achat du pare-brise manquant.");
  if (margeHT < 0) alertes.push("Dossier à perte.");
  if (coutCadeau + pertesFranchise > budgetGestesMax + 0.005)
    alertes.push(
      `Cadeau + franchise dépassent ce que le dossier permet (${arrondi(budgetGestesMax)} € max pour tenir l'objectif).`,
    );
  if (coutCadeau > r.plafondCadeau)
    alertes.push(`Cadeau au-dessus du plafond de ${r.plafondCadeau} €.`);
  if (!d.cadeauSansTVA && cadeauTTC > r.seuilCadeauTVA)
    alertes.push(
      `Cadeau > ${r.seuilCadeauTVA} € TTC : TVA non récupérable, compté au prix TTC.`,
    );
  if (d.calibrage && calibrageFactureHT <= calibrageCoutHT)
    alertes.push("Calibrage facturé sans marge.");

  return {
    factureHT: arrondi(factureHT),
    factureTTC: arrondi(factureHT * (1 + t)),
    lignesCouts,
    coutTotalHT: arrondi(coutTotalHT),
    margeHT: arrondi(margeHT),
    tauxMarge: factureHT > 0 ? arrondi(margeHT / factureHT) : 0,
    margeParAssocie: arrondi(margeHT / r.nombreAssocies),
    objectifAtteint: margeHT >= r.objectifMarge,
    ecartObjectif: arrondi(margeHT - r.objectifMarge),
    margeAvantGestes: arrondi(margeAvantGestes),
    budgetGestesMax: arrondi(budgetGestesMax),
    cadeauTVARecuperable,
    statut,
    tva: {
      collectee: arrondi(tvaCollectee),
      deductible: arrondi(tvaDeductible),
      aReverser: arrondi(tvaCollectee - tvaDeductible),
    },
    alertes,
  };
}

/** Moyenne d'une journée : tient-on l'objectif sur l'ensemble des dossiers ? */
export function calculerJournee(
  dossiers: Partial<Dossier>[],
  reglagesSaisis: Partial<Reglages> = {},
) {
  const r: Reglages = { ...REGLAGES_DEFAUT, ...reglagesSaisis };
  const resultats = dossiers.map((d) => calculerDossier(d, r));
  const margeTotale = resultats.reduce((s, x) => s + x.margeHT, 0);
  const margeMoyenne = resultats.length ? margeTotale / resultats.length : 0;
  return {
    nombreDossiers: resultats.length,
    margeTotaleHT: arrondi(margeTotale),
    margeMoyenneHT: arrondi(margeMoyenne),
    objectifMoyenAtteint: margeMoyenne >= r.objectifMarge,
    margeParAssocie: arrondi(margeTotale / r.nombreAssocies),
    resultats,
  };
}

/* ------------------------------------------------------------------ */
/* COÛT D'ACQUISITION PAR DOSSIER                                      */
/* ------------------------------------------------------------------ */
/**
 * Principe : on ne compte pas les leads. On prend tout ce qui a été
 * dépensé en acquisition sur une période glissante (30 jours par défaut)
 * et on divise par le nombre de dossiers ACQUIS sur la même période.
 *
 * Dossier acquis = dossier qui a une date d'intervention et qui n'est
 * pas annulé. La date qui compte est le jour où la date d'intervention
 * a été posée dans le dossier.
 *
 * 10/12/2026 : le résultat ne va PLUS dans la marge du dossier (règle du propriétaire) ;
 * il sert seulement à la rentabilité globale.
 */
export interface DonneesAcquisition {
  forfaitMensuelHT: number; // société de leads, en HT (1 200 TTC = 1 000 HT)
  budgetsJournaliersHT: number[]; // ex. [50, 50] pour Meta et Google
  joursDePubSurLaPeriode: number; // jours où la pub a réellement tourné
  joursPeriode?: number; // 30 par défaut
  dossiersAcquis: number; // dossiers avec date d'intervention, non annulés
  coutParDefaut?: number; // utilisé tant qu'il n'y a pas assez de dossiers
  minimumDossiersFiable?: number; // en dessous, le chiffre est "provisoire"
}

export interface ResultatAcquisition {
  depenseTotaleHT: number;
  dossiersAcquis: number;
  coutParDossierHT: number;
  fiable: boolean;
  explication: string;
}

export function calculerCoutAcquisition(a: DonneesAcquisition): ResultatAcquisition {
  const joursPeriode = a.joursPeriode ?? 30;
  const coutParDefaut = a.coutParDefaut ?? 80;
  const minimum = a.minimumDossiersFiable ?? 10;

  const forfait = a.forfaitMensuelHT * (joursPeriode / 30);
  const pub =
    a.budgetsJournaliersHT.reduce((s, b) => s + b, 0) * a.joursDePubSurLaPeriode;
  const depense = forfait + pub;

  if (a.dossiersAcquis <= 0) {
    return {
      depenseTotaleHT: arrondi(depense),
      dossiersAcquis: 0,
      coutParDossierHT: coutParDefaut,
      fiable: false,
      explication: `Aucun dossier acquis sur ${joursPeriode} jours : valeur par défaut de ${coutParDefaut} € utilisée.`,
    };
  }

  const cout = depense / a.dossiersAcquis;
  const fiable = a.dossiersAcquis >= minimum;
  return {
    depenseTotaleHT: arrondi(depense),
    dossiersAcquis: a.dossiersAcquis,
    coutParDossierHT: arrondi(cout),
    fiable,
    explication:
      `${arrondi(depense)} € HT dépensés sur ${joursPeriode} jours ` +
      `(forfait ${arrondi(forfait)} € + pub ${arrondi(pub)} €) / ` +
      `${a.dossiersAcquis} dossiers acquis = ${arrondi(cout)} € par dossier` +
      (fiable ? "." : ` (provisoire : moins de ${minimum} dossiers).`),
  };
}
