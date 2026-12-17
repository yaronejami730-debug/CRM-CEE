// Lecture par l'IA des documents chiffrés du dossier (10/12/2026, demande du propriétaire) : dans l'onglet Documents du CRM, deux rubriques
//  1. « Devis / Facture — Ordre de réparation (Réseau Glace) » : l'IA relève chaque ligne (vitrage, main-d'œuvre, calibrage, kit, franchise…)
//     avec son montant HT, et le total HT (= la recette du dossier, pour la marge).
//  2. « Facture / Bon de livraison fournisseur (VSF, Distri Pare-Brise) » : une facture VSF peut regrouper PLUSIEURS pare-brise / pièces pour
//     des véhicules (donc des dossiers) DIFFÉRENTS. L'IA rattache chaque ligne à un véhicule (plaque, modèle, Eurocode, n° de commande) ;
//     c'est ICI, sans IA, que la plaque lue est comparée à celle du dossier (la plaque du dossier n'est jamais envoyée à OpenAI).
//     Quand rien ne permet d'être sûr : « à vérifier ». Pas de vérification automatique possible : l'IA lit, l'humain contrôle.
// Logique pure (Deno + navigateur), testée par vitest. Le résultat est rangé dans dossier_documents.lecture_ia (SQL 152) ; l'onglet Marge
// le lit par src/marge/lecture-documents.ts.

export type TypeLecture = 'reseauglace' | 'fournisseur'
/** Les deux rubriques de l'onglet Documents (kinds de dossier_documents, SQL 152) */
export const KIND_LECTURE: Record<TypeLecture, string> = { reseauglace: 'devis_reseauglace', fournisseur: 'facture_fournisseur' }
/** Anciens dépôts « Devis » / « Facture » (avant le 10/12/2026) : lus comme des documents Réseau Glace */
export const typeDuKind = (kind: string): TypeLecture | null =>
  kind === 'facture_fournisseur' ? 'fournisseur' : ['devis_reseauglace', 'devis', 'facture'].includes(kind) ? 'reseauglace' : null

export type Categorie = 'vitrage' | 'main_oeuvre' | 'calibrage' | 'kit' | 'franchise' | 'deplacement' | 'remise' | 'frais' | 'autre'
export const CATEGORIE_LABEL: Record<Categorie, string> = {
  vitrage: 'Vitrage', main_oeuvre: 'Main-d’œuvre', calibrage: 'Calibrage', kit: 'Kit / colle / joint', franchise: 'Franchise',
  deplacement: 'Déplacement', remise: 'Remise', frais: 'Port / frais', autre: 'Autre',
}
/** Une ligne de facture fournisseur concerne : ce dossier (plaque identique), un autre dossier, des frais communs (port…), ou c'est à vérifier */
export type Rattachement = 'ce_dossier' | 'a_verifier' | 'autre_dossier' | 'frais_communs'
export type ParQuoi = 'plaque' | 'eurocode' | 'modele'
export const PAR_LABEL: Record<ParQuoi, string> = { plaque: 'plaque identique', eurocode: 'Eurocode identique', modele: 'modèle de la carte grise (IA), à contrôler' }
export const RATTACHEMENT_LABEL: Record<Rattachement, string> = {
  ce_dossier: 'Ce dossier', a_verifier: 'À vérifier', autre_dossier: 'Autre dossier', frais_communs: 'Frais communs (port…)',
}

export interface LigneLue {
  libelle: string; reference: string | null; quantite: number | null; prixUnitaireHT: number | null
  /** remise telle qu'écrite (« 35 % », « -12,50 ») */ remise: string | null
  montantHT: number | null; montantTTC: number | null; categorie: Categorie
  /** fournisseur seulement : véhicule de la ligne (null sur un devis Réseau Glace) */ immatriculation: string | null; vehicule: string | null; numeroCommande: string | null
  rattachement: Rattachement | null; raison: string | null
  /** rattachement changé à la main par l'équipe */ corrige?: boolean
  /** 11/12/2026 : avis de l'IA gardé, pour refaire le rattachement quand l'Eurocode du dossier est saisi après la lecture */ ia?: string | null
  /** 11/12/2026 : ce qui a décidé le rattachement « ce dossier » : la plaque, l'Eurocode, ou le modèle de la carte grise (IA, à contrôler) */ par?: ParQuoi | null
}
export interface AutreDossier { immatriculation: string | null; vehicule: string | null; numeroCommande: string | null; montantHT: number; lignes: number }
export interface ResumeLecture {
  /** Réseau Glace : total HT du devis / de la facture (la recette du dossier) */ recetteHT: number | null
  /** Fournisseur : pièces HT de CE dossier (lignes sûres seulement) */ piecesHT: number | null
  /** Fournisseur : lignes « à vérifier » (pas comptées dans piecesHT) */ piecesHTAVerifier: number
  /** Fournisseur : port, emballage… sans véhicule (à répartir à la main) */ fraisCommunsHT: number
  /** Fournisseur : les autres véhicules de la même facture */ autresDossiers: AutreDossier[]
  /** Réseau Glace : HT par catégorie (vitrage, main-d'œuvre, calibrage…) */ parCategorie: Partial<Record<Categorie, number>>
}
export interface LectureDocument {
  v: 1; type: TypeLecture; lu_le: string; modele: string
  typeDocument: string | null; fournisseur: string | null; numero: string | null; date: string | null
  immatriculation: string | null; vehicule: string | null
  totalHT: number | null; totalTVA: number | null; totalTTC: number | null; franchiseTTC: number | null
  lignes: LigneLue[]; remarques: string[]; controles: string[]; resume: ResumeLecture
  /** contrôle humain : qui a relu, quand (l'IA lit, l'humain contrôle) */ verifie?: { par: string; le: string } | null
}

// ===== Prompts =====
const COMMUN = `Rends UNIQUEMENT ce qui est écrit sur le document, sans rien inventer ni recalculer. Lis TOUT le document : toutes les pages, toutes les lignes,
y compris les lignes à 0 €, les remises et les lignes négatives. Montants en euros, nombres décimaux avec un point (1 234,50 → 1234.5). null si absent.
Pour chaque ligne : libellé tel qu'écrit, référence (Eurocode, code article…), quantité, prix unitaire HT, remise telle qu'écrite (« 35 % », « -12.50 »),
montant HT de la ligne (après remise), montant TTC de la ligne s'il est écrit. Ne déduis jamais un HT à partir d'un TTC : laisse null.
remarques : ce qui t'a gêné (page coupée, montant illisible, total qui ne correspond pas…), en français simple ; liste vide si rien.`

export const PROMPT_RESEAUGLACE = `Tu lis un devis, une facture ou un ordre de réparation français de remplacement de vitrage automobile, édité pour Réseau Glace (RéseauGlass)
par un réparateur de pare-brise. ${COMMUN}
- type_document : "devis", "facture", "ordre_reparation" ou "autre".
- categorie de chaque ligne : "vitrage" (pare-brise, vitre, lunette), "main_oeuvre" (pose, main-d'œuvre, heures), "calibrage" (calibrage / recalibrage
  caméra ADAS), "kit" (kit de pose, colle, joint, ingrédients, petites fournitures), "franchise" (franchise de l'assuré), "deplacement" (déplacement,
  intervention à domicile), "remise" (remise globale), "frais" (recyclage, frais de gestion), "autre".
- total_ht, total_tva, total_ttc : totaux du document ; franchise_ttc : franchise écrite (part de l'assuré), sinon null.
- numero, date (AAAA-MM-JJ), immatriculation, vehicule (marque et modèle) : si écrits, sinon null.`

export const PROMPT_FOURNISSEUR = `Tu lis une facture ou un bon de livraison d'un fournisseur de vitrage automobile (VSF, Distri Pare-Brise ou autre) adressé à un réparateur.
ATTENTION : une même facture fournisseur regroupe souvent PLUSIEURS pare-brise / pièces pour des véhicules DIFFÉRENTS, donc pour des clients différents.
Le réparateur veut savoir quelles lignes concernent UN véhicule précis : ${'{{VEHICULE}}'}.
${COMMUN}
- fournisseur : nom du fournisseur écrit en en-tête (ex. « VSF », « Distri Pare-Brise »).
- type_document : "facture", "bon_livraison" ou "autre".
- Pour chaque ligne, recopie le véhicule auquel elle se rattache sur le document : immatriculation, vehicule (marque, modèle), numero_commande
  (n° de commande, référence client, n° de bon). Souvent ces informations sont écrites sur une ligne de titre au-dessus d'un groupe de lignes
  (ex. « Commande 4521 – AB-123-CD – Peugeot 308 ») : applique-les à toutes les lignes du groupe. Si rien n'est écrit pour la ligne : null.
- rattachement de chaque ligne : "ce_dossier" si elle concerne vraisemblablement le véhicule décrit plus haut, "autre_dossier" si elle concerne
  clairement un autre véhicule (autre modèle, autre marque), "frais_communs" pour le port, l'emballage, l'éco-participation ou les frais sans véhicule,
  "incertain" si tu ne peux pas savoir. Ne devine pas : dans le doute, "incertain". raison : quelques mots qui justifient (ex. « Eurocode de Peugeot 308 »).
- categorie de chaque ligne : "vitrage", "kit" (colle, joint, clips, kit de pose), "calibrage", "frais" (port, emballage, éco-participation), "remise", "autre".
- immatriculation et vehicule du document : seulement si le document entier concerne UN SEUL véhicule, sinon null.
- total_ht, total_tva, total_ttc : totaux du document. numero, date (AAAA-MM-JJ) : si écrits.`

const num = { type: ['number', 'null'] }
const txt = { type: ['string', 'null'] }
const LIGNE_COMMUNE = { libelle: { type: 'string' }, reference: txt, quantite: num, prix_unitaire_ht: num, remise: txt, montant_ht: num, montant_ttc: num }
export const SCHEMA_RESEAUGLACE = {
  type: 'object', additionalProperties: false,
  required: ['type_document', 'numero', 'date', 'immatriculation', 'vehicule', 'lignes', 'total_ht', 'total_tva', 'total_ttc', 'franchise_ttc', 'remarques'],
  properties: {
    type_document: { type: 'string', enum: ['devis', 'facture', 'ordre_reparation', 'autre'] }, numero: txt, date: txt, immatriculation: txt, vehicule: txt,
    lignes: { type: 'array', items: { type: 'object', additionalProperties: false, required: [...Object.keys(LIGNE_COMMUNE), 'categorie'],
      properties: { ...LIGNE_COMMUNE, categorie: { type: 'string', enum: ['vitrage', 'main_oeuvre', 'calibrage', 'kit', 'franchise', 'deplacement', 'remise', 'frais', 'autre'] } } } },
    total_ht: num, total_tva: num, total_ttc: num, franchise_ttc: num, remarques: { type: 'array', items: { type: 'string' } },
  },
}
export const SCHEMA_FOURNISSEUR = {
  type: 'object', additionalProperties: false,
  required: ['fournisseur', 'type_document', 'numero', 'date', 'immatriculation', 'vehicule', 'lignes', 'total_ht', 'total_tva', 'total_ttc', 'remarques'],
  properties: {
    fournisseur: txt, type_document: { type: 'string', enum: ['facture', 'bon_livraison', 'autre'] }, numero: txt, date: txt, immatriculation: txt, vehicule: txt,
    lignes: { type: 'array', items: { type: 'object', additionalProperties: false,
      required: [...Object.keys(LIGNE_COMMUNE), 'categorie', 'immatriculation', 'vehicule', 'numero_commande', 'rattachement', 'raison'],
      properties: { ...LIGNE_COMMUNE, categorie: { type: 'string', enum: ['vitrage', 'kit', 'calibrage', 'frais', 'remise', 'autre'] },
        immatriculation: txt, vehicule: txt, numero_commande: txt,
        rattachement: { type: 'string', enum: ['ce_dossier', 'autre_dossier', 'frais_communs', 'incertain'] }, raison: txt } } },
    total_ht: num, total_tva: num, total_ttc: num, remarques: { type: 'array', items: { type: 'string' } },
  },
}

/** Véhicule du dossier décrit à l'IA : marque, modèle, année seulement (jamais la plaque ni le nom du client) */
export interface VehiculeDossier { plaque: string | null; marque: string | null; modele: string | null; annee: number | string | null }
export function decrireVehicule(v: VehiculeDossier): string {
  const s = [v.marque, v.modele, v.annee ? `(${v.annee})` : null].filter((x) => x != null && String(x).trim()).join(' ').trim()
  return s ? `un(e) ${s}` : 'un véhicule dont le modèle n’est pas connu (mets "incertain" partout sauf les frais communs)'
}

export type Mime = 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp'
export const MIMES: readonly Mime[] = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
/** Requête OpenAI (Responses, JSON strict). Seul le document et le modèle du véhicule partent : pas de plaque, pas de nom. */
export function requeteLecture(model: string, type: TypeLecture, mime: Mime, b64: string, v: VehiculeDossier) {
  const prompt = type === 'fournisseur' ? PROMPT_FOURNISSEUR.replace('{{VEHICULE}}', decrireVehicule(v)) : PROMPT_RESEAUGLACE
  const file = mime === 'application/pdf'
    ? { type: 'input_file', filename: 'document.pdf', file_data: `data:application/pdf;base64,${b64}` }
    : { type: 'input_image', image_url: `data:${mime};base64,${b64}` }
  return { model, store: false, reasoning: { effort: 'medium' }, input: [{ role: 'user', content: [{ type: 'input_text', text: prompt }, file] }],
    text: { format: { type: 'json_schema', name: type === 'fournisseur' ? 'facture_fournisseur' : 'devis_reseauglace', strict: true,
      schema: type === 'fournisseur' ? SCHEMA_FOURNISSEUR : SCHEMA_RESEAUGLACE } } }
}

/** Corps de requête de la fonction document-lecture : { document: uuid } */
export function lireCorpsLecture(raw: string): { ok: true; document: string } | { ok: false } {
  try {
    const o = JSON.parse(raw) as Record<string, unknown>
    if (typeof o.document !== 'string' || !/^[0-9a-f-]{36}$/i.test(o.document)) return { ok: false }
    return { ok: true, document: o.document.toLowerCase() }
  } catch { return { ok: false } }
}

// ===== Normalisation (la réponse de l'IA n'est jamais prise telle quelle) =====
const c2 = (n: number) => Math.round(n * 100) / 100
const nombre = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e7 ? c2(v) : null)
const texte = (v: unknown, max = 200): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
const dateISO = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : null)
const CATS = Object.keys(CATEGORIE_LABEL) as Categorie[]
/** Plaque comparable : majuscules, sans tiret ni espace (AB-123-CD = ab 123 cd) */
export const plaqueNorm = (p: string | null | undefined) => (p ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
const plaqueValide = (p: string) => p.length >= 5 && p.length <= 10

// ===== Eurocode (11/12/2026, demande du propriétaire) =====
// Pas d'API Eurocode : l'équipe saisit à la main l'Eurocode du vitrage commandé dans le dossier (champ ref_pare_brise, « Eurocode »).
// Une ligne de facture fournisseur dont la référence porte le même Eurocode est rattachée au dossier SANS l'IA (comme la plaque).
// Forme d'un Eurocode : 4 chiffres (le modèle du véhicule) + 2 lettres (type de vitrage : AG pare-brise, BG lunette, LG/RG latérales…)
// + des options (couleur, capteur, caméra…), ex. 2436AGNMV, 6553LGSV5FD.
const RE_EUROCODE = /\b(\d{4}[A-Z]{2}[A-Z0-9]{0,10})\b/g
/** Tous les Eurocodes écrits dans un texte libre (« 6553LGSV5FD (vitre porte AVG) — type mine XS9HUC » → ['6553LGSV5FD']) */
export function eurocodesDe(texteLibre: string | null | undefined): string[] {
  const t = (texteLibre ?? '').toUpperCase().replace(/(\d{4})[\s-]+([A-Z]{2})/g, '$1$2')
  return [...new Set([...t.matchAll(RE_EUROCODE)].map((m) => m[1]))]
}
/** Même vitrage : codes identiques, ou l'un prolonge l'autre (options en plus) dès 7 caractères communs (2436AGN ≈ 2436AGNMVZ) */
export function memeEurocode(a: string, b: string): boolean {
  const x = a.toUpperCase().replace(/[^A-Z0-9]/g, ''), y = b.toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (!x || !y) return false
  if (x === y) return true
  const [court, long] = x.length <= y.length ? [x, y] : [y, x]
  return court.length >= 7 && long.startsWith(court)
}
/** Eurocodes d'une ligne lue : dans la référence d'abord, sinon dans le libellé */
export function eurocodesLigne(l: { reference?: string | null; libelle?: string | null }): string[] {
  const r = eurocodesDe(l.reference)
  return r.length ? r : eurocodesDe(l.libelle)
}
/** Comparaison de la ligne aux Eurocodes du dossier : 'meme' / 'autre' (la ligne porte un Eurocode, le dossier en a un, aucun ne correspond) / null */
export function comparerEurocode(ligne: string[], dossier: string[]): 'meme' | 'autre' | null {
  if (!ligne.length || !dossier.length) return null
  return ligne.some((a) => dossier.some((b) => memeEurocode(a, b))) ? 'meme' : 'autre'
}

/**
 * Rattachement d'une ligne fournisseur, décidé ICI (pas par l'IA) dès qu'une plaque ou un Eurocode le permet :
 * 1. plaque identique → ce dossier ; plaque différente → autre dossier ;
 * 2. sinon Eurocode identique à celui saisi dans le dossier → ce dossier ; autre Eurocode → autre dossier ;
 * 3. sinon l'avis de l'IA (modèle de la carte grise), mais « ce dossier » devient « à vérifier ».
 */
export function rattacher(ia: string | null, plaqueLigne: string | null, plaqueDossier: string | null,
  euro: { ligne: string[]; dossier: string[] } = { ligne: [], dossier: [] }): { r: Rattachement; raison: string | null; par?: ParQuoi; modeleSeul?: boolean } {
  if (ia === 'frais_communs') return { r: 'frais_communs', raison: null }
  const l = plaqueNorm(plaqueLigne), d = plaqueNorm(plaqueDossier)
  if (l && plaqueValide(l) && d && plaqueValide(d)) return l === d ? { r: 'ce_dossier', raison: 'plaque identique à celle du dossier', par: 'plaque' } : { r: 'autre_dossier', raison: 'autre plaque' }
  const e = comparerEurocode(euro.ligne, euro.dossier)
  if (e === 'meme') return { r: 'ce_dossier', raison: 'Eurocode identique à celui du dossier', par: 'eurocode' }
  if (e === 'autre') return { r: 'autre_dossier', raison: 'autre Eurocode que celui du dossier' }
  if (l && plaqueValide(l)) return { r: ia === 'autre_dossier' ? 'autre_dossier' : 'a_verifier', raison: 'le dossier n’a pas encore de plaque' }
  if (ia === 'autre_dossier') return { r: 'autre_dossier', raison: null }
  if (ia === 'ce_dossier') return { r: 'a_verifier', raison: euro.dossier.length ? 'ni plaque ni Eurocode sur la ligne : modèle seulement' : 'pas de plaque sur la ligne, pas d’Eurocode dans le dossier : modèle seulement', modeleSeul: true }
  return { r: 'a_verifier', raison: null }
}

/**
 * 11/12/2026 (propriétaire : « par rapport aux références, au nom de la voiture, à la carte grise, tu peux faire le rapprochement ;
 * si tu n'y arrives pas, on le fait à la main ») : quand l'IA rattache par le MODÈLE (ni plaque ni Eurocode), on la suit SEULEMENT si
 * elle ne désigne qu'UN vitrage sur la facture. Deux vitrages « même modèle » (deux Clio la même semaine) : impossible de choisir, à la main.
 */
function promouvoirParModele<T extends LigneLue & { modeleSeul?: boolean }>(lignes: T[]): LigneLue[] {
  const cand = lignes.filter((x) => x.modeleSeul && !x.corrige && x.rattachement === 'a_verifier')
  const vitrages = cand.filter((x) => x.categorie === 'vitrage').length
  const ok = cand.length > 0 && vitrages <= 1
  return lignes.map(({ modeleSeul, ...x }) => (ok && modeleSeul && !x.corrige && x.rattachement === 'a_verifier'
    ? { ...x, rattachement: 'ce_dossier' as const, par: 'modele' as const, raison: [PAR_LABEL.modele, x.raison && !/modèle seulement/.test(x.raison) ? x.raison : null].filter(Boolean).join(' · ') }
    : x))
}

/** Réponse brute de l'IA → lecture propre (montants bornés, catégories connues, rattachement décidé par la plaque) */
export function normaliser(type: TypeLecture, brut: Record<string, unknown>, plaqueDossier: string | null, modele: string, maintenant = new Date(), eurocodesDossier: string[] = []): LectureDocument {
  const lignesBrutes = Array.isArray(brut.lignes) ? (brut.lignes as Record<string, unknown>[]).slice(0, 300) : []
  const immatDoc = texte(brut.immatriculation, 20)
  const lignes: LigneLue[] = lignesBrutes.filter((l) => l && typeof l === 'object').map((l) => {
    const cat = CATS.includes(l.categorie as Categorie) ? (l.categorie as Categorie) : 'autre'
    const base = {
      libelle: texte(l.libelle) ?? '(sans libellé)', reference: texte(l.reference, 60), quantite: nombre(l.quantite), prixUnitaireHT: nombre(l.prix_unitaire_ht),
      remise: texte(l.remise, 40), montantHT: nombre(l.montant_ht), montantTTC: nombre(l.montant_ttc), categorie: cat,
    }
    if (type === 'reseauglace') return { ...base, immatriculation: null, vehicule: null, numeroCommande: null, rattachement: null, raison: null }
    const immat = texte(l.immatriculation, 20) ?? immatDoc
    const iaR = typeof l.rattachement === 'string' ? l.rattachement : null
    const iaEff = cat === 'frais' && iaR !== 'autre_dossier' && iaR !== 'ce_dossier' ? 'frais_communs' : iaR
    const { r, raison, par, modeleSeul } = rattacher(iaEff, immat, plaqueDossier, { ligne: eurocodesLigne(base), dossier: eurocodesDossier })
    return { ...base, immatriculation: immat, vehicule: texte(l.vehicule, 80), numeroCommande: texte(l.numero_commande, 60), rattachement: r, ia: iaEff, par: par ?? null, modeleSeul,
      raison: [raison, texte(l.raison, 120)].filter(Boolean).join(' · ') || null }
  })
  const lignesFinales = type === 'fournisseur' ? promouvoirParModele(lignes) : lignes
  const lecture: LectureDocument = {
    v: 1, type, lu_le: maintenant.toISOString(), modele,
    typeDocument: texte(brut.type_document, 30), fournisseur: type === 'fournisseur' ? texte(brut.fournisseur, 80) : null,
    numero: texte(brut.numero, 60), date: dateISO(brut.date), immatriculation: immatDoc, vehicule: texte(brut.vehicule, 80),
    totalHT: nombre(brut.total_ht), totalTVA: nombre(brut.total_tva), totalTTC: nombre(brut.total_ttc),
    franchiseTTC: type === 'reseauglace' ? nombre(brut.franchise_ttc) : null,
    lignes: lignesFinales, remarques: Array.isArray(brut.remarques) ? (brut.remarques as unknown[]).map((x) => texte(x, 300)).filter((x): x is string => !!x).slice(0, 20) : [],
    controles: [], resume: resumer({ type, lignes: lignesFinales, totalHT: nombre(brut.total_ht) }), verifie: null,
  }
  lecture.controles = controlesLecture(lecture)
  return lecture
}

const somme = (l: LigneLue[]) => c2(l.reduce((t, x) => t + (x.montantHT ?? 0), 0))
/** Résumé pour la marge, recalculé à chaque correction faite à la main */
export function resumer(l: Pick<LectureDocument, 'type' | 'lignes' | 'totalHT'>): ResumeLecture {
  const vide: ResumeLecture = { recetteHT: null, piecesHT: null, piecesHTAVerifier: 0, fraisCommunsHT: 0, autresDossiers: [], parCategorie: {} }
  if (l.type === 'reseauglace') {
    const parCategorie: Partial<Record<Categorie, number>> = {}
    for (const x of l.lignes) if (x.montantHT != null) parCategorie[x.categorie] = c2((parCategorie[x.categorie] ?? 0) + x.montantHT)
    // Recette : le total HT écrit ; à défaut la somme des lignes (hors franchise, qui n'est pas une recette du réparateur en plus)
    const lignesHT = l.lignes.filter((x) => x.montantHT != null && x.categorie !== 'franchise')
    return { ...vide, recetteHT: l.totalHT ?? (lignesHT.length ? somme(lignesHT) : null), parCategorie }
  }
  const de = (r: Rattachement) => l.lignes.filter((x) => x.rattachement === r)
  const autres = new Map<string, AutreDossier>()
  for (const x of de('autre_dossier')) {
    const cle = plaqueNorm(x.immatriculation) || (x.numeroCommande ?? '').toUpperCase() || (x.vehicule ?? '').toUpperCase() || '?'
    const a = autres.get(cle) ?? { immatriculation: x.immatriculation, vehicule: x.vehicule, numeroCommande: x.numeroCommande, montantHT: 0, lignes: 0 }
    a.montantHT = c2(a.montantHT + (x.montantHT ?? 0)); a.lignes++
    a.vehicule ??= x.vehicule; a.numeroCommande ??= x.numeroCommande
    autres.set(cle, a)
  }
  const sures = de('ce_dossier')
  return { ...vide, piecesHT: sures.length ? somme(sures) : null, piecesHTAVerifier: somme(de('a_verifier')), fraisCommunsHT: somme(de('frais_communs')),
    autresDossiers: [...autres.values()] }
}

/** Contrôles de cohérence (au centime, tolérance 2 centimes). Ils signalent, ils ne corrigent rien. */
export function controlesLecture(l: LectureDocument): string[] {
  const e: string[] = []
  const ok = (a: number, b: number) => Math.abs(a - b) <= 0.02
  if (!l.lignes.length) e.push('Aucune ligne lue : vérifiez le document à la main.')
  if (l.totalHT == null) e.push('Total HT introuvable sur le document.')
  if (l.totalHT != null && l.totalTVA != null && l.totalTTC != null && !ok(l.totalHT + l.totalTVA, l.totalTTC))
    e.push(`HT + TVA ≠ TTC : ${c2(l.totalHT)} + ${c2(l.totalTVA)} = ${c2(l.totalHT + l.totalTVA)}, le document dit ${c2(l.totalTTC)}.`)
  const sansHT = l.lignes.filter((x) => x.montantHT == null).length
  if (sansHT) e.push(`${sansHT} ligne${sansHT > 1 ? 's' : ''} sans montant HT lu.`)
  else if (l.totalHT != null && l.lignes.length) {
    const lignes = l.type === 'reseauglace' ? l.lignes.filter((x) => x.categorie !== 'franchise') : l.lignes
    const s = somme(lignes)
    if (!ok(s, l.totalHT)) e.push(`Les lignes font ${s} HT, le total HT lu est ${c2(l.totalHT)}.`)
  }
  if (l.type === 'fournisseur') {
    if (!l.lignes.some((x) => x.rattachement === 'ce_dossier')) e.push('Aucune ligne rattachée avec certitude à ce dossier (plaque ou Eurocode) : à vérifier.')
    const av = l.lignes.filter((x) => x.rattachement === 'a_verifier').length
    if (av) e.push(`${av} ligne${av > 1 ? 's' : ''} à vérifier (ni plaque ni Eurocode du dossier) : saisissez l’Eurocode du dossier ou choisissez à la main.`)
  }
  return e
}

/** Correction humaine d'un rattachement : la ligne est marquée « corrigée », le résumé et les contrôles sont recalculés */
export function corrigerRattachement(l: LectureDocument, index: number, r: Rattachement): LectureDocument {
  if (l.type !== 'fournisseur' || !l.lignes[index]) return l
  const lignes = l.lignes.map((x, i) => (i === index ? { ...x, rattachement: r, corrige: true, par: null } : x))
  const n = { ...l, lignes, resume: resumer({ type: l.type, lignes, totalHT: l.totalHT }), verifie: null }
  return { ...n, controles: controlesLecture(n) }
}

/** Lecture rangée en base (jsonb) → lecture sûre, ou null si illisible / d'un autre format */
export function lectureValide(v: unknown): LectureDocument | null {
  const o = v as Partial<LectureDocument> | null
  if (!o || typeof o !== 'object' || o.v !== 1 || (o.type !== 'reseauglace' && o.type !== 'fournisseur') || !Array.isArray(o.lignes) || !o.resume) return null
  return o as LectureDocument
}

/**
 * 11/12/2026 : l'Eurocode (ou la plaque) du dossier a été saisi APRÈS la lecture : rattachement refait sans relire avec l'IA.
 * Les lignes corrigées à la main ne bougent pas. Renvoie la même lecture si rien ne change.
 */
export function rerattacher(l: LectureDocument, plaqueDossier: string | null, eurocodesDossier: string[]): LectureDocument {
  if (l.type !== 'fournisseur') return l
  const avant = JSON.stringify(l.lignes)
  const lignes = promouvoirParModele(l.lignes.map((x) => {
    if (x.corrige || x.rattachement === 'frais_communs') return x
    const ia = x.ia !== undefined ? x.ia : x.rattachement === 'a_verifier' ? 'incertain' : x.rattachement
    const { r, raison, par, modeleSeul } = rattacher(ia, x.immatriculation, plaqueDossier, { ligne: eurocodesLigne(x), dossier: eurocodesDossier })
    return { ...x, rattachement: r, raison, ia, par: par ?? null, modeleSeul }
  }))
  if (JSON.stringify(lignes) === avant) return l
  const n = { ...l, lignes, resume: resumer({ type: l.type, lignes, totalHT: l.totalHT }), verifie: null }
  return { ...n, controles: controlesLecture(n) }
}

/**
 * 11/12/2026 : une facture fournisseur déposée dans UN dossier sert aussi aux autres. Pour un autre dossier, seules comptent les lignes
 * qui le désignent SÛREMENT (même plaque, ou même Eurocode) et que le dossier d'origine n'a pas gardées pour lui. Rien n'est deviné.
 */
export function lignesPourAutreDossier(l: LectureDocument, plaque: string | null, eurocodes: string[]): { lignes: LigneLue[]; montantHT: number } {
  if (l.type !== 'fournisseur') return { lignes: [], montantHT: 0 }
  const p = plaqueNorm(plaque)
  const lignes = l.lignes.filter((x) => {
    if (x.rattachement === 'ce_dossier' || x.rattachement === 'frais_communs') return false
    const lp = plaqueNorm(x.immatriculation)
    if (lp && plaqueValide(lp) && p && plaqueValide(p)) return lp === p
    return comparerEurocode(eurocodesLigne(x), eurocodes) === 'meme'
  })
  return { lignes, montantHT: somme(lignes) }
}
